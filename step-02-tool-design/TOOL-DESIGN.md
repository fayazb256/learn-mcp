# A bad tool and a good one

Both tools save the same note with the same code underneath. Only what the model can see is different. The bad one is in `src/bad-create-note.ts` and is not connected to the server. The good one is in `src/server.ts`, with its fields in `src/notes.ts`.

A sales rep says: "Save that Ali from Karachi Foods wants a price list on Friday."

| | Bad: `do_stuff` | Good: `create_note` | What goes wrong with the bad one |
| --- | --- | --- | --- |
| **Name** | `do_stuff` | `create_note` | It shares no word with the request. An app that searches tools by name may never show it to the model |
| **Description** | "Does something with data." | Says that it saves a note about a customer, and when to use it | It would fit any tool, so the model has to guess, or answers without saving anything |
| **Fields** | `a`, `b`, `c`, `d` | `customer`, `company`, `details`, `followUpDate` | The model can't know which box is which, so the company may land in the customer's place |
| **Limits** | Any text, even empty | 1 to 100 characters for names, up to 2,000 for details | An empty note is saved as if it were fine |
| **Date** | Any text | An exact day, such as `2027-01-08` | "Friday" is saved, and three weeks later nobody knows which Friday |
| **Optional field** | All four are required | `followUpDate` can be left out | With no date in the request, the model has to invent one |
| **Result** | "ok" | The saved note with its ID, as text and as structured data | The model has no ID, so it can't open or delete the note it just made |
| **Safety labels** | None | Not read-only, not destructive | The app must assume that the tool could destroy something |

## Why the good version is called correctly more often

The model never sees the code. It chooses from the name, the description and the input schema, so every clear word there is one guess less. The schema also catches the mistakes that are left: a wrong call is refused before the code runs, and the error says how to fix it.

This table is reasoning from the two designs. It is not a measured test.
