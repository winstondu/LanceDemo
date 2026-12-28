/**
 * Theme tokens. The look follows frames/*.png: white surfaces, near-black ink, pill-shaped
 * primary buttons, soft grey fields and chips, thin grey card borders.
 *
 * ONE colour per status and per person everywhere: always go through `statusColors(code)` and
 * `personColors(avatarColor)` (values live in @lance/shared so the admin console matches).
 */
import { PALETTE, PERSON_COLORS, STATUS_COLORS, type AvatarColor, type JobState, type StatusCode } from "@lance/shared";
import { Platform, type TextStyle } from "react-native";

export const colors = {
  ...PALETTE,
  /** Behind the phone frame on wide screens. */
  backdrop: "#ECECE8",
  overlay: "rgba(0,0,0,0.38)",
  /** Map: selected room outline; worker's rooms highlight. */
  mapSelection: PALETTE.selection,
  mapHighlight: "#111111",
  /** Wash over the selected worker's rooms in the Assign tool. */
  mapHighlightFill: "#F5C518",
  mapWall: "#3A3A3A",
  mapFloor: "#FAFAF8",
  mapCorridor: "#F0F0EC",
} as const;

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, xxxl: 32 } as const;
export const radius = { sm: 8, md: 12, lg: 16, xl: 24, pill: 999 } as const;

const family = Platform.select({
  web: "Roboto, -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif",
  default: undefined,
});

export const type = {
  title: { fontFamily: family, fontSize: 24, lineHeight: 30, fontWeight: "700", color: colors.ink },
  heading: { fontFamily: family, fontSize: 19, lineHeight: 24, fontWeight: "700", color: colors.ink },
  subheading: { fontFamily: family, fontSize: 16, lineHeight: 22, fontWeight: "600", color: colors.ink },
  body: { fontFamily: family, fontSize: 16, lineHeight: 22, fontWeight: "400", color: colors.ink },
  bodyStrong: { fontFamily: family, fontSize: 16, lineHeight: 22, fontWeight: "600", color: colors.ink },
  small: { fontFamily: family, fontSize: 14, lineHeight: 19, fontWeight: "400", color: colors.muted },
  smallStrong: { fontFamily: family, fontSize: 14, lineHeight: 19, fontWeight: "600", color: colors.ink },
  caption: { fontFamily: family, fontSize: 12, lineHeight: 16, fontWeight: "500", color: colors.muted },
  /** "ADMIN EMAIL", "NOTE": field and section labels. */
  label: { fontFamily: family, fontSize: 12, lineHeight: 16, fontWeight: "600", color: colors.muted, letterSpacing: 0.4, textTransform: "uppercase" },
  /** Room numbers on cards and tiles. */
  roomNumber: { fontFamily: family, fontSize: 22, lineHeight: 26, fontWeight: "700", color: colors.ink },
  /** The running timer. */
  timer: { fontFamily: family, fontSize: 36, lineHeight: 40, fontWeight: "700", color: colors.success },
  button: { fontFamily: family, fontSize: 17, lineHeight: 22, fontWeight: "600", color: "#FFFFFF" },
} as const satisfies Record<string, TextStyle>;
export type TextVariant = keyof typeof type;

export function statusColors(code: StatusCode): { bg: string; fg: string; border: string } {
  return STATUS_COLORS[code];
}
export function personColors(color: AvatarColor): { bg: string; fg: string } {
  return PERSON_COLORS[color];
}
export function jobStateColors(state: JobState): { bg: string; fg: string } {
  if (state === "in_progress") return { bg: colors.successBg, fg: colors.success };
  if (state === "completed") return { bg: colors.successBg, fg: colors.success };
  return { bg: colors.chip, fg: colors.inkSoft };
}

/** Size of the phone frame on wide screens, and the width above which the frame appears. */
export const FRAME = { width: 390, height: 844, breakpoint: 560, radius: 36 } as const;

export const hairline = { borderColor: colors.line, borderWidth: 1 } as const;
export const shadow = Platform.select({
  web: { boxShadow: "0 8px 30px rgba(0,0,0,0.12)" },
  default: { shadowColor: "#000", shadowOpacity: 0.12, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, elevation: 6 },
}) as object;
