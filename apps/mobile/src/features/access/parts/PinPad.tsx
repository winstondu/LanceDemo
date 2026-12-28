/** Four dots and the 4-digit keypad (frames/03-enter-pin.png). Also takes digits from a real keyboard. */
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect } from "expo-router";
import { useCallback, useRef } from "react";
import { Platform, Pressable, View } from "react-native";
import { colors, radius, spacing } from "@/theme";
import { AppText } from "@/ui";
import { PIN_LENGTH, pressPinKey } from "../logic";

export function PinDots({ count, error }: { count: number; error?: boolean }) {
  return (
    <View testID="pin-dots" accessibilityLabel={`${count} of ${PIN_LENGTH} digits entered`} style={{ flexDirection: "row", gap: 18, justifyContent: "center" }}>
      {Array.from({ length: PIN_LENGTH }, (_, i) => (
        <View key={i} style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: i < count ? (error ? colors.danger : colors.ink) : colors.line }} />
      ))}
    </View>
  );
}

const ROWS = [
  ["1", "2", "3"],
  ["4", "5", "6"],
  ["7", "8", "9"],
  ["back", "0", ""],
];

export function PinPad({ pin, onChange, disabled }: { pin: string; onChange: (pin: string) => void; disabled?: boolean }) {
  // Quick taps can arrive before React re-renders, so the latest value is kept in a ref.
  const latest = useRef({ pin, onChange, disabled });
  latest.current = { pin, onChange, disabled };
  const press = useCallback((key: string) => {
    const { pin: current, onChange: change, disabled: off } = latest.current;
    if (off) return;
    const next = pressPinKey(current, key);
    if (next === current) return;
    latest.current.pin = next;
    change(next);
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== "web") return;
      const onKey = (event: KeyboardEvent) => {
        if (event.metaKey || event.ctrlKey || event.altKey || event.target instanceof HTMLInputElement) return;
        if (event.key === "Backspace") press("back");
        else if (/^\d$/.test(event.key)) press(event.key);
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }, [press]),
  );

  return (
    <View style={{ gap: spacing.md, alignSelf: "center", opacity: disabled ? 0.4 : 1 }} testID="pin-pad">
      {ROWS.map((row, r) => (
        <View key={r} style={{ flexDirection: "row", gap: spacing.lg }}>
          {row.map((key, k) =>
            key === "" ? (
              <View key={k} style={{ width: 80 }} />
            ) : (
              <Pressable
                key={k}
                testID={`pin-key-${key}`}
                accessibilityRole="button"
                accessibilityLabel={key === "back" ? "Delete" : key}
                disabled={disabled}
                onPress={() => press(key)}
                style={({ pressed }) => ({
                  width: 80,
                  height: 66,
                  borderRadius: radius.lg,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: key === "back" ? "transparent" : pressed ? colors.line : colors.chip,
                })}
              >
                {key === "back" ? <Ionicons name="chevron-back" size={22} color={colors.muted} /> : <AppText style={{ fontSize: 28, lineHeight: 34, fontWeight: "600" }}>{key}</AppText>}
              </Pressable>
            ),
          )}
        </View>
      ))}
    </View>
  );
}
