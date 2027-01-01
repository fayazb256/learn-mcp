import { env } from "cloudflare:workers";
import { z } from "zod";

// What the model fills in when it creates a note: the "form".
export const newNoteSchema = z.object({
	customer: z
		.string()
		.trim()
		.min(1)
		.max(100)
		.describe("The person the note is about, for example Ali"),
	company: z
		.string()
		.trim()
		.min(1)
		.max(100)
		.describe("The customer's company, for example Karachi Foods"),
	details: z
		.string()
		.trim()
		.min(1)
		.max(2000)
		.describe("What happened or what the customer wants, for example: Called Ali, wants a price list"),
	followUpDate: z.iso
		.date("Use an exact date as YYYY-MM-DD, for example 2027-01-08, not a weekday.")
		.optional()
		.describe(
			"The exact day to follow up, as YYYY-MM-DD, for example 2027-01-08. Leave it out if the user gave no day.",
		),
});

// The server adds these two, so the model never has to invent them.
export const noteSchema = newNoteSchema.extend({
	id: z.string(),
	createdAt: z.string(),
});

export type NewNote = z.infer<typeof newNoteSchema>;
export type Note = z.infer<typeof noteSchema>;

// Every note is one entry in Workers KV: the key is "note:<id>" and the value is the note.
const PREFIX = "note:";

// KV lists keys in alphabetical order. Counting down from a big number gives
// newer notes a smaller ID, so a list starts with the newest note.
function newId(now: number): string {
	const countdown = 9_999_999_999_999 - now;
	return `${countdown}-${crypto.randomUUID().slice(0, 8)}`;
}

export async function createNote(input: NewNote): Promise<Note> {
	const now = Date.now();
	const note: Note = { id: newId(now), createdAt: new Date(now).toISOString(), ...input };
	await env.NOTES.put(PREFIX + note.id, JSON.stringify(note));
	return note;
}

export async function getNote(id: string): Promise<Note | null> {
	return env.NOTES.get<Note>(PREFIX + id, "json");
}

export async function listNotes(limit: number, cursor?: string) {
	const page = await env.NOTES.list({ prefix: PREFIX, limit, cursor });
	const keys = page.keys.map((key) => key.name);
	if (keys.length === 0) return { notes: [] };

	// One read for the whole page, instead of one read for each note.
	const values = await env.NOTES.get<Note>(keys, "json");
	// A note that was deleted a moment ago can still be in the list, without a value.
	const notes = keys.map((key) => values.get(key)).filter((note) => note != null);
	return { notes, nextCursor: page.list_complete ? undefined : page.cursor };
}

// Returns false when there was no such note, because KV itself doesn't say.
export async function deleteNote(id: string): Promise<boolean> {
	if ((await getNote(id)) === null) return false;
	await env.NOTES.delete(PREFIX + id);
	return true;
}
