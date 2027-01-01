import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "learn-mcp-step-02",
		// The newest date the local test runtime supports (it refused 2027-01-01).
		compatibilityDate: "2026-12-31",
		entrypoint,
		env: {
			// The Workers KV namespace learn-mcp-step-02-notes. The ID is not a secret.
			NOTES: bindings.kv({ id: "db876a08bf2241bf95723bc12b510a3e" }),
		},
		// Keep logs, so we can see what went wrong if a call fails.
		observability: { enabled: true, logs: { enabled: true } },
	},
});
