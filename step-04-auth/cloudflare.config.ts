import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig(({ mode }) => ({
	worker: {
		name: "learn-mcp-step-04",
		// The newest date the local test runtime supports (it refused 2027-01-01).
		compatibilityDate: "2026-12-31",
		entrypoint,
		env: {
			// The Workers KV namespace learn-mcp-step-04-notes. The ID is not a secret.
			NOTES: bindings.kv({ id: "5e540d1de9b44130a34683a90a51dcfe" }),
			// The D1 database learn-mcp-step-04-auth: users, companies and roles. The ID is not a secret.
			AUTH_DB: bindings.d1({ id: "b6c45340-33ee-40bc-addc-5ee708871577" }),
			// Our own address: the laptop's when "npm run dev" runs, and the public one online.
			BETTER_AUTH_URL: bindings.text(
				mode === "development" ? "http://localhost:5173" : "https://learn-mcp-step-04.fayazb256.workers.dev",
			),
			// Secret values are never in the code: only their names are.
			BETTER_AUTH_SECRET: bindings.secret(),
			GOOGLE_CLIENT_ID: bindings.secret(),
			GOOGLE_CLIENT_SECRET: bindings.secret(),
		},
		// Keep logs, so we can see what went wrong if a call fails.
		observability: { enabled: true, logs: { enabled: true } },
	},
}));
