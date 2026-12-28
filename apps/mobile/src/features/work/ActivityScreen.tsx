/** OWNER: app-work. The hotel's activity, newest first, from the events feed. Live deltas refetch it. */
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { api } from "@/api/client";
import { queryKeys } from "@/api/queries";
import { routes } from "@/navigation/routes";
import { useStaffSession } from "@/state/phone";
import { spacing } from "@/theme";
import { EmptyState, ErrorState, Header, Loading, Screen } from "@/ui";
import { concernsPerson } from "./logic";
import { EventList, FocusedBannerSlot, Segmented } from "./parts";

export default function ActivityScreen() {
  const router = useRouter();
  const { staff, property } = useStaffSession();
  const [scope, setScope] = useState<"mine" | "hotel">(staff.role === "supervisor" ? "hotel" : "mine");
  const feed = useQuery({
    queryKey: queryKeys.activity(property.id),
    queryFn: ({ signal }) => api("activity", { params: { id: property.id }, signal }),
  });
  const events = (feed.data?.events ?? []).filter((event) => scope === "hotel" || concernsPerson(event, staff.id));
  return (
    <Screen
      testID="activity-screen"
      scroll={!!feed.data}
      header={
        <>
          <Header title="Activity" subtitle={property.name} onBack={() => (router.canGoBack() ? router.back() : router.replace(routes.work))} />
          <FocusedBannerSlot />
          <View style={{ paddingHorizontal: spacing.xl, paddingBottom: spacing.sm }}>
            <Segmented
              value={scope}
              onChange={setScope}
              options={[
                { key: "mine", label: "Yours" },
                { key: "hotel", label: "Whole hotel" },
              ]}
            />
          </View>
        </>
      }
    >
      {!feed.data ? (
        feed.error ? <ErrorState error={feed.error} onRetry={() => void feed.refetch()} /> : <Loading />
      ) : events.length === 0 ? (
        <EmptyState title="No activity yet" body="Assignments, starts, completions and notes appear here." />
      ) : (
        <EventList events={events} onOpenJob={(jobId) => router.push(routes.job(jobId))} />
      )}
    </Screen>
  );
}
