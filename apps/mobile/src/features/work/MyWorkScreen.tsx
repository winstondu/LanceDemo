/**
 * OWNER: app-work. My work: the signed-on person's jobs for today (frames/04, 07 and 14).
 * Live: a supervisor's assignment refetches the list (LiveBridge), so rooms come and go by themselves.
 */
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useState } from "react";
import { ScrollView, TextInput, View } from "react-native";
import { useLiveStatus } from "@/api/live-hooks";
import { useMyJobs } from "@/api/queries";
import { routes } from "@/navigation/routes";
import { useStaffSession } from "@/state/phone";
import { colors, radius, spacing, type } from "@/theme";
import { AppText, Avatar, Chip, EmptyState, ErrorState, Header, IconButton, Loading, Screen } from "@/ui";
import { filtersFor, matchesSearch, sectionsFor } from "./logic";
import { FocusedBannerSlot, Section, WorkCard } from "./parts";

const EMPTY_BODY = {
  housekeeper: "Rooms appear here as soon as a supervisor assigns them to you.",
  maintenance: "Work orders appear here as soon as a supervisor assigns them to you.",
  supervisor: "Your strips and work orders appear here. Assign rooms from the map.",
} as const;

export default function MyWorkScreen() {
  const router = useRouter();
  const { staff, property } = useStaffSession();
  const jobs = useMyJobs();
  const live = useLiveStatus();
  const [filterKey, setFilterKey] = useState("all");
  const [search, setSearch] = useState("");

  const all = jobs.data?.jobs ?? [];
  const filters = filtersFor(staff.role);
  const filter = filters.find((f) => f.key === filterKey) ?? filters[0]!;
  const sections = sectionsFor(staff.role, all.filter((item) => filter.match(item) && matchesSearch(item, search)));

  const header = (
    <>
      <Header
        title="My work"
        subtitle={`${staff.name} · ${property.name}`}
        left={<Avatar initials={staff.initials} color={staff.avatarColor} />}
        right={
          <>
            <IconButton testID="work-open-activity" icon="notifications-outline" label="Activity" onPress={() => router.push(routes.activity)} />
            {staff.role === "supervisor" ? <IconButton testID="work-open-map" icon="map-outline" label="Map" filled onPress={() => router.push(routes.map)} /> : null}
          </>
        }
      />
      <FocusedBannerSlot />
      {live === "reconnecting" ? (
        <AppText testID="work-reconnecting" variant="small" center style={{ paddingVertical: spacing.xs, backgroundColor: colors.warningBg }} color={colors.warning}>
          Reconnecting. Your list may be out of date.
        </AppText>
      ) : null}
    </>
  );

  if (!jobs.data) {
    return (
      <Screen header={header} testID="work-screen">
        {jobs.error ? <ErrorState error={jobs.error} onRetry={() => void jobs.refetch()} /> : <Loading />}
      </Screen>
    );
  }

  return (
    <Screen header={header} padded={false} testID="work-screen">
      <View style={{ gap: spacing.md, paddingBottom: spacing.md }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: spacing.sm, paddingHorizontal: spacing.xl }}>
          {filters.map((f) => (
            <Chip key={f.key} testID={`work-filter-${f.key}`} label={f.label} count={all.filter((item) => item.job.state !== "completed" && f.match(item)).length} selected={f.key === filter.key} onPress={() => setFilterKey(f.key)} />
          ))}
        </ScrollView>
        <View style={{ marginHorizontal: spacing.xl, flexDirection: "row", alignItems: "center", gap: spacing.sm, backgroundColor: colors.chip, borderRadius: radius.md, paddingHorizontal: spacing.md }}>
          <Ionicons name="search" size={18} color={colors.muted} />
          <TextInput
            testID="work-search"
            accessibilityLabel="Search room or issue"
            placeholder="Search room or issue"
            placeholderTextColor={colors.muted}
            value={search}
            onChangeText={setSearch}
            autoCorrect={false}
            style={[type.body, { flex: 1, minWidth: 0, minHeight: 44 }, { outlineStyle: "none" } as object]}
          />
          {search ? <IconButton testID="work-search-clear" icon="close" label="Clear search" size={28} onPress={() => setSearch("")} /> : null}
        </View>
      </View>
      <ScrollView testID="work-list" style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: spacing.xl, paddingBottom: spacing.xxl, gap: spacing.xl }}>
        {all.length === 0 ? (
          <EmptyState title="Nothing assigned yet" body={EMPTY_BODY[staff.role]} />
        ) : sections.length === 0 ? (
          <EmptyState title="No matches" body="Try another room number, or choose All." />
        ) : (
          <>
            {sections[0]!.done && !search && filter.key === "all" ? <EmptyState title="All done" body="Nothing left on your board." /> : null}
            {sections.map((section) => (
              <Section key={section.key} title={section.title} count={section.items.length} testID={`work-section-${section.key}`}>
                {section.items.map((item) => (
                  <WorkCard key={item.job.id} item={item} onPress={() => router.push(routes.job(item.job.id))} />
                ))}
              </Section>
            ))}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}
