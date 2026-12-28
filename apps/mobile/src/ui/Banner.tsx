/**
 * Confirmation banners ("103 completed · 3 rooms left on your board", "207 moved from Maya to
 * Priya · Undo", "Can't assign: …"). PROPOSED.md: banners don't cover controls.
 *
 *   showBanner({ title: "103 completed", body: "3 rooms left on your board.", tone: "success" });
 *   showBanner({ title: message, action: { label: "Undo", onPress } });
 *
 * A screen decides where its banner goes by rendering <BannerSlot /> in its layout (in the flow,
 * so content moves instead of being covered). Screens without a slot get the banner floating at
 * the bottom, above the tab bar and the main action.
 *
 * A message belongs to the step that caused it. It goes away when the person moves on to another
 * screen; only a move made in the same breath as the message (a screen that confirms and closes
 * itself, like "103 completed" and back to My work) carries it along.
 */
import { Ionicons } from "@expo/vector-icons";
import { usePathname } from "expo-router";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { Pressable, View } from "react-native";
import { colors, radius, shadow, spacing } from "@/theme";
import { AppText } from "./AppText";
import { Portal } from "./Frame";

export interface BannerOptions {
  title: string;
  body?: string;
  tone?: "neutral" | "success" | "error";
  action?: { label: string; onPress: () => void };
  /** Milliseconds before it disappears. Default 5000; 0 keeps it until dismissed or replaced. */
  duration?: number;
}
interface BannerState extends BannerOptions {
  id: number;
  shownAt: number;
  carried: boolean;
}
/** A screen change this soon after the message is part of the same action, and keeps it. */
const SAME_ACTION_MS = 1000;

let current: BannerState | null = null;
let slots = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of [...listeners]) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function showBanner(options: BannerOptions): void {
  if (timer) clearTimeout(timer);
  current = { ...options, id: nextId++, shownAt: Date.now(), carried: false };
  const duration = options.duration ?? 5000;
  timer = duration > 0 ? setTimeout(dismissBanner, duration) : null;
  emit();
}
export function dismissBanner(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  if (current === null) return;
  current = null;
  emit();
}

function BannerView({ banner }: { banner: BannerState }) {
  const icon = banner.tone === "error" ? "alert-circle" : banner.tone === "success" ? "checkmark" : null;
  const iconColor = banner.tone === "error" ? "#FF9A91" : "#7FD6A4";
  return (
    <View
      testID="banner"
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={[{ backgroundColor: colors.banner, borderRadius: radius.lg, paddingVertical: spacing.md, paddingHorizontal: spacing.lg, flexDirection: "row", alignItems: "center", gap: spacing.md }, shadow]}
    >
      {icon ? <Ionicons name={icon} size={20} color={iconColor} /> : null}
      <View style={{ flex: 1 }}>
        <AppText variant="bodyStrong" color="#FFFFFF" testID="banner-title">
          {banner.title}
        </AppText>
        {banner.body ? (
          <AppText variant="small" color="#BDBDBD">
            {banner.body}
          </AppText>
        ) : null}
      </View>
      {banner.action ? (
        <Pressable
          testID="banner-action"
          accessibilityRole="button"
          onPress={() => {
            const action = banner.action!;
            dismissBanner();
            action.onPress();
          }}
          hitSlop={8}
          style={{ paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.pill, backgroundColor: "#3A3A3A" }}
        >
          <AppText variant="smallStrong" color="#FFFFFF">
            {banner.action.label}
          </AppText>
        </Pressable>
      ) : (
        <Pressable testID="banner-dismiss" accessibilityRole="button" accessibilityLabel="Dismiss" onPress={dismissBanner} hitSlop={8}>
          <Ionicons name="close" size={18} color="#BDBDBD" />
        </Pressable>
      )}
    </View>
  );
}

/** The message on show, for a screen that lays out its own place for it. */
export function useBanner(): BannerState | null {
  return useSyncExternalStore(subscribe, () => current, () => current);
}

/** Where this screen wants its banners: in the layout flow. Renders nothing while there is no banner. */
export function BannerSlot({ padded = true }: { padded?: boolean }) {
  const banner = useBanner();
  useEffect(() => {
    slots++;
    emit();
    return () => {
      slots--;
      emit();
    };
  }, []);
  if (!banner) return null;
  return (
    <View style={padded ? { paddingHorizontal: spacing.xl, paddingVertical: spacing.sm } : null}>
      <BannerView banner={banner} />
    </View>
  );
}

/** Mounted once in the root layout: shows the banner floating near the bottom when no screen has a BannerSlot. */
export function BannerFallback({ bottom = 96 }: { bottom?: number }) {
  const banner = useBanner();
  const pathname = usePathname();
  const lastPath = useRef(pathname);
  useEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    if (!current) return;
    // carried along once at most, and only by the move that came with it
    if (current.carried || Date.now() - current.shownAt > SAME_ACTION_MS) dismissBanner();
    else current.carried = true;
  }, [pathname]);
  const slotCount = useSyncExternalStore(subscribe, () => slots, () => slots);
  if (!banner || slotCount > 0) return null;
  return (
    <Portal>
      <View pointerEvents="box-none" style={{ position: "absolute", left: spacing.lg, right: spacing.lg, bottom }}>
        <BannerView banner={banner} />
      </View>
    </Portal>
  );
}
