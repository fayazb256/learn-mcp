import { env, exports } from "cloudflare:workers";
import { decodeJwt } from "jose";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fetchAppDocument, isAllowedDocument } from "../src/app-documents.ts";
import { createPersonalCompany, findMembership, listMemberships } from "../src/companies.ts";
import { addMember, signIn } from "./people.ts";

const SITE = "https://example.com";
const open = (path: string, init?: RequestInit) => exports.default.fetch(SITE + path, { redirect: "manual", ...init });

beforeEach(async () => {
	await env.AUTH_DB.batch(
		["organization", "user", "oauthClient", "rateLimit"].map((table) => env.AUTH_DB.prepare(`DELETE FROM "${table}"`)),
	);
});
afterEach(() => vi.restoreAllMocks());

it("tells an app where to sign in", async () => {
	const response = await open("/.well-known/oauth-authorization-server/api/auth");
	expect(response.status).toBe(200);
	expect(await response.json()).toMatchObject({
		authorization_endpoint: `${SITE}/api/auth/oauth2/authorize`,
		token_endpoint: `${SITE}/api/auth/oauth2/token`,
		client_id_metadata_document_supported: true,
		code_challenge_methods_supported: ["S256"],
	});
});

it("doesn't let an unknown app register itself", async () => {
	const metadata = await (await open("/.well-known/oauth-authorization-server/api/auth")).json();
	expect(metadata).not.toHaveProperty("registration_endpoint");
	const response = await open("/api/auth/oauth2/register", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ client_name: "Stranger", redirect_uris: ["https://stranger.example/back"] }),
	});
	expect(response.ok).toBe(false);
});

it("names the address that tokens are made for", async () => {
	const response = await open("/.well-known/oauth-protected-resource/mcp");
	expect(await response.json()).toMatchObject({
		resource: `${SITE}/mcp`,
		authorization_servers: [`${SITE}/api/auth`],
	});
});

it("shows only the public half of its signing keys", async () => {
	const { keys } = await (await open("/api/auth/jwks")).json<{ keys: object[] }>();
	expect(keys.length).toBeGreaterThan(0);
	for (const key of keys) expect(key).not.toHaveProperty("d");
});

it("gives a new person an empty company with only them in it, as admin", async () => {
	const sara = await signIn("Sara");
	const ali = await signIn("Ali");

	const companies = await listMemberships(env.AUTH_DB, sara.user.id);
	expect(companies).toEqual([{ orgId: `personal-${sara.user.id}`, orgName: "Sara's company", role: "admin" }]);
	expect(sara.session).toMatchObject({ activeOrganizationId: companies[0]?.orgId });
	// Ali is not in Sara's company.
	expect(await findMembership(env.AUTH_DB, ali.user.id, companies[0]!.orgId)).toBeNull();
});

it("makes one personal company, also when it is asked twice", async () => {
	const { user } = await signIn("Sara");
	await createPersonalCompany(env.AUTH_DB, user.id);
	expect(await listMemberships(env.AUTH_DB, user.id)).toHaveLength(1);
});

it("refuses a second membership of the same person in the same company", async () => {
	const { user } = await signIn("Sara");
	const second = env.AUTH_DB.prepare(
		"INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES ('second', ?, ?, 'member', '2027-01-02')",
	).bind(`personal-${user.id}`, user.id);
	await expect(second.run()).rejects.toThrow(/UNIQUE/);
});

it("opens the sign-in pages only for a request from an app", async () => {
	expect((await open("/sign-in")).status).toBe(400);
	expect((await open("/consent?client_id=x&sig=made-up")).status).toBe(400);
	expect((await open("/choose-company?client_id=x&sig=made-up")).status).toBe(400);
});

const CLAUDE = "https://claude.ai/oauth/mcp-oauth-client-metadata";
// Stands in for the internet: every fetch gets this answer.
const internetSays = (response: () => Response) => vi.spyOn(globalThis, "fetch").mockImplementation(async () => response());

const claudeDocument = {
	client_id: CLAUDE,
	client_name: "Claude",
	redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
	grant_types: ["authorization_code", "refresh_token"],
	response_types: ["code"],
	token_endpoint_auth_method: "none",
};

// The secret half of PKCE: only the app that started the sign-in knows it.
const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";

const askToSignIn = (clientId: string, cookie = "") =>
	open(
		`/api/auth/oauth2/authorize?${new URLSearchParams({
			client_id: clientId,
			redirect_uri: "https://claude.ai/api/mcp/auth_callback",
			response_type: "code",
			scope: "notes:read",
			state: "made-up-state",
			code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
			code_challenge_method: "S256",
			resource: `${SITE}/mcp`,
		})}`,
		{ headers: { Cookie: cookie } },
	);

const post = (path: string, cookie: string, body: object) =>
	open(`/api/auth${path}`, {
		method: "POST",
		headers: { "Content-Type": "application/json", Origin: SITE, Cookie: cookie },
		body: JSON.stringify(body),
	});

// Approves the app on the consent page, and swaps the code for a token, as Claude does.
async function approve(consent: URL, cookie: string) {
	const answer = await post("/oauth2/consent", cookie, { accept: true, oauth_query: consent.search.slice(1) });
	const { url } = await answer.json<{ url: string }>();
	const code = new URL(url).searchParams.get("code") ?? "";
	return open("/api/auth/oauth2/token", {
		method: "POST",
		body: new URLSearchParams({
			grant_type: "authorization_code",
			client_id: CLAUDE,
			code,
			code_verifier: VERIFIER,
			redirect_uri: "https://claude.ai/api/mcp/auth_callback",
			resource: `${SITE}/mcp`,
		}),
	});
}

