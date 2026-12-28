/** OWNER: seed stream. GET /api/demo/info and POST /api/demo/reset. */
import { DEMO_ADMIN, DEMO_NOW_MS, endpoints, serviceDateAt, type DemoInfoResponseT, type ResetScope } from "@lance/shared";
import { Hono } from "hono";
import type { AppEnv } from "../lib/auth";
import { rawDb } from "../lib/db";
import { route } from "../lib/route";
import { clearAccessData, resetAll, resetStaffAndPins, resetWorkData, seededPeople } from "../seed/index";

export const demoRoutes = new Hono<AppEnv>();

/**
 * What the demo menu lists: the admin sign-in and every hotel's active staff with their SEEDED
 * PINs. It never verifies a PIN (that costs CPU and this endpoint is public); instead it reads
 * what can be known cheaply: locked, no PIN, or a one-time code used since the seed (so the
 * person chose a new PIN).
 */
route(demoRoutes, endpoints.demoInfo, async () => {
	const [hotels, people, usedCodes] = await rawDb().batch<Record<string, unknown>>([
		rawDb().prepare(
			`SELECT p.id, p.name, p.timezone, p.demo_now,
			        (SELECT count(*) FROM floors f WHERE f.property_id = p.id) AS floor_count,
			        (SELECT count(*) FROM rooms r WHERE r.property_id = p.id) AS room_count
			 FROM properties p ORDER BY p.sort_order, p.name`,
		),
		rawDb().prepare("SELECT id, property_id, name, role, pin_hash IS NOT NULL AS has_pin, locked_at, seeded FROM staff WHERE status = 'active' ORDER BY sort_order, created_at, name"),
		rawDb().prepare("SELECT DISTINCT staff_id FROM staff_codes WHERE used_at IS NOT NULL"),
	]);
	const changedPin = new Set(usedCodes!.results.map((row) => row.staff_id as string));
	const demoNow = (hotels!.results[0]?.demo_now as number | undefined) ?? DEMO_NOW_MS;

	const response: DemoInfoResponseT = {
		demoNow,
		serviceDate: serviceDateAt(demoNow),
		admin: { username: DEMO_ADMIN.username, password: DEMO_ADMIN.password },
		properties: hotels!.results.map((hotel) => ({
			property: { id: hotel.id as string, name: hotel.name as string, timezone: hotel.timezone as string, floorCount: hotel.floor_count as number, roomCount: hotel.room_count as number },
			staff: people!.results
				.filter((person) => person.property_id === hotel.id)
				.map((person) => {
					const seeded = person.seeded ? seededPeople.get(person.id as string) : undefined;
					const hasPin = Boolean(person.has_pin);
					const changed = changedPin.has(person.id as string);
					let pin: string | null = seeded?.pin ?? null;
					let note: string | null = null;
					if (person.locked_at !== null) note = "Locked after five wrong PINs. An admin issues a reset code.";
					else if (!hasPin) note = "No PIN yet. An admin issues a code; enter it under I have a code.";
					else if (!seeded) note = "Added during the demo. They chose their own PIN.";
					else if (changed || seeded.pin === null) {
						pin = null;
						note = "Chose a new PIN during the demo.";
					}
					return { id: person.id as string, name: person.name as string, role: person.role as "housekeeper" | "supervisor" | "maintenance", pin, note };
				}),
		})),
	};
	return response;
});

const RESETS: Record<ResetScope, () => ReturnType<typeof resetAll>> = {
	all: resetAll,
	work: resetWorkData,
	staff: resetStaffAndPins,
	access: clearAccessData,
};

/** The Reset demo button. Public on purpose: the demo data is shared and disposable. */
route(demoRoutes, endpoints.demoReset, ({ body }) => RESETS[body.scope]());
