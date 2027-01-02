// Used only on the developer's computer, by "npm run auth:generate". Better Auth's tool can't
// read a D1 database, so it gets an empty one in memory and writes the SQL for our tables.
import { DatabaseSync } from "node:sqlite";
import { createAuth } from "./auth.ts";

export const auth = createAuth(
	{
		// Never used: the tool only looks at the settings, and nobody signs in here.
		AUTH_DB: undefined as unknown as D1Database,
		BETTER_AUTH_URL: "http://localhost:5173",
		BETTER_AUTH_SECRET: "only-for-writing-the-table-list-not-a-real-secret",
		GOOGLE_CLIENT_ID: "not-used",
		GOOGLE_CLIENT_SECRET: "not-used",
	},
	new DatabaseSync(":memory:"),
);
