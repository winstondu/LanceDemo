/**
 * OWNER: api-work.
 * Floors, plans, board with workloads, activity, my jobs, job start / complete / stop / notes,
 * assignments, undo, and the hotel's live socket. Split into more files under routes/work/ if it grows.
 */
import { endpoints } from "@lance/shared";
import { Hono } from "hono";
import type { AppEnv } from "../lib/auth";
import { propertyStub } from "../lib/live";
import { stub } from "../lib/route";

export const workRoutes = new Hono<AppEnv>();

// map
stub(workRoutes, endpoints.floors);
stub(workRoutes, endpoints.floorPlan);
stub(workRoutes, endpoints.board);
stub(workRoutes, endpoints.activity);

// work
stub(workRoutes, endpoints.myJobs);
stub(workRoutes, endpoints.job);
stub(workRoutes, endpoints.startJob);
stub(workRoutes, endpoints.completeJob);
stub(workRoutes, endpoints.stopJob);
stub(workRoutes, endpoints.addNote);

// assignment
stub(workRoutes, endpoints.assign);
stub(workRoutes, endpoints.undo);

/** GET /api/live/property/:id → the hotel's PropertyDO (WebSocket). The socket's first message authenticates. */
workRoutes.get("/live/property/:id", (c) => propertyStub(c.req.param("id")).fetch(c.req.raw));
