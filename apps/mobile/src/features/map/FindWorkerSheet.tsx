/**
 * OWNER: app-map. "Find a worker": search, and each person's current workload. Opens when the
 * supervisor taps Assign, and again from the worker panel. Assign cannot be used without a worker.
 */
import { Ionicons } from "@expo/vector-icons";
import { ASSIGNABLE_ROLES, formatElapsed, STAFF_ROLE_LABELS, workloadBars, type BoardResponseT, type BoardWorker } from "@lance/shared";
import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { colors, spacing } from "@/theme";
import { AppText, Avatar, EmptyState, ProgressBar, Sheet, TextField } from "@/ui";
import { useNow } from "./useNow";
import { barValue, workerActivity } from "./WorkerPanel";

export function FindWorkerSheet({ visible, board, selectedId, onPick, onClose }: { visible: boolean; board: BoardResponseT; selectedId: string | null; onPick: (worker: BoardWorker) => void; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const now = useNow(visible);
  const workers = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return board.workers
      .filter((w) => ASSIGNABLE_ROLES.includes(w.role))
      .filter((w) => needle === "" || w.name.toLowerCase().includes(needle) || STAFF_ROLE_LABELS[w.role].toLowerCase().includes(needle))
      .sort((a, b) => Number(b.shiftState === "on") - Number(a.shiftState === "on") || a.role.localeCompare(b.role) || a.name.localeCompare(b.name));
  }, [board.workers, query]);

  return (
    <Sheet visible={visible} onClose={onClose} title="Find a worker" testID="map-find-worker" maxHeight={0.82}>
      <TextField
        testID="map-worker-search"
        placeholder="Search by name or role"
        value={query}
        onChangeText={setQuery}
        autoCorrect={false}
        autoCapitalize="none"
        accessibilityLabel="Search workers"
        style={{ minHeight: 46 }}
      />
      <View style={{ paddingTop: spacing.sm }}>
        {workers.length === 0 ? <EmptyState title="Nobody matches" body="Try another name." /> : null}
        {workers.map((worker) => {
          const activity = workerActivity(worker, board);
          const offShift = worker.shiftState !== "on";
          const bars = workloadBars(worker.role, worker.workload, worker.limits);
          const selected = worker.id === selectedId;
          const fullOnes = bars.filter((bar) => bar.full && !(bar.key === "time" && offShift)).map((bar) => bar.label.toLowerCase());
          return (
            <Pressable
              key={worker.id}
              testID={`map-worker-option-${worker.id}`}
              accessibilityRole="button"
              aria-selected={selected}
              accessibilityLabel={`${worker.name}, ${STAFF_ROLE_LABELS[worker.role]}, ${activity.text}`}
              onPress={() => onPick(worker)}
              style={({ pressed }) => ({ flexDirection: "row", gap: spacing.md, paddingVertical: spacing.md, borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: pressed ? colors.canvas : "transparent" })}
            >
              <Avatar initials={worker.initials} color={worker.avatarColor} size={42} />
              <View style={{ flex: 1, gap: 4 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
                  <AppText variant="bodyStrong" numberOfLines={1} style={{ flexShrink: 1 }}>
                    {worker.name}
                  </AppText>
                  {selected ? <Ionicons name="checkmark-circle" size={18} color={colors.ink} /> : null}
                  <View style={{ flex: 1 }} />
                  <AppText variant="caption">{STAFF_ROLE_LABELS[worker.role]}</AppText>
                </View>
                <AppText variant="small" numberOfLines={1} color={activity.working ? colors.success : offShift ? colors.danger : colors.muted}>
                  {activity.text}
                  {activity.startedAt !== null ? ` · ${formatElapsed(activity.startedAt, now)}` : ""}
                </AppText>
                <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: spacing.md, rowGap: 5 }}>
                  {bars.map((bar) => {
                    const full = bar.full && !(bar.key === "time" && offShift);
                    return (
                      <View key={bar.key} style={{ width: bar.key === "time" ? "100%" : "29.5%", gap: 3 }}>
                        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                          <AppText variant="caption" style={{ fontSize: 11 }}>
                            {bar.label}
                          </AppText>
                          <AppText variant="caption" color={full ? colors.danger : colors.ink} style={{ fontSize: 11, fontWeight: "700" }}>
                            {barValue(bar, offShift)}
                          </AppText>
                        </View>
                        <View style={{ flexDirection: "row" }}>
                          <ProgressBar value={bar.value} max={bar.max} height={5} color={full ? colors.danger : colors.ink} />
                        </View>
                      </View>
                    );
                  })}
                </View>
                {fullOnes.length > 0 ? (
                  <AppText variant="caption" color={colors.danger} style={{ fontWeight: "700" }} testID={`map-worker-full-${worker.id}`}>
                    FULL · {fullOnes.join(", ")}
                  </AppText>
                ) : null}
              </View>
            </Pressable>
          );
        })}
      </View>
      <View style={{ height: spacing.md }} />
    </Sheet>
  );
}
