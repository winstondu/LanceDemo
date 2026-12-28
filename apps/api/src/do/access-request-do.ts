/**
 * AccessRequestDO: one per access request (name = request id). OWNER: api-access.
 *
 * To implement (TECH_PLAN.md "AccessRequestDO", shared/live.ts "request socket"):
 *   - accept the requester's socket; first message is RequestLiveAuth (installation + connectSecret)
 *   - send { type: "request.state", state } after auth and on every change
 *   - one alarm for both: refresh an unscanned code every REQUEST_CODE_TTL_MS, and cancel the
 *     request when the requester stayed disconnected for REQUEST_RECONNECT_GRACE_MS
 *   - a close with LIVE_CLOSE.CLIENT_CLOSED or GOING_AWAY cancels at once; any other close starts the grace period
 *   - on every wake, a missing access_requests row means the request is gone: close with REQUEST_FINISHED
 *
 * The two methods below are called from outside api-access and must keep their signatures:
 *   cancel(reason)   seed's clearAccessData / resets, via lib/live.ts cancelAccessRequest
 *   isConnected()    admin console status
 */
import { LanceDurableObject } from "../lib/do-base";

export class AccessRequestDO extends LanceDurableObject {
	override async fetch(_request: Request): Promise<Response> {
		return Response.json(
			{ error: { code: "NOT_IMPLEMENTED", message: "The access request socket is not implemented yet." } },
			{ status: 501 },
		);
	}

	/** Cancel the request now: mark the row cancelled (if it still exists), tell the requester, close the socket. */
	async cancel(_reason: string): Promise<void> {
		// STUB
	}

	/** Whether the requester's app is connected right now. */
	async isConnected(): Promise<boolean> {
		return this.ctx.getWebSockets().length > 0;
	}
}
