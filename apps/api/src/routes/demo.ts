/** OWNER: seed stream. GET /api/demo/info and POST /api/demo/reset. */
import { endpoints } from "@lance/shared";
import { Hono } from "hono";
import type { AppEnv } from "../lib/auth";
import { stub } from "../lib/route";

export const demoRoutes = new Hono<AppEnv>();

stub(demoRoutes, endpoints.demoInfo);
stub(demoRoutes, endpoints.demoReset);
