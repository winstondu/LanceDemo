/**
 * The seed interface. FROZEN by the foundation: the seed stream implements these in
 * seed/index.ts, the admin console and POST /api/demo/reset call them.
 *
 * Every function:
 *  - works on a database in any state (empty, half-reset, heavily used);
 *  - tells connected phones what happened by broadcasting { type: "demo.reset", scope } to every
 *    hotel (lib/live.ts broadcastToAllProperties) AFTER the data is in place, and closes live
 *    sockets whose sessions it deleted (endPropertySessions);
 *  - returns the rows written per table and how long it took.
 */
import type { FloorPlanImport, ResetResult } from "@lance/shared";

export interface SeedApi {
	/**
	 * Scope "all": wipe every table and load the mock hotels again: properties, the admin
	 * (DEMO_ADMIN), staff with their seeded PINs, floors, plans, rooms, shifts, jobs, notes.
	 * Installations, bindings, sessions, requests and codes are removed, so every phone returns
	 * to the first screen and registers again. Open access requests are cancelled first
	 * (cancelAccessRequest).
	 */
	resetAll(): Promise<ResetResult>;

	/**
	 * Scope "work": put rooms (occupancy, condition, out of order), shifts, jobs, notes and events
	 * back to the seed; set properties.revision forward (never backward) so clients notice.
	 * Staff, PINs, phones and sessions are untouched: people stay signed on.
	 */
	resetWorkData(): Promise<ResetResult>;

	/**
	 * Scope "staff": put staff back to the seeded people with their seeded PINs, unlocked.
	 * People created since (sign-ups, admin-created) are removed together with their sessions,
	 * codes and shifts; their jobs become unassigned. All staff sessions end; phones stay bound.
	 */
	resetStaffAndPins(): Promise<ResetResult>;

	/**
	 * Scope "access": remove installations, bindings, sessions, access requests and one-time codes.
	 * Hotels, staff, PINs and work are untouched. Every phone returns to the first screen.
	 */
	clearAccessData(): Promise<ResetResult>;

	/** Run resetAll() when the database has no properties yet (first request after a fresh migration). */
	seedIfEmpty(): Promise<boolean>;

	/** The sign-ins the demo menu and the admin console list. PINs are the seeded ones. */
	demoSignIns(): DemoSignIns;
}

export interface DemoSignIns {
	admin: { username: string; password: string; name: string };
	hotels: Array<{
		/** properties.id */
		propertyId: string;
		name: string;
		staff: Array<{ staffId: string; name: string; role: "housekeeper" | "supervisor" | "maintenance"; pin: string | null }>;
	}>;
}

/**
 * The floor plan import output (floorplans/import script → seed/generated/floorplans.json).
 * Shape and validation live in @lance/shared (FloorPlanImportSchema).
 */
export type { FloorPlanImport };
