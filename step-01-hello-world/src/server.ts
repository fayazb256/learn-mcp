import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// Called once for every request, so no request can see another one's data.
export function createServer(): McpServer {
	const server = new McpServer({ name: "learn-mcp-step-01", version: "1.0.0" });

	server.registerTool(
		"greet",
		{
			title: "Greet a person",
			description:
				"Returns a friendly greeting for one person. Use it when the user asks to greet, welcome or say hello to someone by name.",
			inputSchema: z.object({
				name: z.string().trim().min(1).max(100).describe("The person's name, for example Sara"),
			}),
			outputSchema: z.object({ greeting: z.string() }),
			annotations: { readOnlyHint: true, openWorldHint: false },
		},
		async ({ name }) => {
			const greeting = `Hello, ${name}!`;
			return {
				content: [{ type: "text", text: greeting }],
				structuredContent: { greeting },
			};
		},
	);

	server.registerTool(
		"get_time",
		{
			title: "Get the current time",
			description:
				"Returns the current date and time in one time zone, and names that zone. Use it when the user asks what time or date it is now. If the user names a place, pass its time zone. Without one, the answer is in UTC.",
			inputSchema: z.object({
				timezone: z
					.string()
					.trim()
					.min(1)
					.max(100)
					.optional()
					.describe("IANA time zone name, for example Asia/Karachi. Leave it out for UTC."),
			}),
			outputSchema: z.object({ timezone: z.string(), time: z.string() }),
			annotations: { readOnlyHint: true, openWorldHint: false },
		},
		async ({ timezone = "UTC" }) => {
			let time: string;
			try {
				time = new Intl.DateTimeFormat("en-GB", {
					dateStyle: "full",
					timeStyle: "medium",
					timeZone: timezone,
				}).format(new Date());
			} catch {
				// Intl throws for a zone it doesn't know. Say how to fix it, so the model can try again.
				return {
					isError: true,
					content: [
						{
							type: "text",
							text: `"${timezone}" is not a time zone I know. Use an IANA name such as Asia/Karachi, or leave timezone out for UTC.`,
						},
					],
				};
			}
			return {
				content: [{ type: "text", text: `It is ${time} (${timezone}).` }],
				structuredContent: { timezone, time },
			};
		},
	);

	return server;
}
