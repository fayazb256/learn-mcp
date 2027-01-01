import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./server.ts";

// Built once, when the Worker starts. It holds no request data:
// it calls createServer again for every request to /mcp.
// When a note is created or deleted, notify rings the bell for every app that is listening
// to this copy of the Worker. Cloudflare can run many copies, and the others don't hear it.
const handler = createMcpHandler(() => createServer(() => handler.notify.resourcesChanged()));

export default {
	fetch(request, env, ctx) {
		return handler(request, env, ctx);
	},
} satisfies ExportedHandler;
