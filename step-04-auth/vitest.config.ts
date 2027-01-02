import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => ({
	// config: true reads cloudflare.config.ts, so tests run the same Worker we deploy.
	plugins: [
		cloudflareTest({
			config: true,
			miniflare: {
				// Made-up values for the tests only. They replace .dev.vars, so no real secret is used.
				bindings: {
					BETTER_AUTH_URL: "https://example.com",
					BETTER_AUTH_SECRET: "a-made-up-secret-that-is-only-for-the-tests",
					GOOGLE_CLIENT_ID: "test-client-id",
					GOOGLE_CLIENT_SECRET: "test-client-secret",
					TEST_MIGRATIONS: await readD1Migrations("migrations"),
				},
			},
		}),
	],
	test: { setupFiles: ["./test/setup.ts"] },
}));
