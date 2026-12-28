/**
 * Worker ⇄ PropertyDO protocol. OWNER: api-work (it owns both ends: routes/work.ts,
 * routes/assignments.ts and do/property-do.ts) and may reshape the commands. Other streams
 * only use lib/live.ts (`broadcastToProperty`, `endPropertySessions`).
 */
import type { AssignmentBodyT } from "@lance/shared";

/** A change to work data. PropertyDO runs these one at a time: read, check rules, write atomically, broadcast. */
export type PropertyCommand =
	| { type: "assign"; propertyId: string; actorId: string; body: AssignmentBodyT }
	| { type: "undo"; propertyId: string; actorId: string; eventId: string; requestId: string }
	| { type: "job.start"; propertyId: string; actorId: string; jobId: string }
	| { type: "job.complete"; propertyId: string; actorId: string; jobId: string }
	| { type: "job.stop"; propertyId: string; actorId: string; jobId: string }
	| { type: "job.note"; propertyId: string; actorId: string; jobId: string; body: string };

/** Which live sockets to close when sessions end. */
export type EndSessionsFilter = { all: true } | { tokenHashes: string[] } | { staffIds: string[] } | { installationIds: string[] };
