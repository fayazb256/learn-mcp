import { createMcpHandler } from "agents/mcp/server";
import { createAuth } from "./auth.ts";
import { type Caller, requireCaller } from "./caller.ts";
import { chooseCompanyPage, consentPage, signInPage } from "./pages.ts";
import { createServer } from "./server.ts";

// Built once, when the Worker starts. It holds no request data:
// it calls createServer again for every request to /mcp.
// When a note is created or deleted, notify rings the bell for every app that is listening
// to this copy of the Worker. Cloudflare can run many copies, and the others don't hear it.
const handler = createMcpHandler(({ authInfo }) => {
	const caller = authInfo?.extra?.caller as Caller | undefined;
	// The guard below always sets this. If a later change forgets the guard, nothing opens.
	if (!caller) throw new Error("A request reached the MCP server without passing the guard.");
	return createServer(caller, () => handler.notify.resourcesChanged());
});

export default {
	async fetch(request, env, ctx) {
		const { pathname } = new URL(request.url);

		// The sign-in server: Better Auth's own addresses, and the documents that tell an app
		// where to sign in.
		if (pathname.startsWith("/api/auth/") || pathname.startsWith("/.well-known/")) {
			// Better Auth also has addresses that show a company's people and their emails to every
			// member. We open only the one that our company page uses. An invitation page would need more.
			if (pathname.startsWith("/api/auth/organization/") && pathname !== "/api/auth/organization/set-active") {
				return new Response("Not Found", { status: 404 });
			}
			return createAuth(env).handler(request);
		}
		if (request.method === "GET") {
			if (pathname === "/sign-in") return signInPage(request);
			if (pathname === "/choose-company") return chooseCompanyPage(request, createAuth(env), env);
			if (pathname === "/consent") return consentPage(request, createAuth(env), env);
		}

		// Another address gets 404. OPTIONS is a browser asking what it may send: it carries no
		// token and gets no data.
		if (pathname !== "/mcp" || request.method === "OPTIONS") return handler(request, env, ctx);

		return requireCaller(env, (checked, caller, clientId) =>
			// The token itself stops here. The tools need only the caller.
			handler.fetch(checked, { authInfo: { token: "", clientId, scopes: caller.scopes, extra: { caller } } }),
		)(request);
	},
} satisfies ExportedHandler<Cloudflare.Env>;
