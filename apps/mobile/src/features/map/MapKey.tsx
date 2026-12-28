/** OWNER: app-map. The key to the map's colours and marks. Every status has a code as well as a colour. */
import { STATUS_CODE_LABELS, STATUS_CODE_ORDER } from "@lance/shared";
import { View } from "react-native";
import Svg, { Circle, Defs, Line, Path, Pattern, Rect } from "react-native-svg";
import { colors, radius, shadow, spacing, statusColors } from "@/theme";
import { AppText } from "@/ui";
import { Sparkle, WorkOrderMark } from "./PlanDrawing";

function Row({ icon, label }: { icon: React.ReactNode; label: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, width: "50%", height: 22 }}>
      <View style={{ width: 26, alignItems: "center" }}>{icon}</View>
      <AppText variant="caption" color={colors.inkSoft} numberOfLines={1} style={{ flexShrink: 1 }}>
        {label}
      </AppText>
    </View>
  );
}

const icon = (children: React.ReactNode) => (
  <Svg width={18} height={18} viewBox="0 0 18 18">
    {children}
  </Svg>
);

/** `compact`: the map buttons are in a column on the right (a short phone), so the key sits beside them, not under them. */
export function MapKey({ compact = false }: { compact?: boolean }) {
  return (
    <View testID="map-key" accessibilityLabel="Key to the map" style={[{ position: "absolute", left: compact ? spacing.sm : spacing.md, right: compact ? 50 : spacing.md, top: compact ? 6 : 52, backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: spacing.sm + 2 }, shadow]}>
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        {STATUS_CODE_ORDER.map((code) => {
          const c = statusColors(code);
          return (
            <Row
              key={code}
              label={STATUS_CODE_LABELS[code]}
              icon={
                <View style={{ width: 26, height: 16, borderRadius: 4, backgroundColor: c.bg, borderWidth: 1, borderColor: c.border, alignItems: "center", justifyContent: "center" }}>
                  <AppText variant="caption" color={c.fg} style={{ fontSize: 8.5, lineHeight: 11, fontWeight: "700" }}>
                    {code}
                  </AppText>
                </View>
              }
            />
          );
        })}
        <Row label="Assigned worker" icon={icon(<Circle cx={9} cy={9} r={8} fill="#B892B4" />)} />
        <Row
          label="Unassigned"
          icon={icon(
            <>
              <Circle cx={9} cy={9} r={7.4} fill="#FFFFFF" stroke={colors.danger} strokeWidth={1.4} strokeDasharray="3 2.2" />
              <Circle cx={9} cy={7} r={2} fill={colors.danger} />
              <Path d="M5 13.4 a4 4 0 0 1 8 0 Z" fill={colors.danger} />
            </>,
          )}
        />
        <Row label="In cleaning" icon={icon(<Sparkle x={9} y={9} r={8} />)} />
        <Row label="Open work order" icon={icon(<WorkOrderMark x={9} y={9} r={8} />)} />
        <Row
          label="Out of order"
          icon={icon(
            <>
              <Defs>
                <Pattern id="lance-key-ooo" patternUnits="userSpaceOnUse" width={4} height={4} patternTransform="rotate(45)">
                  <Line x1={0} y1={0} x2={0} y2={4} stroke="#55554F" strokeWidth={1.4} opacity={0.6} />
                </Pattern>
              </Defs>
              <Rect x={1} y={2} width={16} height={14} rx={3} fill={statusColors("OOO").bg} />
              <Rect x={1} y={2} width={16} height={14} rx={3} fill="url(#lance-key-ooo)" />
            </>,
          )}
        />
        <Row
          label="Clean done"
          icon={icon(
            <>
              <Circle cx={9} cy={9} r={8} fill={colors.success} />
              <Path d="M5.2 9.2 l2.6 2.6 l5 -5.4" fill="none" stroke="#FFFFFF" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
            </>,
          )}
        />
      </View>
    </View>
  );
}
