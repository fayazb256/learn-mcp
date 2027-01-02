import { env, exports } from "cloudflare:workers";
import { beforeEach, expect, it } from "vitest";
import { signIn, tokenFor } from "./people.ts";

const SITE = "https://example.com";

// Knocks on /mcp, with or without a token.
const knock = (token?: string, method = "tools/list", params: object = {}) =>
	exports.default.fetch(`${SITE}/mcp`, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
			...(token ? { Authorization: `Bearer ${token}` } : {}),
		},
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
	});
const saveNote = (token: string) =>
	knock(token, "tools/call", {
		name: "create_note",
		arguments: { customer: "Ali", company: "Karachi Foods", details: "Wants a price list" },
	});

beforeEach(async () => {
	await env.AUTH_DB.batch(
		["organization", "user"].map((table) => env.AUTH_DB.prepare(`DELETE FROM "${table}"`)),
	);
});

it("refuses an app with no token, and tells it where to learn how to sign in", async () => {
	const response = await knock();
	expect(response.status).toBe(401);
	const hint = response.headers.get("WWW-Authenticate") ?? "";
	const address = /resource_metadata="([^"]+)"/.exec(hint)?.[1] ?? "";
	expect(address, hint).toBe(`${SITE}/.well-known/oauth-protected-resource/mcp`);
	expect(hint).toContain('scope="notes:read notes:write"');
	// The address in the hint really works.
	expect((await exports.default.fetch(address)).status).toBe(200);
});

it("lets a signed-in person in", async () => {
	const { user } = await signIn("Sara");
	const response = await knock(await tokenFor(user.id));
	expect(response.status).toBe(200);
	expect(await response.text()).toContain("list_notes");
});

const now = Math.floor(Date.now() / 1000);
it.each([
	["made for another server", { aud: "https://other.example/mcp" }],
	["made by another sign-in server", { iss: "https://other.example/api/auth" }],
	["expired", { iat: now - 7200, exp: now - 3600 }],
])("refuses a token that is %s", async (_, claims) => {
	const { user } = await signIn("Sara");
	const response = await knock(await tokenFor(user.id, claims));
	expect(response.status).toBe(401);
	expect(response.headers.get("WWW-Authenticate")).toContain("resource_metadata=");
});

it("refuses a token that somebody changed", async () => {
	const sara = await signIn("Sara");
	const ali = await signIn("Ali");
	const [head, , signature] = (await tokenFor(sara.user.id)).split(".");
	const [, aliBody] = (await tokenFor(ali.user.id)).split(".");
	// Sara's signature under Ali's name.
	expect((await knock(`${head}.${aliBody}.${signature}`)).status).toBe(401);
	expect((await knock("not-a-token")).status).toBe(401);
});

it("refuses a person who was removed, although their token is still good", async () => {
	const { user } = await signIn("Bilal");
	const token = await tokenFor(user.id);
	expect((await knock(token)).status).toBe(200);
	await env.AUTH_DB.prepare("DELETE FROM member WHERE userId = ?").bind(user.id).run();
	const response = await knock(token);
	expect(response.status).toBe(403);
	expect(await response.text()).toContain("not a member");
});

it("refuses a token for a company that the person is not in", async () => {
	const sara = await signIn("Sara");
	const ali = await signIn("Ali");
	const token = await tokenFor(sara.user.id, { org_id: `personal-${ali.user.id}` });
	expect((await knock(token)).status).toBe(403);
});

it("refuses a token that names no company", async () => {
	const { user } = await signIn("Sara");
	expect((await knock(await tokenFor(user.id, { org_id: undefined }))).status).toBe(403);
});

it("lets an app that may only read see notes, but not save or delete them", async () => {
	const { user } = await signIn("Sara");
	const reader = await tokenFor(user.id, { scope: "notes:read" });
	expect((await knock(reader)).status).toBe(200);
	const before = (await env.NOTES.list()).keys.length;
	expect(await (await saveNote(reader)).text()).toContain("may only read notes");
	expect((await env.NOTES.list()).keys.length).toBe(before);
	expect(await (await saveNote(await tokenFor(user.id))).text()).toContain("Saved.");

	const { keys } = await env.NOTES.list();
	const remove = { name: "delete_note", arguments: { id: keys[0]!.name.split(":").pop() } };
	expect(await (await knock(reader, "tools/call", remove)).text()).toContain("may only read notes");
	expect((await env.NOTES.list()).keys.length).toBe(before + 1);
});

it("refuses an app that was not allowed to read notes", async () => {
	const { user } = await signIn("Sara");
	const response = await knock(await tokenFor(user.id, { scope: "openid" }));
	expect(response.status).toBe(403);
	expect(response.headers.get("WWW-Authenticate")).toContain("insufficient_scope");
});
