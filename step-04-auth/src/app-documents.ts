// An AI app says who it is with a web address, its Client ID Metadata Document. Our server
// fetches that address, so a stranger could try to send the server somewhere harmful.
// That is why we only accept documents from this short list.
const ALLOWED_DOCUMENTS = [
	"https://claude.ai/oauth/", // The Claude apps and Claude Code
	"https://chatgpt.com/oauth/", // ChatGPT
];

// new URL() first tidies up tricks such as "/oauth/../", so the check sees the real address.
export function isAllowedDocument(address: string): boolean {
	if (!URL.canParse(address)) return false;
	const { href } = new URL(address);
	return ALLOWED_DOCUMENTS.some((start) => href.startsWith(start));
}

// Better Auth has a fetcher for Node only, so a Worker needs its own. Better Auth also uses it
// for an app's public keys, and that call skips its own allowlist, so we check the list here too.
export async function fetchAppDocument(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
	const request = new Request(input, { ...init, redirect: "manual" });
	if (!isAllowedDocument(request.url)) throw new Error("This address is not on the list of known apps.");

	const response = await fetch(request);
	// "Go elsewhere" replies could lead off the list. 304 is different: it means "nothing changed".
	if ([301, 302, 303, 307, 308].includes(response.status)) {
		throw new Error("An app's document must not redirect.");
	}
	return response;
}
