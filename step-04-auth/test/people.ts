import { env } from "cloudflare:workers";
import { serializeSignedCookie } from "better-call";
import { createAuth } from "../src/auth.ts";

// Makes a person and a session directly, because a test can't sign in at Google.
export async function signIn(name: string) {
	const { internalAdapter, authCookies, secret } = await createAuth(env).$context;
	const user = await internalAdapter.createUser({
		name,
		email: `${name.toLowerCase()}@example.com`,
		emailVerified: true,
	}, { method: "oauth" });
	const session = await internalAdapter.createSession(user.id);
	// The cookie that Better Auth would give the browser after a real sign-in.
	const cookie = (
		await serializeSignedCookie(authCookies.sessionToken.name, session.token, secret)
	).split(";")[0]!;
	return { user, session, cookie };
}

export const addMember = (orgId: string, userId: string) =>
	env.AUTH_DB.prepare("INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, 'member', ?)")
		.bind(crypto.randomUUID(), orgId, userId, new Date().toISOString())
		.run();

// A token signed with our real (test) key. Change a claim to make a token that must be refused.
export async function tokenFor(userId: string, claims: Record<string, unknown> = {}): Promise<string> {
	const now = Math.floor(Date.now() / 1000);
	const payload = {
		iss: "https://example.com/api/auth",
		aud: "https://example.com/mcp",
		sub: userId,
		azp: "https://claude.ai/oauth/mcp-oauth-client-metadata",
		org_id: `personal-${userId}`,
		scope: "notes:read notes:write",
		iat: now,
		exp: now + 600,
		...claims,
	};
	const { token } = await createAuth(env).api.signJWT({ body: { payload } });
	return token;
}
