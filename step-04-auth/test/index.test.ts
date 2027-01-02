import { env, exports } from "cloudflare:workers";
import { createMcpHandler } from "agents/mcp/server";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { createServer } from "../src/server.ts";
import { signIn, tokenFor } from "./people.ts";

// One signed-in person sends every request in this file. guard.test.ts tests the guard itself.
let token = "";
beforeAll(async () => {
	token = await tokenFor((await signIn("Hira")).user.id);
});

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
			Authorization: `Bearer ${token}`,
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

it("lists the five tools", async () => {
	const { tools } = await send<{ tools: { name: string }[] }>("tools/list", {});
	expect(tools.map((tool) => tool.name).sort()).toEqual([
		"create_note",
		"delete_note",
		"get_note",
		"list_company_members",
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
		["list_company_members", true, undefined],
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

// The 2026-07-28 form of a message. Only this form carries cache rules and can listen for changes.
function mcpRequest(method: string, params: object, name?: string): Request {
	return new Request("https://example.com/mcp", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Authorization: `Bearer ${token}`,
			Accept: "application/json, text/event-stream",
			"MCP-Protocol-Version": "2026-07-28",
			"Mcp-Method": method,
			...(name && { "Mcp-Name": name }),
		},
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: 1,
			method,
			params: {
				...params,
				_meta: {
					"io.modelcontextprotocol/protocolVersion": "2026-07-28",
					"io.modelcontextprotocol/clientCapabilities": {},
				},
			},
		}),
	});
}
const modernRequest = (method: string, params: object, name?: string): Promise<Response> =>
	exports.default.fetch(mcpRequest(method, params, name));

interface Resource {
	uri: string;
	name: string;
	title: string;
}
const listResources = async () =>
	(await send<{ resources: Resource[] }>("resources/list", {})).resources;

it("offers one address pattern for all notes", async () => {
	const { resourceTemplates } = await send<{ resourceTemplates: { uriTemplate: string }[] }>(
		"resources/templates/list",
		{},
	);
	expect(resourceTemplates.map((template) => template.uriTemplate)).toEqual(["note://{id}"]);
});

it("shows a menu line that tells two notes about the same customer apart", async () => {
	const priceList = await saveNote({ ...ali, details: "Wants a price list" });
	const late = await saveNote({ ...ali, details: "Delivery came late" });
	const today = new Date(late.createdAt).toLocaleDateString("en-GB", {
		day: "numeric",
		month: "short",
		year: "numeric",
		timeZone: "UTC",
	});
	const menu = new Map((await listResources()).map((resource) => [resource.uri, resource]));
	expect(menu.size).toBe(2);
	const line = `Ali | Karachi Foods | Delivery came late | ${today}`;
	expect(menu.get(`note://${late.id}`)).toMatchObject({ name: line, title: line });
	expect(menu.get(`note://${priceList.id}`)!.title).toContain("Wants a price list");
});

it("opens a note from the menu and gives its full text", async () => {
	const details = `Called Ali. ${"a".repeat(200)}`;
	await saveNote({ ...ali, details, followUpDate: "2027-01-08" });
	const { uri } = (await listResources())[0]!;
	const { contents } = await send<{ contents: { uri: string; text: string }[] }>("resources/read", {
		uri,
	});
	expect(contents).toHaveLength(1);
	expect(contents[0]!.uri).toBe(uri);
	expect(contents[0]!.text).toContain(details);
	expect(contents[0]!.text).toContain("Follow up on: 2027-01-08");
});

it("shows the 50 newest notes in the menu, and still opens an older one", async () => {
	const oldest = await saveNote({ ...ali, customer: "Oldest" });
	await new Promise((resolve) => setTimeout(resolve, 5));
	await Promise.all(Array.from({ length: 50 }, () => saveNote(ali)));
	const uri = `note://${oldest.id}`;
	const menu = await listResources();
	expect(menu).toHaveLength(50);
	expect(menu.map((resource) => resource.uri)).not.toContain(uri);
	const { contents } = await send<{ contents: { text: string }[] }>("resources/read", { uri });
	expect(contents[0]!.text).toContain("Oldest");
});

