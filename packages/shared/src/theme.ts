import type { AvatarColor, StatusCode } from "./enums";

/**
 * Colours shared by the app and the admin console so that each status and each
 * person has ONE colour everywhere (PROPOSED.md, "demo inconsistencies").
 * Values are taken from frames/15-property-board.png and frames/02-choose-staff-maya.png.
 */
export const STATUS_COLORS: Record<StatusCode, { bg: string; fg: string; border: string }> = {
  OD: { bg: "#F3E5CF", fg: "#8A5A1C", border: "#E2C99F" },
  OC: { bg: "#E4E6F0", fg: "#4D5677", border: "#C9CDE0" },
  VD: { bg: "#FBDDD9", fg: "#B23A31", border: "#F1B9B2" },
  VC: { bg: "#DCEBE0", fg: "#2F6B4A", border: "#BBD8C4" },
  VR: { bg: "#C5E3D1", fg: "#1F6B47", border: "#9CCDB1" },
  OOO: { bg: "#E6E6E3", fg: "#55554F", border: "#CFCFCA" },
};

export const PERSON_COLORS: Record<AvatarColor, { bg: string; fg: string }> = {
  sage: { bg: "#A8C39A", fg: "#FFFFFF" },
  mauve: { bg: "#B892B4", fg: "#FFFFFF" },
  slate: { bg: "#7E93AE", fg: "#FFFFFF" },
  clay: { bg: "#C48A55", fg: "#FFFFFF" },
  teal: { bg: "#5FA8A0", fg: "#FFFFFF" },
  gold: { bg: "#C9A94B", fg: "#FFFFFF" },
  rose: { bg: "#D48A94", fg: "#FFFFFF" },
  indigo: { bg: "#6F74B8", fg: "#FFFFFF" },
  olive: { bg: "#8F9457", fg: "#FFFFFF" },
  plum: { bg: "#8C5E86", fg: "#FFFFFF" },
  sky: { bg: "#6DA9D2", fg: "#FFFFFF" },
  rust: { bg: "#B5644A", fg: "#FFFFFF" },
};

/** Avatar colour order used when a new staff member is created. */
export const AVATAR_COLOR_ORDER = Object.keys(PERSON_COLORS) as AvatarColor[];

/** Base palette of the app (frames/*.png): near-black ink on white, pill buttons, soft grey chips. */
export const PALETTE = {
  ink: "#111111",
  inkSoft: "#3C3C3C",
  muted: "#8A8A8A",
  faint: "#B8B8B8",
  line: "#E4E4E4",
  chip: "#F1F1F1",
  surface: "#FFFFFF",
  canvas: "#F6F6F4",
  brand: "#17705A",
  success: "#2F6B4A",
  successBg: "#E3F1E7",
  danger: "#B23A31",
  dangerBg: "#FBE6E3",
  warning: "#8A5A1C",
  warningBg: "#F8EEDC",
  info: "#2F5FD0",
  infoBg: "#E5ECFB",
  banner: "#1C1C1C",
  selection: "#2F5FD0",
} as const;

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0]![0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]![0] ?? "") : "";
  return (first + last).toUpperCase();
}
