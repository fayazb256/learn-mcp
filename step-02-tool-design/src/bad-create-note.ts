import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { createNote } from "./notes.ts";

// A BAD version of create_note, made on purpose to compare with the good one in server.ts.
// Nothing imports this file, so the tool is never offered to a model.
// TOOL-DESIGN.md explains what is wrong with it.
export function registerBadCreateNote(server: McpServer): void {
	server.registerTool(
		"do_stuff",
		{
			description: "Does something with data.",
			inputSchema: z.object({ a: z.string(), b: z.string(), c: z.string(), d: z.string() }),
		},
		async ({ a, b, c, d }) => {
			await createNote({ customer: a, company: b, details: c, followUpDate: d });
			return { content: [{ type: "text", text: "ok" }] };
		},
	);
}
