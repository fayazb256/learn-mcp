import { requireMcpAuth } from "@better-auth/mcp";
import { type AuthEnv, createAuth, mcpAddress } from "./auth.ts";
import { findMembership } from "./companies.ts";

// Who is calling. The tools get this from the server, never from the model.
export interface Caller {
	userId: string;
	orgId: string;
	orgName: string;
	role: string;
	// What the person allowed this app to do, for example notes:read.
	scopes: string[];
}

// Better Auth can store more than one role for a person, with commas between them.
export const isAdmin = (caller: Caller) => caller.role.split(",").includes("admin");

// The guard in front of /mcp. It answers a request without a good token by itself:
// 401 and the address where the app can learn how to sign in. Only a good request reaches next.
export function requireCaller(
	env: AuthEnv,
	next: (request: Request, caller: Caller, clientId: string) => Promise<Response>,
) {
	return requireMcpAuth(
		createAuth(env),
		// By now the token is checked: signed by us, made for this address, and not expired.
		async (request, claims) => {
			const { sub: userId, org_id: orgId, azp: clientId, scope } = claims;
			if (typeof userId !== "string" || typeof orgId !== "string" || typeof clientId !== "string") {
				return refuse("This token doesn't name a person and a company. Connect again.");
			}
			// The token can be ten minutes old, so the role is never taken from it. Asking the
			// database every time means that a removed person is out at their next request.
			const membership = await findMembership(env.AUTH_DB, userId, orgId);
			if (membership === null) {
				return refuse("You are not a member of this company any more. Ask its admin, or connect again and choose another company.");
			}
			const scopes = typeof scope === "string" ? scope.split(" ") : [];
			return next(request, { userId, orgId, orgName: membership.orgName, role: membership.role, scopes }, clientId);
		},
		{
			resource: mcpAddress(env),
			// Every request needs this one. The tools that write also check notes:write.
			requiredScopes: ["notes:read"],
			// What an app should ask for when the person signs in.
			challengeScopes: ["notes:read", "notes:write"],
		},
	);
}

// 403 means "I know who you are, but you may not". A missing or bad token gets 401 instead.
const refuse = (message: string) =>
	Response.json({ jsonrpc: "2.0", error: { code: -32000, message }, id: null }, { status: 403 });
