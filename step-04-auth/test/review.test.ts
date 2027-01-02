import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { addMember, signIn, tokenFor } from "./people.ts";

// What the security review of this step looked for. Each test is an attack that must fail.
const SITE = "https://example.com";
const CLAUDE = "https://claude.ai/oauth/mcp-oauth-client-metadata";
const BACK_TO_CLAUDE = "https://claude.ai/api/mcp/auth_callback";

beforeEach(async () => {
	await env.AUTH_DB.batch(
		["organization", "user", "oauthClient", "rateLimit"].map((table) => env.AUTH_DB.prepare(`DELETE FROM "${table}"`)),
	);
	// Stands in for the internet: every fetch gets Claude's document.
	vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
		Response.json({
			client_id: CLAUDE,
			client_name: "Claude",
			redirect_uris: [BACK_TO_CLAUDE],
			grant_types: ["authorization_code", "refresh_token"],
			response_types: ["code"],
			token_endpoint_auth_method: "none",
		}),
	);
});
afterEach(() => vi.restoreAllMocks());

const open = (path: string, init?: RequestInit) => exports.default.fetch(SITE + path, { redirect: "manual", ...init });
const post = (path: string, cookie: string, body: object, origin = SITE) =>
	open(`/api/auth${path}`, {
		method: "POST",
		headers: { "Content-Type": "application/json", Origin: origin, Cookie: cookie },
		body: JSON.stringify(body),
	});
const askToSignIn = (cookie: string, redirectUri = BACK_TO_CLAUDE) =>
	open(
		`/api/auth/oauth2/authorize?${new URLSearchParams({
			client_id: CLAUDE,
			redirect_uri: redirectUri,
			response_type: "code",
			scope: "notes:read offline_access",
			state: "made-up-state",
			code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
			code_challenge_method: "S256",
			resource: `${SITE}/mcp`,
		})}`,
		{ headers: { Cookie: cookie } },
	);
const askForToken = (fields: Record<string, string>) =>
	open("/api/auth/oauth2/token", {
		method: "POST",
		body: new URLSearchParams({ client_id: CLAUDE, resource: `${SITE}/mcp`, ...fields }),
	});
const consentQuery = async (cookie: string) =>
	new URL((await askToSignIn(cookie)).headers.get("Location") ?? "", SITE).search.slice(1);

it.each(["https://stranger.example/back", `${BACK_TO_CLAUDE}/more`, "https://claude.ai.stranger.example/api/mcp/auth_callback"])(
	"never sends a sign-in code to %s",
	async (address) => {
		const sara = await signIn("Sara");
		const response = await askToSignIn(sara.cookie, address);
		const next = new URL(response.headers.get("Location") ?? "/", SITE);
		expect(next.origin).toBe(SITE);
		expect(next.pathname).not.toBe("/consent");
	},
);

it("refuses a token that says it needs no signature", async () => {
	const { user } = await signIn("Sara");
	const [, body] = (await tokenFor(user.id)).split(".");
	const head = btoa(JSON.stringify({ alg: "none", typ: "JWT" })).replaceAll("=", "");
	const response = await open("/mcp", { method: "POST", headers: { Authorization: `Bearer ${head}.${body}.` }, body: "{}" });
	expect(response.status).toBe(401);
});

it("doesn't accept the browser's sign-in cookie at /mcp", async () => {
	const { cookie } = await signIn("Sara");
	expect((await open("/mcp", { method: "POST", headers: { Cookie: cookie }, body: "{}" })).status).toBe(401);
});

it("doesn't let another website press Allow for a signed-in person", async () => {
	const sara = await signIn("Sara");
	const oauth_query = await consentQuery(sara.cookie);
	const attack = await post("/oauth2/consent", sara.cookie, { accept: true, oauth_query }, "https://stranger.example");
	expect(attack.status).toBe(403);
	// The same click on our own page works.
	expect((await post("/oauth2/consent", sara.cookie, { accept: true, oauth_query })).status).toBe(200);
});

it("gives no new token to a person who was removed after they connected", async () => {
	const sara = await signIn("Sara");
	const oauth_query = await consentQuery(sara.cookie);
	const { url } = await (await post("/oauth2/consent", sara.cookie, { accept: true, oauth_query })).json<{ url: string }>();
	const first = await (
		await askForToken({
			grant_type: "authorization_code",
			code: new URL(url).searchParams.get("code") ?? "",
			code_verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
			redirect_uri: BACK_TO_CLAUDE,
		})
	).json<{ refresh_token: string }>();
	const renew = (refresh_token: string) => askForToken({ grant_type: "refresh_token", refresh_token });

	const second = await renew(first.refresh_token);
	const renewed = await second.json<{ refresh_token: string }>();
	expect(second.status, JSON.stringify(renewed)).toBe(200);

	await env.AUTH_DB.prepare("DELETE FROM member WHERE userId = ?").bind(sara.user.id).run();
	const third = await renew(renewed.refresh_token);
	expect(third.status).toBe(400);
	expect(await third.text()).not.toContain("access_token");
});

// Better Auth has its own web addresses for companies. They must not be a way around our tools.
it.each([
	"/organization/list-members",
	"/organization/get-full-organization",
	"/organization/list-invitations",
	"/organization/list-members/",
	"//organization/list-members",
	"/%6frganization/list-members",
	"/organization/%6cist-members",
	"/organization//list-members",
	"/x/../organization/list-members",
])("doesn't show a member their colleagues at %s", async (path) => {
	const ali = await signIn("Ali");
	const sara = await signIn("Sara");
	const company = `personal-${ali.user.id}`;
	await addMember(company, sara.user.id);
	const response = await open(`/api/auth${path}?organizationId=${company}`, { headers: { Cookie: sara.cookie } });
	expect(await response.text()).not.toContain("ali@example.com");
	expect(response.ok).toBe(false);
});
