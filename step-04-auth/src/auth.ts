import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import { APIError, type BetterAuthOptions, betterAuth } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { fetchAppDocument, isAllowedDocument } from "./app-documents.ts";
import { createPersonalCompany, findMembership, listMemberships } from "./companies.ts";

export interface AuthEnv {
	AUTH_DB: D1Database;
	BETTER_AUTH_URL: string;
	BETTER_AUTH_SECRET: string;
	GOOGLE_CLIENT_ID: string;
	GOOGLE_CLIENT_SECRET: string;
}

// The address a token is made for. A token for any other server is refused.
export const mcpAddress = (env: { BETTER_AUTH_URL: string }) => `${env.BETTER_AUTH_URL}/mcp`;

// Call this once for each request: on Workers, a copy shared between requests can hang.
// Only src/auth.cli.ts passes its own database, to write the migration file.
export function createAuth(env: AuthEnv, database: BetterAuthOptions["database"] = env.AUTH_DB) {
	return betterAuth({
		appName: "Stockroom Notes",
		// Our own address. Links, cookies and tokens are made for it.
		baseURL: env.BETTER_AUTH_URL,
		// Signs the cookies and encrypts the private keys in the database.
		secret: env.BETTER_AUTH_SECRET,
		database,

		// Google proves who a person is. We never see or store a password.
		socialProviders: {
			google: {
				clientId: env.GOOGLE_CLIENT_ID,
				clientSecret: env.GOOGLE_CLIENT_SECRET,
				// Always ask which Google account, so that two people can share a computer.
				prompt: "select_account",
			},
		},
		// Google's own tokens are scrambled before they are stored.
		account: { encryptOAuthTokens: true },

		// Too many tries from one address are refused. The count is kept in D1, because a Worker
		// forgets its memory. Cloudflare sets this header itself, so a caller can't fake it.
		rateLimit: { enabled: true, storage: "database" },
		advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } },

		databaseHooks: {
			session: {
				create: {
					// Every session starts in a company. A new person gets an empty one of their own.
					before: async (session) => {
						const [first] = await listMemberships(env.AUTH_DB, session.userId);
						const activeOrganizationId =
							first?.orgId ?? (await createPersonalCompany(env.AUTH_DB, session.userId));
						return { data: { ...session, activeOrganizationId } };
					},
				},
			},
		},

		// The jwt plugin has a second way to get a token. It is off, because only the
		// sign-in flow below may give out tokens.
		disabledPaths: ["/token"],
		plugins: [
			// Makes the keys that sign our tokens, and shows the public half at /api/auth/jwks.
			jwt({ disableSettingJwtHeader: true }),

			// Companies, members, roles and invitations.
			organization({
				creatorRole: "admin",
				// The first sign-in makes the personal company. Nobody makes more through the API.
				allowUserToCreateOrganization: false,
				requireEmailVerificationOnInvitation: true,
			}),

			// Makes this Worker the sign-in server that Claude and ChatGPT talk to.
			mcp({
				resource: mcpAddress(env),
				loginPage: "/sign-in",
				consentPage: "/consent",
				scopes: ["openid", "profile", "email", "offline_access", "notes:read", "notes:write"],
				// Ten minutes. The app then gets a new token without asking the person again.
				accessTokenExpiresIn: 600,
				postLogin: {
					// Someone in more than one company chooses, and sees only their own companies.
					page: "/choose-company",
					shouldRedirect: async ({ user, session, isContinuation }) => {
						const companies = await listMemberships(env.AUTH_DB, user.id);
						const chosen = companies.some((company) => company.orgId === session.activeOrganizationId);
						return !chosen || (!isContinuation && companies.length > 1);
					},
					// Remembers the company with the approval, so that the token is for that company.
					consentReferenceId: async ({ user, session }) => {
						const orgId = session.activeOrganizationId;
						if (typeof orgId !== "string" || !(await findMembership(env.AUTH_DB, user.id, orgId))) {
							throw new APIError("FORBIDDEN", { message: "You are not a member of this company." });
						}
						return orgId;
					},
				},
				// Runs for every new token, also when an app renews one. A person who was removed
				// from the company gets no new token.
				customAccessTokenClaims: async ({ user, referenceId }) => {
					if (!user || !referenceId || !(await findMembership(env.AUTH_DB, user.id, referenceId))) {
						throw new APIError("BAD_REQUEST", {
							error: "invalid_grant",
							error_description: "This person is not a member of the company any more.",
						});
					}
					return { org_id: referenceId };
				},
			}),

			// Lets an app say who it is with a web address (see app-documents.ts). The older way,
			// where any app may register itself, stays off: Claude and ChatGPT don't need it.
			cimd({
				fetchClientMetadataResource: fetchAppDocument,
				isMetadataDocumentUrlAllowed: isAllowedDocument,
				metadataProfile: "mcp-2026-07-28",
			}),
		],
	});
}

export type Auth = ReturnType<typeof createAuth>;
