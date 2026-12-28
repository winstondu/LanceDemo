import { LIVE_CLOSE } from "@lance/shared";
import { beforeAll, describe, expect, it } from "vitest";
import { call, openSocket, record } from "../helpers";
import { PINS, adminOn, boundPhone, loadFixture, newPhone, openRequest } from "./fixture";

beforeAll(loadFixture);

/** A supervisor signed on at a bound phone, with the hotel's live socket open. */
async function supervisorSocket() {
	const phone = await boundPhone("p1");
	const signOn = await call("POST", "/api/auth/pin", { installation: phone.installation, body: { propertyId: "p1", staffId: "s_sup", pin: PINS.s_sup } });
	const token: string = signOn.json.session.token;
	const socket = await openSocket("/api/live/property/p1");
	const log = record(socket);
	socket.send(JSON.stringify({ type: "auth", token, installation: phone.installation }));
	expect(await log.next()).toMatchObject({ type: "ready" });
	return { phone, token, log };
}

describe("what signed-on phones hear about access changes", () => {
	it("closes the session's live socket on logout", async () => {
		const { phone, token, log } = await supervisorSocket();
		await call("POST", "/api/auth/logout", { installation: phone.installation, token });
		expect(await log.next()).toMatchObject({ type: "session.ended" });
		expect((await log.closed).code).toBe(LIVE_CLOSE.SESSION_ENDED);
	});
	it("tells the hotel to refetch when a person is added by an admin or by an approved request", async () => {
		const { log } = await supervisorSocket();
		const adminPhone = await newPhone();
		const auth = { installation: adminPhone.installation, token: await adminOn(adminPhone, { bind: "p1" }) };

		await call("POST", "/api/staff", { ...auth, body: { name: "Dee Park", role: "housekeeper" } });
		expect(await log.next()).toMatchObject({ type: "board.invalidate", reason: "staff" });

		const request = await openRequest(await boundPhone("p1"), { wantsPhone: false, wantsUser: true, name: "Eli Roth", role: "maintenance" });
		await call("POST", "/api/access-requests/resolve", { ...auth, body: { code: request.state.code } });
		const decided = await call("POST", `/api/access-requests/${request.requestId}/decision`, { ...auth, body: { phone: null, user: "approved" } });
		expect(decided.status).toBe(200);
		expect(await log.next()).toMatchObject({ type: "board.invalidate", reason: "staff" });
		// the two new people got different avatar colours
		const people = (await call("GET", "/api/admin/staff", auth)).json.staff;
		const colours = people.filter((p: any) => p.status === "active").map((p: any) => p.avatarColor);
		expect(new Set(colours).size).toBe(colours.length);
	});
});
