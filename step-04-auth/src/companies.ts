// Who belongs to which company, read from the sign-in database.
export interface Membership {
	orgId: string;
	orgName: string;
	role: string;
}

export async function listMemberships(db: D1Database, userId: string): Promise<Membership[]> {
	const { results } = await db
		.prepare(
			`SELECT o.id AS orgId, o.name AS orgName, m.role AS role
			 FROM member m JOIN organization o ON o.id = m.organizationId
			 WHERE m.userId = ? ORDER BY m.createdAt`,
		)
		.bind(userId)
		.all<Membership>();
	return results;
}

// null means "not a member", so the caller must refuse.
export async function findMembership(db: D1Database, userId: string, orgId: string): Promise<Membership | null> {
	return db
		.prepare(
			`SELECT o.id AS orgId, o.name AS orgName, m.role AS role
			 FROM member m JOIN organization o ON o.id = m.organizationId
			 WHERE m.userId = ? AND m.organizationId = ?`,
		)
		.bind(userId, orgId)
		.first<Membership>();
}

// A person with no company gets an empty one with only them in it. They never pick a company
// from a list: joining a real company takes an invitation from its admin.
// The IDs come from the user's ID, so two sign-ins at the same moment can't make two companies.
export async function createPersonalCompany(db: D1Database, userId: string): Promise<string> {
	const orgId = `personal-${userId}`;
	const now = new Date().toISOString();
	// A batch is all or nothing, so there is never a company without its admin.
	await db.batch([
		db
			.prepare(
				`INSERT OR IGNORE INTO organization (id, name, slug, createdAt)
				 SELECT ?1, name || '''s company', ?1, ?2 FROM user WHERE id = ?3`,
			)
			.bind(orgId, now, userId),
		db
			.prepare(
				`INSERT OR IGNORE INTO member (id, organizationId, userId, role, createdAt)
				 VALUES (?1, ?1, ?2, 'admin', ?3)`,
			)
			.bind(orgId, userId, now),
	]);
	return orgId;
}

export const MEMBERS_LIMIT = 100;

// Only for admins: the caller of this function must check the role first.
export async function listMembers(db: D1Database, orgId: string) {
	const { results } = await db
		.prepare(
			`SELECT u.name AS name, m.role AS role
			 FROM member m JOIN user u ON u.id = m.userId
			 WHERE m.organizationId = ? ORDER BY u.name LIMIT ?`,
		)
		// One more than we show, to know whether there are more.
		.bind(orgId, MEMBERS_LIMIT + 1)
		.all<{ name: string; role: string }>();
	return { members: results.slice(0, MEMBERS_LIMIT), more: results.length > MEMBERS_LIMIT };
}
