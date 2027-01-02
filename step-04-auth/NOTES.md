# Step 04 notes: Authorization with Better Auth and D1

Live server: https://learn-mcp-step-04.fayazb256.workers.dev/mcp
Route: On my own
Hours: about 3 in total, in build sessions
Defence video: TODO (link added after recording)

## What I built and how to run it

In Step 03, I built an MCP server that could save, read, list, and delete customer notes. In Step 04, I added Google sign-in, secure authentication, user permissions, and private storage so each person can access only their own notes. I also connected the server to Claude and ChatGPT.

Commands, from inside `step-04-auth`:

- `npm install`, then `npm run typecheck` and `npm test` (95 tests).
- `npm run dev` runs the server at `http://localhost:5173/mcp`. It needs a `.dev.vars` file (see `.dev.vars.example`) and the local tables: `npx cf d1 migrations apply <database-id> --local --dir migrations`.
- `npm run deploy` puts it online. The very first deploy also needed `--secrets-file`, because Cloudflare can't store secrets for a Worker that doesn't exist yet.

## My decisions

1. **User authentication:** I chose Google sign-in because it provides a reliable way to verify users' identities without requiring us to manage passwords ourselves.
2. **Private notes and security:** I chose to identify each user's locker using their verified pass rather than information typed into Claude. This prevents users from accessing someone else's private notes, even if they know the note ID.

These two decisions focus on secure authentication and protecting user privacy.

## How Claude and ChatGPT sign in

- Both identify themselves with a Client ID Metadata Document: Claude's is under `https://claude.ai/oauth/`, and ChatGPT's is `https://chatgpt.com/oauth/client.json`. The server accepts documents from these two places only.
- Dynamic Client Registration is off, so an unknown app can't register itself. The step allows it as a fallback, but neither app needed it.
- Tested on 2 January 2027 with one Google account: a note saved in Claude (`claude.png`) also appeared in ChatGPT (`chatgpt.png`).
- Not tested live: two real people. The tests cover that, with made-up people (`test/isolation.test.ts`).

## Security review

`test/review.test.ts` tries these attacks, and each one must fail: a sign-in code sent to a strange address, a token with no signature, the browser cookie used as a token, another website pressing "Allow", and a new token for a person who was removed.

One attack worked at first. Better Auth's own addresses, such as `/api/auth/organization/list-members`, showed any member the names and emails of their colleagues, although our tool refused them. Now only the address that the company page uses is open, and the others answer 404.

Known limits:

- There is no page for invitations yet, so a real company can't add people.
- When a note changes, every app listening to the same copy of the Worker is told that the list changed. The message carries no data.

## Practice

Practice: TODO (optional and not graded)

## Reflection

- What I learned: Step 04 was a good learning experience for me. I understood how Google sign-in works with my MCP server and why checking permissions is important. The part I liked most was learning how the server keeps everyone's notes separate. I also realised that just because someone can sign in doesn't mean they should be able to see everything. I feel like I understand server security much better now.
- What was hard, and how I got past it: Understanding authentication and permissions was a bit confusing, but the simple examples and step-by-step explanations helped me understand.
- What I will learn next on my own: I want to learn more about OAuth and how to make MCP servers more secure.
