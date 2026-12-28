import { View } from "react-native";
import { colors } from "@/theme";

/** Continuous bar for the worker panel ("Rooms 7/10"). Turns red when over, dark when full. */
export function ProgressBar({ value, max, height = 8, color }: { value: number; max: number; height?: number; color?: string }) {
  const ratio = max <= 0 ? (value > 0 ? 1 : 0) : Math.max(0, Math.min(1, value / max));
  const fill = color ?? (max > 0 && value > max ? colors.danger : colors.ink);
  return (
    <View style={{ height, borderRadius: height / 2, backgroundColor: colors.line, overflow: "hidden", flex: 1 }}>
      <View style={{ width: `${ratio * 100}%`, height: "100%", backgroundColor: fill, borderRadius: height / 2 }} />
    </View>
  );
}

/** One segment per room ("3 of 6"), as on the crew screen. `preview` segments are drawn blue. */
export function SegmentBar({ done, total, preview = 0 }: { done: number; total: number; preview?: number }) {
  const segments = Array.from({ length: Math.max(total, 0) + preview }, (_, i) => (i < done ? colors.ink : i < total ? colors.line : colors.info));
  return (
    <View style={{ flexDirection: "row", gap: 3 }}>
      {segments.map((bg, i) => (
        <View key={i} style={{ flex: 1, maxWidth: 44, height: 7, borderRadius: 4, backgroundColor: bg }} />
      ))}
    </View>
  );
}
