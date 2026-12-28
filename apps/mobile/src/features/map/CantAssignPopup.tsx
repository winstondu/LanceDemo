/**
 * OWNER: app-map. The "Can't assign" message. MapScreen places it on the line under the map, above the
 * tools, so no room is covered and the worker panel (whose bars explain most refusals) stays visible. The sentence comes from
 * the server's reason code through the shared describeCantAssign().
 */
import { Ionicons } from "@expo/vector-icons";
import { Pressable, View } from "react-native";
import { colors, radius, spacing } from "@/theme";
import { AppText } from "@/ui";

export interface Refused {
  id: number;
  /** "Can't assign: Priya is at 6 of 6 checkouts." */
  message: string;
  code: string;
}

export function CantAssignPopup({ refused, onDismiss }: { refused: Refused | null; onDismiss: () => void }) {
  if (!refused) return null;
  const split = refused.message.indexOf(": ");
  const title = split > 0 ? refused.message.slice(0, split) : "Can't assign";
  const reason = split > 0 ? refused.message.slice(split + 2) : refused.message;
  return (
      <View
        testID="map-cant-assign"
        accessibilityRole="alert"
        accessibilityLiveRegion="assertive"
        accessibilityLabel={refused.message}
        {...({ dataSet: { code: refused.code } } as object)}
        style={[{ flexDirection: "row", alignItems: "center", gap: spacing.md, backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1.5, borderColor: colors.danger, paddingVertical: 6, paddingHorizontal: spacing.md }]}
      >
        <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: colors.dangerBg, alignItems: "center", justifyContent: "center" }}>
          <Ionicons name="hand-left" size={17} color={colors.danger} />
        </View>
        <AppText variant="small" color={colors.ink} testID="map-cant-assign-message" style={{ flex: 1, fontSize: 14, lineHeight: 18 }}>
          <AppText variant="smallStrong" color={colors.danger} style={{ fontSize: 14, lineHeight: 18 }}>
            {title}:
          </AppText>{" "}
          {reason}
        </AppText>
        <Pressable accessibilityRole="button" accessibilityLabel="Dismiss" onPress={onDismiss} hitSlop={10} testID="map-cant-assign-dismiss">
          <Ionicons name="close" size={18} color={colors.muted} />
        </Pressable>
      </View>
  );
}
