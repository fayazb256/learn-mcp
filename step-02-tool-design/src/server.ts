import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
	createNote,
	deleteNote,
	getNote,
	listNotes,
	newNoteSchema,
	type Note,
	noteSchema,
} from "./notes.ts";

const noteId = z
	.string()
	.regex(/^\d{13}-[0-9a-f]{8}$/, "This is not a note ID. Use list_notes to find the right ID.")
	.describe("The note's ID, as given by list_notes or create_note");

// The list shows only the start of each note, to keep the answer small.
const PREVIEW_LENGTH = 80;

// In the list, each note has a short preview in place of its full details.
const noteRowSchema = noteSchema.omit({ details: true }).extend({ preview: z.string() });

const text = (value: string) => ({ content: [{ type: "text" as const, text: value }] });

// An error the model can act on: it says what went wrong and what to do next.
const problem = (message: string) => ({ ...text(message), isError: true });

// Every result has two parts: text for people (and for apps that show only text),
// and structuredContent, the same facts as data, for the model and later for widgets.
const followUp = (note: { followUpDate?: string }) =>
	note.followUpDate ? ` Follow up on ${note.followUpDate}.` : "";

const describeNote = (note: Note) =>
	`${note.customer} (${note.company}): ${note.details}${followUp(note)} [ID ${note.id}]`;

// Called once for every request, so no request can see another one's data.
export function createServer(): McpServer {
	const server = new McpServer({ name: "learn-mcp-step-02", version: "1.0.0" });

	server.registerTool(
		"list_notes",
		{
			title: "List customer notes",
			description:
				"Lists the saved notes about customers, newest first, with each note's ID, customer, company and first words. Use it to find notes about a customer or a company, or to see recent notes. For the full text of one note, use get_note. A note saved less than a minute ago may not be in the list yet.",
			inputSchema: z.object({
				limit: z.number().int().min(1).max(50).default(20).describe("How many notes to return"),
				cursor: z
					.string()
					.min(1)
					.max(1000)
					.optional()
					.describe("The nextCursor from the last call, to get the next page. Leave it out for the first page."),
			}),
			outputSchema: z.object({
				notes: z.array(noteRowSchema),
				nextCursor: z.string().optional().describe("Present only when there are more notes"),
			}),
			annotations: { readOnlyHint: true, openWorldHint: false },
		},
		async ({ limit, cursor }) => {
			let page: Awaited<ReturnType<typeof listNotes>>;
			try {
				page = await listNotes(limit, cursor);
			} catch (error) {
				// Keep the real reason in our logs. The model gets only what it can act on.
				console.error("list_notes failed", error);
				return problem(
					cursor
						? "The list could not be read from this cursor. Call list_notes again without a cursor to start from the first page."
						: "The notes could not be read just now. Nothing was changed. Try again in a minute.",
				);
			}
			const { notes, nextCursor } = page;
			const rows = notes.map(({ details, ...rest }) => ({
				...rest,
				preview: details.length > PREVIEW_LENGTH ? `${details.slice(0, PREVIEW_LENGTH)}…` : details,
			}));
			const lines = rows.map(
				(row) => `- ${row.customer} (${row.company}): ${row.preview}${followUp(row)} [ID ${row.id}]`,
			);
			const summary =
				rows.length === 0 ? "No notes to show." : `Notes, newest first:\n${lines.join("\n")}`;
			const more = nextCursor ? `\nThere are more notes. Next cursor: ${nextCursor}` : "";
			return { ...text(summary + more), structuredContent: { notes: rows, nextCursor } };
		},
	);

	server.registerTool(
		"get_note",
		{
			title: "Read one customer note",
			description: "Shows the details of one note. Use it when you already have the note's ID.",
			inputSchema: z.object({ id: noteId }),
			outputSchema: noteSchema,
			annotations: { readOnlyHint: true, openWorldHint: false },
		},
		async ({ id }) => {
			const note = await getNote(id);
			if (note === null) {
				return problem(
					"Note not found. It may have been deleted or the ID may be incorrect. Use list_notes to check available notes and find the correct ID, then try again.",
				);
			}
			return { ...text(describeNote(note)), structuredContent: note };
		},
	);

	server.registerTool(
		"create_note",
		{
			title: "Save a customer note",
			description:
				"Saves a new note about a customer. Use it when the user wants to save, write down or remember something about a customer, such as a call, a visit or a request.",
			inputSchema: newNoteSchema,
			outputSchema: noteSchema,
			// It adds a note and never changes an old one. Without destructiveHint: false,
			// a client must assume that a tool that writes can also destroy.
			annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
		},
		async (input) => {
			const note = await createNote(input);
			return { ...text(`Saved. ${describeNote(note)}`), structuredContent: note };
		},
	);

	server.registerTool(
		"delete_note",
		{
			title: "Delete one customer note",
			description:
				"Deletes one note for good. It can't be brought back. Use it only when the user asks to delete or remove a note. Needs the note's ID, which list_notes gives.",
			inputSchema: z.object({ id: noteId }),
			outputSchema: z.object({ deletedId: z.string() }),
			annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
		},
		async ({ id }) => {
			if (!(await deleteNote(id))) {
				// No "try again" here: if the note is already gone, the model must not pick another one.
				return problem(
					"Note not found, so nothing was deleted. It may already have been deleted, or the ID may be incorrect. Use list_notes to check.",
				);
			}
			return { ...text(`Deleted note ${id}.`), structuredContent: { deletedId: id } };
		},
	);

	return server;
}