it("sends a known app to our sign-in page", async () => {
	internetSays(() => Response.json(claudeDocument));
	const response = await askToSignIn(CLAUDE);
	const next = new URL(response.headers.get("Location") ?? "", SITE);
	expect(next.pathname, await response.text()).toBe("/sign-in");

	const page = await open(next.pathname + next.search);
	expect(page.status).toBe(200);
	expect(await page.text()).toContain("Continue with Google");
});

it("never fetches the document of an unknown app", async () => {
	const internet = internetSays(() => Response.json({}));
	const response = await askToSignIn("https://stranger.example/oauth/app.json");
	expect(response.headers.get("Location") ?? "").not.toContain("/sign-in?");
	expect(internet).not.toHaveBeenCalled();
});

it.each([
	["https://claude.ai/oauth/claude-code-client-metadata", true],
	["https://chatgpt.com/oauth/client.json", true],
	["https://claude.ai/oauth/../other", false],
	["https://claude.ai.stranger.example/oauth/x", false],
	["https://claude.ai@stranger.example/oauth/x", false],
	["http://claude.ai/oauth/x", false],
	["not an address", false],
])("checks the app address %s", (address, allowed) => {
	expect(isAllowedDocument(address)).toBe(allowed);
});

it.each([301, 302, 303, 307, 308])("refuses an app document that redirects with %i", async (status) => {
	internetSays(() => new Response(null, { status, headers: { Location: "https://stranger.example" } }));
	await expect(fetchAppDocument(CLAUDE)).rejects.toThrow(/redirect/);
});

it("lets 304 through, because it means that nothing changed", async () => {
	internetSays(() => new Response(null, { status: 304 }));
	expect((await fetchAppDocument(CLAUDE, { headers: { "If-None-Match": '"1"' } })).status).toBe(304);
});

it("gives Claude a token for Sara's company after she approves", async () => {
	internetSays(() => Response.json(claudeDocument));
	const sara = await signIn("Sara <b>");
	const consent = new URL((await askToSignIn(CLAUDE, sara.cookie)).headers.get("Location") ?? "", SITE);
	expect(consent.pathname).toBe("/consent");

	const page = await open(consent.pathname + consent.search, { headers: { Cookie: sara.cookie } });
	const html = await page.text();
	expect(page.status, html).toBe(200);
	expect(html).toContain("App address: <strong>claude.ai</strong>");
	// A name can't turn into HTML.
	expect(html).not.toContain("<b>");

	const response = await approve(consent, sara.cookie);
	const token = await response.json<{ access_token: string; expires_in: number }>();
	expect(response.status, JSON.stringify(token)).toBe(200);
	expect(token.expires_in).toBe(600);
	expect(decodeJwt(token.access_token)).toMatchObject({
		sub: sara.user.id,
		org_id: `personal-${sara.user.id}`,
		iss: `${SITE}/api/auth`,
		scope: "notes:read",
	});
	expect([decodeJwt(token.access_token).aud].flat()).toContain(`${SITE}/mcp`);

	// And the token from the real sign-in flow opens /mcp.
	const visit = await open("/mcp", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
			Authorization: `Bearer ${token.access_token}`,
		},
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
	});
	expect(visit.status, await visit.text()).toBe(200);
});

it("lets a person in two companies choose, and only between their own", async () => {
	internetSays(() => Response.json(claudeDocument));
	const sara = await signIn("Sara");
	const ali = await signIn("Ali");
	const aliCompany = `personal-${ali.user.id}`;
	await addMember(aliCompany, sara.user.id);

	const choose = new URL((await askToSignIn(CLAUDE, sara.cookie)).headers.get("Location") ?? "", SITE);
	expect(choose.pathname).toBe("/choose-company");
	const html = await (await open(choose.pathname + choose.search, { headers: { Cookie: sara.cookie } })).text();
	expect(html).toContain("Ali&#39;s company (member)");

	const picked = await post("/organization/set-active", sara.cookie, { organizationId: aliCompany });
	expect(picked.status).toBe(200);
	const next = await post("/oauth2/continue", sara.cookie, { postLogin: true, oauth_query: choose.search.slice(1) });
	const consent = new URL((await next.json<{ url: string }>()).url, SITE);
	expect(consent.pathname).toBe("/consent");
	const token = await (await approve(consent, sara.cookie)).json<{ access_token: string }>();
	expect(decodeJwt(token.access_token).org_id).toBe(aliCompany);

	// Ali was never invited to Sara's company, so he can't pick it.
	const refused = await post("/organization/set-active", ali.cookie, { organizationId: `personal-${sara.user.id}` });
	expect(refused.ok).toBe(false);
});

it("gives no token to a person who was removed before the app asked", async () => {
	internetSays(() => Response.json(claudeDocument));
	const sara = await signIn("Sara");
	const consent = new URL((await askToSignIn(CLAUDE, sara.cookie)).headers.get("Location") ?? "", SITE);
	await env.AUTH_DB.prepare("DELETE FROM member WHERE userId = ?").bind(sara.user.id).run();
	const answer = await post("/oauth2/consent", sara.cookie, { accept: true, oauth_query: consent.search.slice(1) });
	expect(await answer.text()).not.toContain("code=");
});
