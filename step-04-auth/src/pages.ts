import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import type { Auth, AuthEnv } from "./auth.ts";
import { findMembership, listMemberships } from "./companies.ts";

// The three pages a person sees in the browser: sign in, choose a company, approve the app.

// Names come from other people and other apps, so they must never turn into HTML.
const escape = (value: string) =>
	value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

function page(title: string, body: string, script = "", status = 200): Response {
	// Only the script with this one-time number may run, so a script that somebody sneaks in can't.
	const nonce = crypto.randomUUID();
	const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)} | Stockroom Notes</title>
<style nonce="${nonce}">
body { font: 1rem/1.5 system-ui, sans-serif; max-width: 28rem; margin: 3rem auto; padding: 0 1rem; }
button { font: inherit; padding: .6rem 1rem; margin: .5rem .5rem .5rem 0; border: 2px solid; border-radius: .4rem; cursor: pointer; }
</style>
</head>
<body>
<h1>${escape(title)}</h1>
${body}
<p id="problem" role="alert"></p>
${script && `<script nonce="${nonce}">${SEND}${script}</script>`}
</body>
</html>`;
	return new Response(html, {
		status,
		headers: {
			"Content-Type": "text/html; charset=utf-8",
			"Cache-Control": "no-store",
			// frame-ancestors: no other website may show this page inside itself and trick a click.
			"Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
			"Referrer-Policy": "no-referrer",
			"X-Content-Type-Options": "nosniff",
		},
	});
}

// Runs in the browser. The address of the page holds the app's signed request, and we send it
// back as it is, so Better Auth can check that nobody changed it.
const SEND = `
async function send(path, body) {
	const response = await fetch("/api/auth" + path, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
	const answer = await response.json().catch(() => null);
	if (!response.ok) throw new Error(answer?.message ?? answer?.error_description ?? "Something went wrong. Start again from your AI app.");
	return answer;
}
const request = location.search.slice(1);
function onClick(selector, action) {
	for (const button of document.querySelectorAll(selector)) {
		button.addEventListener("click", async () => {
			button.disabled = true;
			try {
				location.href = (await action(button)).url;
			} catch (error) {
				document.querySelector("#problem").textContent = error.message;
				button.disabled = false;
			}
		});
	}
}
`;

const startAgain = (message: string, status = 400) =>
	page("Please start again", `<p>${escape(message)} Go back to your AI app and connect again.</p>`, "", status);

const SCOPES: Record<string, string> = {
	"notes:read": "Read your notes and, if you are an admin, see who is in your company",
	"notes:write": "Add and delete your notes",
	openid: "Know that it is you",
	profile: "See your name and picture",
	email: "See your email address",
	offline_access: "Stay connected until you remove it",
};

export function signInPage(request: Request): Response {
	// Without an app's request there is nothing to sign in to.
	if (!new URL(request.url).searchParams.has("sig")) {
		return startAgain("This page opens from an AI app, such as Claude or ChatGPT.");
	}
	return page(
		"Sign in to Stockroom Notes",
		`<p>Your AI app wants to open your notes. First, show us who you are.</p>
<button id="google">Continue with Google</button>`,
		`onClick("#google", () => send("/sign-in/social", { provider: "google", callbackURL: "/sign-in", oauth_query: request }));`,
	);
}

// The other two pages need a signed-in person and a request that nobody has changed.
async function readRequest(request: Request, auth: Auth) {
	const query = new URL(request.url).search.slice(1);
	const { secret } = await auth.$context;
	if (!(await verifyOAuthQueryParams(query, secret))) return null;
	const session = await auth.api.getSession({ headers: request.headers });
	return session && { params: new URLSearchParams(query), ...session };
}

export async function chooseCompanyPage(request: Request, auth: Auth, env: AuthEnv): Promise<Response> {
	const current = await readRequest(request, auth);
	if (!current) return startAgain("This request is too old, or you are not signed in.");

	// Only the person's own companies. The server checks the choice again when it arrives.
	const companies = await listMemberships(env.AUTH_DB, current.user.id);
	const buttons = companies
		.map(({ orgId, orgName, role }) => `<button data-org="${escape(orgId)}">${escape(orgName)} (${escape(role)})</button>`)
		.join("\n");
	return page(
		"Choose a company",
		`<p>Signed in as ${escape(current.user.email)}. Which company's notes should the app open?</p>\n${buttons}`,
		`onClick("[data-org]", async (button) => {
	await send("/organization/set-active", { organizationId: button.dataset.org });
	return send("/oauth2/continue", { postLogin: true, oauth_query: request });
});`,
	);
}

export async function consentPage(request: Request, auth: Auth, env: AuthEnv): Promise<Response> {
	const current = await readRequest(request, auth);
	if (!current) return startAgain("This request is too old, or you are not signed in.");

	const { params, user, session } = current;
	const clientId = params.get("client_id") ?? "";
	const app = await auth.api.getOAuthClientPublic({ query: { client_id: clientId }, headers: request.headers });
	const company = await findMembership(env.AUTH_DB, user.id, session.activeOrganizationId ?? "");
	if (!company) return startAgain("You are not a member of this company.", 403);

	// An app chooses its own name, so we also show the addresses, which it can't make up.
	const host = (address: string) => (URL.canParse(address) ? new URL(address).host || address : address);
	const wishes = (params.get("scope") ?? "")
		.split(" ")
		.filter(Boolean)
		.map((scope) => `<li>${escape(SCOPES[scope] ?? scope)}</li>`)
		.join("\n");
	return page(
		"Allow this app?",
		`<p>An app that calls itself <strong>${escape(app.client_name ?? "unknown")}</strong> wants to open your notes.</p>
<ul>
<li>App address: <strong>${escape(host(clientId))}</strong></li>
<li>You go back to: <strong>${escape(host(params.get("redirect_uri") ?? ""))}</strong></li>
<li>Signed in as: ${escape(user.email)}</li>
<li>Company: ${escape(company.orgName)}</li>
</ul>
<p>It will be able to:</p>
<ul>
${wishes}
</ul>
<button data-accept="yes">Allow</button>
<button data-accept="no">Don't allow</button>`,
		`onClick("[data-accept]", (button) => send("/oauth2/consent", { accept: button.dataset.accept === "yes", oauth_query: request }));`,
	);
}
