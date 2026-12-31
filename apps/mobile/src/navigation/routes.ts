/**
 * Every route of the app, as typed href builders. Navigate with these instead of string
 * literals so a route can move without a hunt:
 *
 *   router.push(routes.pin(propertyId, staffId));
 *   <Redirect href={routes.work} />
 *
 * Route files live in app/ (Expo Router) and only re-export the feature screens.
 * Guards: see app/_layout.tsx. Signed-out screens are unreachable while signed on and vice versa.
 */
import type { Href } from "expo-router";

const p = (id: string) => encodeURIComponent(id);

export const routes = {
  // always reachable
  /** First screen when signed out; redirects to `work` / `admin` when signed on. */
  home: "/" as Href,
  demo: "/demo" as Href,

  // signed out · bind a new property (app-access)
  bind: "/bind" as Href,
  /** Staff request from an unbound phone. `signup` = "Sign up and bind this phone". */
  bindRequest: (signup: boolean) => `/bind/request?signup=${signup ? "1" : "0"}` as Href,
  bindAdmin: "/bind/admin" as Href,
  /** "I have a code" on a phone that is not bound yet: the code finds the hotel, and creating the PIN binds the phone. */
  bindCode: "/bind/code" as Href,

  // signed out · a bound property (app-access)
  /** Staff / Admin choice and "Who are you?" for a bound hotel. */
  property: (propertyId: string) => `/property/${p(propertyId)}` as Href,
  pin: (propertyId: string, staffId: string) => `/property/${p(propertyId)}/pin?staffId=${p(staffId)}` as Href,
  signup: (propertyId: string) => `/property/${p(propertyId)}/signup` as Href,
  code: (propertyId: string) => `/property/${p(propertyId)}/code` as Href,
  propertyAdmin: (propertyId: string) => `/property/${p(propertyId)}/admin` as Href,
  /** Create and confirm a PIN with a one-time code (from "I have a code" or an approved request). */
  createPin: (propertyId: string, code: string) => `/create-pin?propertyId=${p(propertyId)}&code=${p(code)}` as Href,

  // admin session (app-access)
  admin: "/admin" as Href,
  adminApprove: "/admin/approve" as Href,
  adminReview: (code: string) => `/admin/review?code=${p(code)}` as Href,
  adminStaff: "/admin/staff" as Href,
  adminNewStaff: "/admin/new-staff" as Href,
  /** The bell: phones that a staff code set up, each answered with Ok or Revoke. */
  adminNotifications: "/admin/notifications" as Href,
  /** "Review codes": every code issued at the hotel, with Revoke. */
  adminCodes: "/admin/codes" as Href,

  // staff session
  /** My work tab (app-work). */
  work: "/work" as Href,
  messages: "/messages" as Href,
  more: "/more" as Href,
  /** The hotel's activity feed (app-work); opened from the bell and from More. */
  activity: "/activity" as Href,
  job: (jobId: string) => `/job/${p(jobId)}` as Href,
  /** The supervisor map (app-map). Optional `roomId` preselects a room. */
  map: "/map" as Href,
  mapRoom: (roomId: string) => `/map?roomId=${p(roomId)}` as Href,
} as const;
