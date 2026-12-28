/**
 * OWNER: api-access.
 * Installations, admin login and binding, PIN sign-on and lockout, one-time codes, logout,
 * access requests, staff creation. Split into more files under routes/access/ if it grows.
 */
import { endpoints } from "@lance/shared";
import { Hono } from "hono";
import type { AppEnv } from "../lib/auth";
import { accessRequestStub } from "../lib/live";
import { stub } from "../lib/route";

export const accessRoutes = new Hono<AppEnv>();

// installation
stub(accessRoutes, endpoints.createInstallation);
stub(accessRoutes, endpoints.myProperties);
stub(accessRoutes, endpoints.propertyStaff);

// sign-on
stub(accessRoutes, endpoints.adminLogin);
stub(accessRoutes, endpoints.pinLogin);
stub(accessRoutes, endpoints.codeCheck);
stub(accessRoutes, endpoints.pinCreate);
stub(accessRoutes, endpoints.logout);
stub(accessRoutes, endpoints.me);

// access requests
stub(accessRoutes, endpoints.createAccessRequest);
stub(accessRoutes, endpoints.resolveAccessRequest);
stub(accessRoutes, endpoints.decideAccessRequest);

// in-app admin panel
stub(accessRoutes, endpoints.adminProperties);
stub(accessRoutes, endpoints.adminBindProperty);
stub(accessRoutes, endpoints.adminSelectProperty);
stub(accessRoutes, endpoints.adminStaff);
stub(accessRoutes, endpoints.createStaff);
stub(accessRoutes, endpoints.issueStaffCode);

/** GET /api/live/request/:id → the request's AccessRequestDO (WebSocket). */
accessRoutes.get("/live/request/:id", (c) => accessRequestStub(c.req.param("id")).fetch(c.req.raw));
