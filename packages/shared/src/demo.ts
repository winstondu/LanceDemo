/**
 * Fixed demo facts that more than one part needs to know. The seed stream owns the rest of the
 * mock hotel (staff, PINs, rooms, jobs) inside apps/api/src/seed/.
 */
export const DEMO_ADMIN = {
  username: "winston@lance.live",
  password: "lance",
  name: "Winston",
} as const;

export const DEMO_HOTEL_NAME = "Demo Hotel";

/** Production hostnames. The Worker routes by hostname: admin host → admin console, anything else → app + /api. */
export const APP_HOST = "lance.winstondu.com";
export const ADMIN_HOST = "lance-admin.winstondu.com";
