import type { AssignableWorker, Job } from "../src/index";
import { DEMO_DATE, DEMO_NOW_MS, defaultShiftBounds } from "../src/index";

let seq = 0;
export function job(partial: Partial<Job> & Pick<Job, "roomId">): Job {
  seq++;
  return {
    id: `job-${seq}`,
    propertyId: "p1",
    kind: "clean",
    serviceDate: DEMO_DATE,
    state: "not_started",
    assigneeId: null,
    priority: "standard",
    plannedMinutes: 30,
    startedAt: null,
    completedAt: null,
    version: 1,
    cleanType: "full_service",
    category: "stayover",
    title: null,
    description: null,
    source: null,
    createdAt: 0,
    notes: [],
    ...partial,
  };
}
export const shift = defaultShiftBounds();
export const NOW = DEMO_NOW_MS;
export function worker(partial: Partial<AssignableWorker> & { id: string }): AssignableWorker {
  return {
    name: `${partial.id} Person`,
    role: "housekeeper",
    shift,
    limits: { maxRooms: 10, maxCheckouts: 6, maxFloors: 2 },
    ...partial,
  };
}
/** rooms r101..r1NN on floor f1, r2NN on f2, ... */
export const floorOfRoom: Record<string, string> = new Proxy(
  {},
  { get: (_t, key) => (typeof key === "string" && /^r\d/.test(key) ? `f${key[1]}` : undefined) },
) as Record<string, string>;
export const room = (number: string, outOfOrder = false) => ({ id: `r${number}`, number, floorId: `f${number[0]}`, outOfOrder });
export const staffNames = { maya: "Maya Chen", priya: "Priya Patel", rosa: "Rosa Alvarez", sam: "Sam Okafor", jordan: "Jordan Blake" };
