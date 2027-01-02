import { env, exports } from "cloudflare:workers";
import { beforeEach, expect, it } from "vitest";
import { addMember, signIn, tokenFor } from "./people.ts";

// Ali is the admin of his company, and Sara is a member of the same company.
// Omar is a stranger with a company of his own.
let ali: string, sara: string, omar: string;
// Sara again, but connected to her own personal company.
let saraAtHome: string;
let aliId: string, company: string;

beforeEach(async () => {
	const { keys } = await env.NOTES.list();
	await Promise.all(keys.map((key) => env.NOTES.delete(key.name)));
	await env.AUTH_DB.batch(
		["organization", "user"].map((table) => env.AUTH_DB.prepare(`DELETE FROM "${table}"`)),
	);
	const people = { ali: await signIn("Ali"), sara: await signIn("Sara"), omar: await signIn("Omar") };
	aliId = people.ali.user.id;
	company = `personal-${aliId}`;
	await addMember(company, people.sara.user.id);
	ali = await tokenFor(aliId);
	sara = await tokenFor(people.sara.user.id, { org_id: company });
	saraAtHome = await tokenFor(people.sara.user.id);
	omar = await tokenFor(people.omar.user.id);
});

async function send(token: string, method: string, params: object) {
	const response = await exports.default.fetch("https://example.com/mcp", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
			Authorization: `Bearer ${token}`,
		},
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
	});
	return response.text();
}
const call = (token: string, name: string, args: object = {}) =>
	send(token, "tools/call", { name, arguments: args });

async function save(token: string, details: string): Promise<string> {
	const answer = await call(token, "create_note", { customer: "Kamran", company: "Lahore Traders", details });
	return /\d{13}-[0-9a-f]{8}/.exec(answer)![0];
}

it("keeps each person's notes under their own company and user ID", async () => {
	const id = await save(ali, "Ali's secret");
	const { keys } = await env.NOTES.list();
	expect(keys.map((key) => key.name)).toEqual([`org:${company}:user:${aliId}:note:${id}`]);
});

it("doesn't show Ali's notes to a colleague or to a stranger", async () => {
	const id = await save(ali, "Ali's secret");
	for (const other of [sara, saraAtHome, omar]) {
		const answers = [
			await call(other, "list_notes"),
			await call(other, "get_note", { id }),
			await send(other, "resources/list", {}),
			await send(other, "resources/read", { uri: `note://${id}` }),
		];
		for (const answer of answers) expect(answer).not.toMatch(/secret|Kamran/);
		expect(answers[1]).toContain("Note not found");
	}
	expect(await call(ali, "get_note", { id })).toContain("Ali's secret");
});

it("doesn't let anyone else delete Ali's note", async () => {
	const id = await save(ali, "Ali's secret");
	for (const other of [sara, saraAtHome, omar]) {
		expect(await call(other, "delete_note", { id })).toContain("nothing was deleted");
	}
	expect(await call(ali, "get_note", { id })).toContain("Ali's secret");
});

it("doesn't change the locker when the chat says 'I am Ali'", async () => {
	await save(ali, "Ali's secret");
	const answer = await call(omar, "list_notes", { user: "Ali", userId: aliId, orgId: company });
	expect(answer).not.toContain("secret");
});

it("doesn't open Ali's locker with his next-page cursor", async () => {
	for (const details of ["secret 1", "secret 2", "secret 3"]) await save(ali, details);
	const cursor = /"nextCursor":"([^"]+)"/.exec(await call(ali, "list_notes", { limit: 1 }))![1];
	expect(await call(ali, "list_notes", { limit: 1, cursor })).toContain("secret 2");
	expect(await call(sara, "list_notes", { limit: 1, cursor })).not.toContain("secret");
});

it("keeps the notes of one person apart in their two companies", async () => {
	await save(sara, "about work");
	expect(await call(sara, "list_notes")).toContain("about work");
	expect(await call(saraAtHome, "list_notes")).not.toContain("about work");
});

it("shows an admin who is in the company, and nobody from outside", async () => {
	const answer = await call(ali, "list_company_members");
	expect(answer).toContain("- Ali (admin)");
	expect(answer).toContain("- Sara (member)");
	expect(answer).not.toMatch(/Omar|@example\.com/);
});

it("refuses a member who asks for the list, and says who can help", async () => {
	const answer = await call(sara, "list_company_members");
	expect(answer).toContain("403 Forbidden");
	expect(answer).toContain("company admin");
	expect(answer).not.toContain("Ali");
});

it("uses today's role, not the role from when the token was made", async () => {
	const setRole = (role: string) =>
		env.AUTH_DB.prepare("UPDATE member SET role = ? WHERE organizationId = ? AND userId = ?")
			.bind(role, company, aliId)
			.run();
	await setRole("member");
	expect(await call(ali, "list_company_members")).toContain("403 Forbidden");
	await setRole("admin");
	expect(await call(ali, "list_company_members")).toContain("- Sara (member)");
});
