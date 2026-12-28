/**
 * The app shell. On a phone the app fills the screen. On a wider screen it is centred in a single
 * phone-sized frame (FRAME in the theme), with a decorative 9:41 status bar like the original demo.
 *
 * Because the frame is smaller than the window on wide screens, anything that must stay INSIDE
 * the phone (sheets, banners, popups) is rendered through <Portal> into the frame's <OverlayHost/>,
 * never with React Native's <Modal> (which escapes to the whole window on the web). Use
 * `useFrame()` for the phone's size instead of useWindowDimensions().
 */
import { Ionicons } from "@expo/vector-icons";
import { DEMO_CLOCK_LABEL } from "@lance/shared";
import { createContext, useContext, useEffect, useId, useMemo, useSyncExternalStore } from "react";
import { Platform, StyleSheet, useWindowDimensions, View } from "react-native";
import { SafeAreaInsetsContext, SafeAreaFrameContext, useSafeAreaFrame, useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, FRAME, shadow } from "@/theme";
import { AppText } from "./AppText";

export interface FrameInfo {
  /** Size of the phone surface the app draws on. */
  width: number;
  height: number;
  /** True when the app is shown inside the phone frame on a wide screen. */
  framed: boolean;
}
const FrameContext = createContext<FrameInfo>({ width: FRAME.width, height: FRAME.height, framed: false });
export function useFrame(): FrameInfo {
  return useContext(FrameContext);
}

const STATUS_BAR_HEIGHT = 32;
const NO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

export function PhoneFrame({ children }: { children: React.ReactNode }) {
  const window = useWindowDimensions();
  const deviceInsets = useSafeAreaInsets();
  const deviceFrame = useSafeAreaFrame();
  const framed = Platform.OS === "web" && window.width >= FRAME.breakpoint;
  const info = useMemo<FrameInfo>(() => {
    if (!framed) return { width: window.width, height: window.height, framed: false };
    const height = Math.min(FRAME.height, Math.max(480, window.height - 32));
    return { width: FRAME.width, height: height - STATUS_BAR_HEIGHT, framed: true };
  }, [framed, window.width, window.height]);

  // One tree for both layouts: only styles and the decorative status bar differ. Moving between a
  // phone-sized and a wide window (arranging two tabs side by side) must not remount the app, or
  // every screen would lose what the person was doing.
  // Inside the frame there are no notches: safe-area insets are zero and the frame is the "screen".
  return (
    <FrameContext.Provider value={info}>
      <View style={framed ? styles.backdrop : styles.full}>
        <View style={framed ? [styles.frame, shadow, { width: FRAME.width, height: info.height + STATUS_BAR_HEIGHT }] : styles.full} testID={framed ? "phone-frame" : undefined}>
          {framed ? (
            <View style={styles.statusBar} accessibilityElementsHidden>
              <AppText variant="smallStrong" color={colors.inkSoft}>
                {DEMO_CLOCK_LABEL}
              </AppText>
              <View style={{ flexDirection: "row", gap: 6 }}>
                <Ionicons name="wifi" size={15} color={colors.inkSoft} />
                <Ionicons name="battery-full" size={15} color={colors.inkSoft} />
              </View>
            </View>
          ) : null}
          <SafeAreaFrameContext.Provider key="app" value={framed ? { x: 0, y: 0, width: info.width, height: info.height } : deviceFrame}>
            <SafeAreaInsetsContext.Provider value={framed ? NO_INSETS : deviceInsets}>
              <View style={{ flex: 1 }} testID="phone-surface">
                {children}
                <OverlayHost />
              </View>
            </SafeAreaInsetsContext.Provider>
          </SafeAreaFrameContext.Provider>
        </View>
      </View>
    </FrameContext.Provider>
  );
}

// ───────────── portal ─────────────

type Entry = { id: string; node: React.ReactNode };
let entries: Entry[] = [];
const listeners = new Set<() => void>();
function setEntries(next: Entry[]): void {
  entries = next;
  for (const listener of [...listeners]) listener();
}

/** Render children above everything else INSIDE the phone surface. */
export function Portal({ children }: { children: React.ReactNode }): null {
  const id = useId();
  useEffect(() => {
    const index = entries.findIndex((e) => e.id === id);
    setEntries(index === -1 ? [...entries, { id, node: children }] : entries.map((e) => (e.id === id ? { id, node: children } : e)));
  }, [id, children]);
  useEffect(() => () => setEntries(entries.filter((e) => e.id !== id)), [id]);
  return null;
}

function OverlayHost() {
  const current = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => entries,
    () => entries,
  );
  if (current.length === 0) return null;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {current.map((entry) => (
        <View key={entry.id} style={StyleSheet.absoluteFill} pointerEvents="box-none">
          {entry.node}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  full: { flex: 1, backgroundColor: colors.surface },
  backdrop: { flex: 1, backgroundColor: colors.backdrop, alignItems: "center", justifyContent: "center" },
  frame: { backgroundColor: colors.surface, borderRadius: FRAME.radius, overflow: "hidden", borderWidth: 1, borderColor: "#D5D5D0" },
  statusBar: { height: STATUS_BAR_HEIGHT, paddingHorizontal: 22, flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", paddingBottom: 4, backgroundColor: colors.surface },
});
