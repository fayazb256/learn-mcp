# Step 01: Hello World, my first remote MCP server

**Live MCP URL:** https://learn-mcp-step-01.fayazb256.workers.dev/mcp

There is no sign-in yet, so anyone with the address can call the tools. They hold no private data.

## The tools

| Tool | Input | What it returns |
| --- | --- | --- |
| `greet` | `name` (required) | A short greeting, such as `Hello, Ali!` |
| `get_time` | `timezone` (optional, such as `Asia/Karachi`) | The date and time, and the name of the time zone. Without a time zone, it uses UTC |

## Run, test and deploy

Run these inside `step-01-hello-world`:

| Command | What it does |
| --- | --- |
| `npm install` | Downloads the packages |
| `npm run dev -- --port 8801` | Runs the server on this computer, at `http://localhost:8801/mcp` |
| `npx @modelcontextprotocol/inspector@2.21.0 --server-url http://localhost:8801/mcp --transport http` | Opens the MCP Inspector, to call the tools by hand while the server runs |
| `npm run typecheck` | Checks the TypeScript types |
| `npm test` | Runs the 8 tests, one of them with 20 calls at the same time |
| `npx cf auth login`, then `npm run deploy` | Signs in to Cloudflare and puts the server online |

## Good to know

- The server keeps nothing between two requests. `src/index.ts` makes the handler once, and the handler calls `createServer` again for every request.
- `compatibilityDate` is 2026-12-31, because the test program on this computer did not accept 2027-01-01 on the day of this step.
- On 2027-01-01, `npm audit` showed 6 high warnings. All come from `ws`, which only the tools for building and testing use. The automatic fix would install a very old version of Cloudflare's tool, so it was not used.
- Tested in Claude (`claude.png`) and ChatGPT (`chatgpt.png`).

## Reflection

- **What I learned:** I learned how the host, client, server, and tool work together, and why a server needs storage to remember previous requests.
- **What was hard, and how I got past it:** Understanding who writes the final response was difficult, but testing and discussing examples helped me understand that the tool provides the text and the AI model builds the final answer.
- **What I will learn next on my own:** Next, I want to learn how to add storage to my server so it can remember information between requests.
