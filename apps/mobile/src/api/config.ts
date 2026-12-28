import { Platform } from "react-native";

/**
 * Where the API lives. On the web the app is served by the same Worker as /api, so the origin is
 * the page's own. A native build (or a dev server on another origin) sets EXPO_PUBLIC_API_URL.
 */
export function apiOrigin(): string {
  const configured = process.env.EXPO_PUBLIC_API_URL;
  if (configured) return configured.replace(/\/$/, "");
  if (Platform.OS === "web" && typeof window !== "undefined") return window.location.origin;
  return "http://localhost:8787";
}

/** http(s)://host → ws(s)://host */
export function liveOrigin(): string {
  return apiOrigin().replace(/^http/, "ws");
}
