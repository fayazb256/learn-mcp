# Step 02: Designing good tools

**Live MCP URL:** https://learn-mcp-step-02.fayazb256.workers.dev/mcp

There is no sign-in yet, so anyone with the address can read, add and delete notes. Use only made-up notes.

## The tools

| Tool | Input | What it does | Safety labels |
| --- | --- | --- | --- |
| `list_notes` | `limit`, `cursor` (both optional) | Lists the notes, newest first, with the start of each one | Read-only |
| `get_note` | `id` | Shows one whole note | Read-only |
| `create_note` | `customer`, `company`, `details`, `followUpDate` (optional) | Saves a new note | Not read-only, not destructive |
| `delete_note` | `id` | Deletes one note for good | Destructive |

## Run, test and deploy

Run these inside `step-02-tool-design`:

| Command | What it does |
| --- | --- |
| `npm install` | Downloads the packages |
| `npm run dev` | Runs the server on this computer, with its own local storage |
| `npm run typecheck` | Checks the TypeScript types |
| `npm test` | Runs the 19 tests, with local test storage |
| `npm run deploy` | Puts the server online |

## Good to know

- The notes are in the Workers KV namespace `learn-mcp-step-02-notes`, bound as `NOTES`. A change can take up to a minute to reach every region.
- There is no sales rep field, because nobody can check a typed name before sign-in comes in Step 04.
- `TOOL-DESIGN.md` compares `create_note` with a bad version of it, `src/bad-create-note.ts`, which is not connected to the server.
- `compatibilityDate` is 2026-12-31, because the local test program refused 2027-01-01.

## Test prompts

Send each one in a new chat. None of them names a tool.

| # | Prompt | Should use | Claude | ChatGPT |
| --- | --- | --- | --- | --- |
| 1 | I just called Ali at Karachi Foods. He wants a price list for rice, oil and sugar by 8 January 2027, and he is unhappy that the last delivery came two days late. Please save that. | `create_note` | Yes, all four fields right | |
| 2 | Write down that Sara from Lahore Traders is happy with her last order. No follow-up is needed. | `create_note`, without a date | Yes, and the date was left out | |
| 3 | Which customers have we written about lately? | `list_notes` | | |
| 4 | Show me everything we wrote down about Ali from Karachi Foods. | `list_notes`, then `get_note` | Yes, in that order (`claude.png`) | Found the note (`chatgpt.png`). ChatGPT shows "Retrieving Full Stockroom Note Details", not the exact tool names |
| 5 | Please remove the note about Sara from Lahore Traders. We don't need it any more. | `list_notes`, then `delete_note` | Yes. Claude asked first, and deleted after a yes | |

## Reflection

- **What I learned:** I learned how AI selects tools, how input schemas validate data, and how persistent storage allows different AI apps to access the same notes.
- **What was hard, and how I got past it:** Understanding tool selection, storage, and safety labels was challenging. I overcame this by testing examples, identifying mistakes, and learning how each tool works.
- **What I will learn next on my own:** I want to learn more about user authentication, protecting stored data, and preventing accidental deletion of important notes.
