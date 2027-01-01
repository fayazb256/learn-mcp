# Step 03: Resources and prompts

**Live MCP URL:** https://learn-mcp-step-03.fayazb256.workers.dev/mcp

There is no sign-in yet, so anyone with the address can read, add and delete notes. Use only made-up notes.

## Notes as resources

- Every note has the address `note://{id}`, and opening it gives the full note as text.
- The attach menu shows one line for each note: customer, company, first words of the details, and saved date (UTC). The ID is only in the address.
- The menu holds the 50 newest notes, because the SDK sends the resource list as one page. An older note still opens by its address.
- Saved copies are marked `private` and may be kept for one minute. This is a rule for apps, not a lock.

## The "list has changed" message

The server sends `notifications/resources/list_changed` when a note is created or deleted. Only an app with an open `subscriptions/listen` stream hears it, and only if that stream is on the same running copy of the Worker, because Cloudflare can run many copies and they don't share the message. That is fine here: the message carries no data, the notes are safe in Workers KV, and an app that missed it gets the right list the next time it asks.

To hear it, run `npm run dev`, then open two Git Bash windows. If the server shows another port than 5173, change it in both commands.

Window 1 listens, and stays open (Ctrl + C stops it):

```bash
curl -N http://localhost:5173/mcp \
  -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" \
  -H "MCP-Protocol-Version: 2026-07-28" -H "Mcp-Method: subscriptions/listen" \
  -d '{"jsonrpc":"2.0","id":"bell","method":"subscriptions/listen","params":{"notifications":{"resourcesListChanged":true},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}'
```

Window 2 saves a made-up note, and the message appears in window 1:

```bash
curl http://localhost:5173/mcp \
  -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" \
  -H "MCP-Protocol-Version: 2026-07-28" -H "Mcp-Method: tools/call" -H "Mcp-Name: create_note" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"create_note","arguments":{"customer":"Ali","company":"Karachi Foods","details":"Made-up bell test"},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}'
```

## The `summarize_notes` prompt

A manager picks it from a menu. It asks for a summary of the notes saved in the last 7 days, grouped by customer. One optional blank, `tag`, takes a topic or keyword, such as `complaint`. The notes have no tag field, so the request tells the model to read every note of the week in full with `get_note`. The list shows only the first 80 characters, so a word later in the note would be missed.

The server only writes the request. The model in the manager's app reads the notes and writes the summary.

### Why MCP prompts are rarely used today

A prompt helps only if the app shows a menu for prompts, and the person knows it is there and picks it. Many apps show tools only. A skill served over MCP (step 10) can hold the same kind of instructions:

| | Prompt | Skill over MCP |
| --- | --- | --- |
| Who picks it | A person, from a menu | The model, from the skill's description, when the task fits |
| When it loads | When the person picks it | When the model needs it, so it takes little space until then |
| Across apps | Only where the app has a menu for prompts | The person just asks in their own words, in an app that loads skills |

## Tool, resource or prompt?

| Feature | What it is | Who decides to use it | Why |
| --- | --- | --- | --- |
| `list_notes` | Tool | The model | It looks for notes while it works on a question |
| `get_note` | Tool | The model | It reads a full note when it needs one |
| `create_note` | Tool | The model, when the user asks to save something | It changes data, and a resource or a prompt must not |
| `delete_note` | Tool | The model, when the user asks to delete a note | It changes data, and can't be undone |
| `note://{id}` | Resource | The person | A rep attaches the exact note, so there is no guess between two customers called Ali |
| `summarize_notes` | Prompt | The person | A manager starts the same request every week, without typing it |

`get_note` and `note://{id}` give the same note, and both stay. The difference is who chooses the note: with the tool, Claude finds it on its own, and with the resource, the sales rep picks it. Apps that show only tools also still work.

Nothing needs to move now. In step 10, the steps inside `summarize_notes` could become a skill, so that a manager can ask in their own words and doesn't need a menu.

## What each app shows (tested on 2 January 2027)

| App | Tools | Prompt | Notes as resources |
| --- | --- | --- | --- |
| Claude desktop app | Yes. It saved two made-up notes | Yes, in **+**, then **Plugins**, as "Summarize this week's customer notes". It arrives in the chat as an attached text | We didn't find a place to attach them |
| ChatGPT in the browser | Yes. It found the complaint (`chatgpt.png`) | Not seen in a menu. We asked in our own words instead | Not seen in a menu |
| MCP Inspector 2.21.0 | Not tried in this step | Not tried in this step | Yes. We opened the complaint note by its `note://` address (`inspector-resource.png`) |

Test of the prompt with `complaint` (`claude.png`): two notes were saved for Ali, and only one of them has a complaint, after the first 80 characters. Claude summarized that one and left the price list note out.

Without the prompt, we typed a request for a weekly summary in ChatGPT. The main facts were right, but it added things that the notes don't say, such as "High" priority. The prompt tells the model to use only what the notes say.

## Reflection

- **What I learned:** I learned the differences between MCP tools, resources, and prompts, and how each helps users interact with AI in different ways.
- **What was hard, and how I got past it:** Understanding how to find the correct notes and avoid missing important details was challenging. I overcame this by testing examples and improving how notes are retrieved and displayed.
- **What I will learn next on my own:** I want to explore how MCP prompts differ from skills and learn more about authentication, access control, and preventing accidental data deletion.