it.each(["note://8201173000000-abcdef12", "note://Ali"])("says that %s is not found", async (uri) => {
	const body = await (await modernRequest("resources/read", { uri }, uri)).text();
	expect(body).toContain(`Resource not found: ${uri}`);
});

it("marks a saved copy of a note, and of the menu, as private", async () => {
	const uri = `note://${(await saveNote(ali)).id}`;
	for (const response of [
		await modernRequest("resources/read", { uri }, uri),
		await modernRequest("resources/list", {}),
	]) {
		const body = await response.text();
		expect(body).toContain('"cacheScope":"private"');
		expect(body).toContain("Ali");
	}
});

it("keeps storage details out of the error when the menu can't be read", async () => {
	const list = vi.spyOn(env.NOTES, "list").mockRejectedValue(new Error("secret storage detail"));
	const log = vi.spyOn(console, "error").mockImplementation(() => {});
	try {
		const body = await (await modernRequest("resources/list", {})).text();
		expect(body).toContain("Try again in a minute");
		expect(body).not.toContain("secret");
	} finally {
		list.mockRestore();
		log.mockRestore();
	}
});

// This counts the rings at the server. The test program can't hold a listening stream open while
// another request writes to it, so NOTES.md shows how to hear the bell with two curl commands.
it("rings the bell when a note is created or deleted, and for nothing else", async () => {
	const bell = vi.fn();
	const hira = { userId: "hira", orgId: "stockroom", orgName: "Stockroom", role: "member", scopes: ["notes:read", "notes:write"] };
	const handler = createMcpHandler(() => createServer(hira, bell));
	const call = async (name: string, args: object) => {
		const response = await handler.fetch(
			mcpRequest("tools/call", { name, arguments: args }, name),
		);
		return ((await response.json()) as { result: ToolResult }).result;
	};
	const { id } = (await call("create_note", ali)).structuredContent as { id: string };
	expect(bell).toHaveBeenCalledTimes(1);
	await call("get_note", { id });
	await call("list_notes", {});
	await call("create_note", { ...ali, customer: "" });
	expect(bell).toHaveBeenCalledTimes(1);
	await call("delete_note", { id });
	expect(bell).toHaveBeenCalledTimes(2);
	// The note is already gone, so this changes nothing.
	await call("delete_note", { id });
	expect(bell).toHaveBeenCalledTimes(2);
});

interface PromptMessage {
	role: string;
	content: { type: string; text: string };
}
const getSummaryPrompt = async (args: object) => {
	const { messages } = await send<{ messages: PromptMessage[] }>("prompts/get", {
		name: "summarize_notes",
		arguments: args,
	});
	expect(messages).toHaveLength(1);
	expect(messages[0]!.role).toBe("user");
	return messages[0]!.content.text;
};

it("offers one prompt, with an optional topic", async () => {
	const { prompts } = await send<{
		prompts: { name: string; arguments: { name: string; required?: boolean }[] }[];
	}>("prompts/list", {});
	expect(prompts.map((prompt) => prompt.name)).toEqual(["summarize_notes"]);
	expect(prompts[0]!.arguments).toHaveLength(1);
	expect(prompts[0]!.arguments[0]).toMatchObject({ name: "tag" });
	expect(prompts[0]!.arguments[0]!.required).toBeFalsy();
});

it("asks for the notes about the topic, and for each note to be read in full", async () => {
	const request = await getSummaryPrompt({ tag: "complaint" });
	expect(request).toContain('about "complaint"');
	expect(request).toContain("list_notes");
	expect(request).toContain("get_note");
	expect(request).toContain("note://");
});

// An app may send an empty field when the person leaves the blank open.
it.each([["left out", {}], ["empty", { tag: " " }]])(
	"asks for all of the week's notes when the topic is %s",
	async (_, args) => {
		const request = await getSummaryPrompt(args);
		expect(request).not.toContain("only the ones about");
		expect(request).not.toContain("undefined");
		expect(request).toContain("3. Group");
	},
);

it("writes the saved date in the text of the tools, so the model can tell this week's notes", async () => {
	const { id } = await saveNote(ali);
	for (const result of [await callTool("list_notes", {}), await callTool("get_note", { id })]) {
		expect(result.content[0]!.text).toMatch(/Saved \d{1,2} \w+ \d{4}, ID/);
	}
});
