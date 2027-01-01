import { env, exports } from "cloudflare:workers";
import { beforeEach, expect, it, vi } from "vitest";

interface ToolResult {
	isError?: boolean;
	content: { type: string; text: string }[];
	structuredContent?: unknown;
}

// Sends one MCP message to our Worker, the way a client does, and returns its result.
async function send<T>(method: string, params: object): Promise<T> {
	const response = await exports.default.fetch("https://example.com/mcp", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
		},
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
	});
	const body = await response.text();
	expect(response.status, body).toBe(200);
	// The answer comes as plain JSON or as one "data:" line of an event stream.
	const json = body.split("\n").find((line) => line.startsWith("data: {"))?.slice(6) ?? body;
	return (JSON.parse(json) as { result: T }).result;
}

const callTool = (name: string, args: object) =>
	send<ToolResult>("tools/call", { name, arguments: args });

// Each test starts with empty storage. This is the local test storage, never the real one.
beforeEach(async () => {
	const { keys } = await env.NOTES.list();
	await Promise.all(keys.map((key) => env.NOTES.delete(key.name)));
});

const ali = { customer: "Ali", company: "Karachi Foods", details: "Called Ali, wants a price list" };

async function saveNote(note: object): Promise<{ id: string; createdAt: string }> {
	const result = await callTool("create_note", note);
	expect(result.isError, result.content[0]?.text).toBeFalsy();
	return result.structuredContent as { id: string; createdAt: string };
}

interface Page {
	notes: { id: string; customer: string; preview: string }[];
	nextCursor?: string;
}
const listNotes = async (args: object = {}): Promise<Page> =>
	(await callTool("list_notes", args)).structuredContent as Page;

it("answers only at /mcp", async () => {
	const response = await exports.default.fetch("https://example.com/other");
	expect(response.status).toBe(404);
});

it("lists the four notes tools", async () => {
	const { tools } = await send<{ tools: { name: string }[] }>("tools/list", {});
	expect(tools.map((tool) => tool.name).sort()).toEqual([
		"create_note",
		"delete_note",
		"get_note",
		"list_notes",
	]);
});

it("labels which tools only read and which one destroys", async () => {
	const { tools } = await send<{
		tools: { name: string; annotations: { readOnlyHint: boolean; destructiveHint?: boolean } }[];
	}>("tools/list", {});
	const labels = tools.map(({ name, annotations: a }) => [name, a.readOnlyHint, a.destructiveHint]);
	expect(labels.sort()).toEqual([
		["create_note", false, false],
		["delete_note", false, true],
		["get_note", true, undefined],
		["list_notes", true, undefined],
	]);
});

it("gives the note IDs in the text too, for apps that show only text", async () => {
	const { id } = await saveNote(ali);
	expect((await callTool("list_notes", {})).content[0]!.text).toContain(id);
});

it("saves a note and reads it back in a later call", async () => {
	const saved = await saveNote({ ...ali, followUpDate: "2027-01-08" });
	const result = await callTool("get_note", { id: saved.id });
	expect(result.content[0]!.text).toContain("Ali (Karachi Foods): Called Ali");
	expect(result.structuredContent).toEqual({
		...ali,
		followUpDate: "2027-01-08",
		id: saved.id,
		createdAt: saved.createdAt,
	});
});

it.each([
	["an empty customer name", { ...ali, customer: "  " }],
	["no company", { customer: "Ali", details: "Called" }],
	["details that are too long", { ...ali, details: "a".repeat(2001) }],
	["a follow-up date that is only a weekday", { ...ali, followUpDate: "Friday" }],
	["a follow-up date that doesn't exist", { ...ali, followUpDate: "2027-02-30" }],
])("refuses a note with %s, and saves nothing", async (_, note) => {
	expect((await callTool("create_note", note)).isError).toBe(true);
	expect((await listNotes()).notes).toEqual([]);
});

it("lists notes with the newest first, and only the start of a long one", async () => {
	await saveNote(ali);
	// Two notes in the same millisecond have no fixed order, so wait a moment.
	await new Promise((resolve) => setTimeout(resolve, 5));
	await saveNote({ ...ali, customer: "Sara", details: "a".repeat(200) });
	const { notes } = await listNotes();
	expect(notes.map((note) => note.customer)).toEqual(["Sara", "Ali"]);
	expect(notes[0]!.preview).toBe(`${"a".repeat(80)}…`);
});

it("gives the list in pages, with no note missing or repeated", async () => {
	for (const customer of ["A", "B", "C"]) await saveNote({ ...ali, customer });
	const first = await listNotes({ limit: 2 });
	const second = await listNotes({ limit: 2, cursor: first.nextCursor });
	expect(first.notes).toHaveLength(2);
	expect(second.nextCursor).toBeUndefined();
	const customers = [...first.notes, ...second.notes].map((note) => note.customer);
	expect(customers.sort()).toEqual(["A", "B", "C"]);
});

it("deletes only the note it is asked to delete", async () => {
	const first = await saveNote(ali);
	const second = await saveNote({ ...ali, customer: "Sara" });
	await callTool("delete_note", { id: first.id });
	expect((await callTool("get_note", { id: first.id })).isError).toBe(true);
	expect((await listNotes()).notes.map((note) => note.id)).toEqual([second.id]);
});

it("says so when the note to read or delete doesn't exist", async () => {
	const id = "8201173000000-abcdef12";
	for (const tool of ["get_note", "delete_note"]) {
		const result = await callTool(tool, { id });
		expect(result.isError).toBe(true);
		// The error must name the next step, not only the problem.
		expect(result.content[0]!.text).toContain("Use list_notes");
	}
});

it.each([
	["an ID that isn't one", "get_note", { id: "Ali" }, "Use list_notes"],
	["a weekday as the date", "create_note", { ...ali, followUpDate: "Friday" }, "YYYY-MM-DD"],
])("explains how to fix %s", async (_, tool, args, advice) => {
	const result = await callTool(tool, args);
	expect(result.isError).toBe(true);
	expect(result.content[0]!.text).toContain(advice);
});

it("saves 20 notes at the same time without losing one", async () => {
	const customers = Array.from({ length: 20 }, (_, i) => `Person ${i + 1}`);
	// Promise.all starts every call before it waits for the first answer.
	await Promise.all(customers.map((customer) => saveNote({ ...ali, customer })));
	const { notes } = await listNotes();
	expect(notes.map((note) => note.customer).sort()).toEqual(customers.sort());
});

// The local test storage accepts any cursor, so here we make the storage fail ourselves.
it.each([
	["with a cursor", { cursor: "made-up" }, "without a cursor"],
	["without one", {}, "Try again in a minute"],
])("explains what to do when the list can't be read %s", async (_, args, advice) => {
	const list = vi.spyOn(env.NOTES, "list").mockRejectedValue(new Error("secret storage detail"));
	const log = vi.spyOn(console, "error").mockImplementation(() => {});
	try {
		const result = await callTool("list_notes", args);
		expect(result.isError).toBe(true);
		expect(result.content[0]!.text).toContain(advice);
		expect(result.content[0]!.text).not.toContain("secret");
	} finally {
		list.mockRestore();
		log.mockRestore();
	}
});
