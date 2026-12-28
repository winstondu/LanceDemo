/** The sign-ins table: the app admin, and every hotel's staff with their seeded PINs. */
import { PERSON_COLORS, STAFF_ROLE_LABELS, initialsOf } from "@lance/shared";
import { eq } from "drizzle-orm";
import { admins, staff } from "../db/schema";
import { verifySecret } from "../lib/crypto";
import { db } from "../lib/db";
import { seed } from "../seed/index";

export async function loadSignIns() {
	const signIns = seed.demoSignIns();
	const people = await db().select().from(staff).orderBy(staff.sortOrder, staff.createdAt);
	return {
		admin: signIns.admin,
		hotels: signIns.hotels.map((hotel) => {
			const rows = people.filter((p) => p.propertyId === hotel.propertyId);
			const seededIds = new Set(hotel.staff.map((s) => s.staffId));
			const seeded = hotel.staff.map((s) => {
				const row = rows.find((p) => p.id === s.staffId);
				return {
					staffId: s.staffId,
					name: row?.name ?? s.name,
					role: STAFF_ROLE_LABELS[row?.role ?? s.role],
					pin: s.pin,
					state: !row ? "missing" : row.lockedAt !== null ? "locked" : row.pinHash === null ? "no_pin" : "active",
					color: row ? PERSON_COLORS[row.avatarColor] : null,
					initials: initialsOf(row?.name ?? s.name),
					seeded: true,
				};
			});
			const added = rows
				.filter((p) => !seededIds.has(p.id))
				.map((p) => ({
					staffId: p.id,
					name: p.name,
					role: STAFF_ROLE_LABELS[p.role],
					pin: null,
					state: p.lockedAt !== null ? "locked" : p.pinHash === null ? "no_pin" : "active",
					color: PERSON_COLORS[p.avatarColor],
					initials: initialsOf(p.name),
					seeded: false,
				}));
			return { propertyId: hotel.propertyId, name: hotel.name, staff: [...seeded, ...added] };
		}),
	};
}

/** Do the shown password and PINs still match what is stored? Sequential, because each costs CPU. */
export async function checkSignIns(): Promise<{ adminMatches: boolean; pinMatches: Record<string, boolean> }> {
	const signIns = seed.demoSignIns();
	const [admin, people] = await Promise.all([
		db().query.admins.findFirst({ where: eq(admins.username, signIns.admin.username) }),
		db().select({ id: staff.id, pinHash: staff.pinHash }).from(staff),
	]);
	const stored = new Map(people.map((p) => [p.id, p.pinHash]));
	const pinMatches: Record<string, boolean> = {};
	for (const s of signIns.hotels.flatMap((h) => h.staff)) {
		if (!stored.has(s.staffId)) continue;
		const pinHash = stored.get(s.staffId) ?? null;
		pinMatches[s.staffId] = s.pin === null ? pinHash === null : await verifySecret(s.pin, pinHash);
	}
	return { adminMatches: await verifySecret(signIns.admin.password, admin?.passwordHash), pinMatches };
}
