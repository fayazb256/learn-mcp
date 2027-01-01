import { defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "learn-mcp-step-01",
		// The newest date the local test runtime supports (one day before we began).
		compatibilityDate: "2026-12-31",
		entrypoint,
		// Keep logs, so we can see what went wrong if a call fails.
		observability: { enabled: true, logs: { enabled: true } },
	},
});
