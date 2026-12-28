/**
 * Talking to the Durable Objects from routes, the seed and the admin console.
 * One PropertyDO per hotel (named by property id), one AccessRequestDO per request (named by request id).
 */
import { exports } from "cloudflare:workers";
import type { PropertyLiveEvent } from "@lance/shared";
import { properties } from "../db/schema";
import type { EndSessionsFilter, PropertyCommand } from "../do/property-protocol";
import { db } from "./db";
import { unwrap } from "./errors";

export function propertyStub(propertyId: string) {
	return exports.PropertyDO.getByName(propertyId);
}
export function accessRequestStub(requestId: string) {
	return exports.AccessRequestDO.getByName(requestId);
}

/**
 * Send a change to work data through the hotel's PropertyDO and return its result.
 * A refusal comes back as a thrown ApiError (e.g. 409 LIMIT_ROOMS with values), ready for the error handler.
 */
export async function sendPropertyCommand<T = unknown>(command: PropertyCommand): Promise<T> {
	return unwrap(await propertyStub(command.propertyId).command(command)) as T;
}

/**
 * Send a live event to every signed-on phone of the hotel. PropertyDO stamps the hotel's current
 * revision on it. Use it for things that are not work-data commands ("board.invalidate",
 * "demo.reset"); "board.delta" is sent by PropertyDO itself.
 */
export async function broadcastToProperty(propertyId: string, event: PropertyLiveEvent): Promise<number> {
	return propertyStub(propertyId).broadcast(propertyId, event);
}

/** The same event to every hotel. Returns the number of sockets reached. */
export async function broadcastToAllProperties(event: PropertyLiveEvent): Promise<number> {
	const rows = await db().select({ id: properties.id }).from(properties);
	const counts = await Promise.all(rows.map((row) => broadcastToProperty(row.id, event).catch(() => 0)));
	return counts.reduce((a, b) => a + b, 0);
}

/** Tell the matching live sockets of a hotel that their session ended, and close them. */
export async function endPropertySessions(propertyId: string, filter: EndSessionsFilter, reason: string): Promise<number> {
	return propertyStub(propertyId).endSessions(propertyId, filter, reason);
}

/** Cancel an open access request (the requester sees it end). Safe to call for unknown or finished requests. */
export async function cancelAccessRequest(requestId: string, reason: string): Promise<void> {
	await accessRequestStub(requestId).cancel(reason);
}
