import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

interface ToolResult {
	isError?: boolean;
	content: { type: string; text: string }[];
	structuredContent?: Record<string, string>;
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

it("answers only at /mcp", async () => {
	const response = await exports.default.fetch("https://example.com/other");
	expect(response.status).toBe(404);
});

it("lists both tools", async () => {
	const { tools } = await send<{ tools: { name: string }[] }>("tools/list", {});
	expect(tools.map((tool) => tool.name).sort()).toEqual(["get_time", "greet"]);
});

it("greets a person by name", async () => {
	const result = await callTool("greet", { name: "Sara" });
	expect(result.content[0]?.text).toBe("Hello, Sara!");
});

it("refuses an empty name", async () => {
	const result = await callTool("greet", { name: "  " });
	expect(result.isError).toBe(true);
});

it("uses the time zone it is given, and names it", async () => {
	const result = await callTool("get_time", { timezone: "Asia/Karachi" });
	expect(result.structuredContent?.timezone).toBe("Asia/Karachi");
	expect(result.content[0]?.text).toContain("Asia/Karachi");
});

it("uses UTC, and says so, when no place is given", async () => {
	const result = await callTool("get_time", {});
	expect(result.content[0]?.text).toContain("(UTC)");
});

it("explains how to fix an unknown time zone", async () => {
	const result = await callTool("get_time", { timezone: "Karachi" });
	expect(result.isError).toBe(true);
	expect(result.content[0]?.text).toContain("Asia/Karachi");
});

it("gives 20 people at the same time their own greeting", async () => {
	const names = Array.from({ length: 20 }, (_, i) => `Person ${i + 1}`);
	// Promise.all starts every call before it waits for the first answer.
	const results = await Promise.all(names.map((name) => callTool("greet", { name })));
	const greetings = results.map((result) => result.content[0]?.text);
	expect(greetings).toEqual(names.map((name) => `Hello, ${name}!`));
});
