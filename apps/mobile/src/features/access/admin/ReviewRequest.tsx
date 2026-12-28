/** OWNER: app-access. The one approval screen: which hotel, which phone, which person, and the decision. */
import { Ionicons } from "@expo/vector-icons";
import { STAFF_ROLE_LABELS } from "@lance/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { View } from "react-native";
import { api, describeError, isApiError, queryClient } from "@/api";
import { routes } from "@/navigation/routes";
import { colors, radius, spacing } from "@/theme";
import { AppText, Button, Card, Header, InlineError, Loading, Screen, showBanner } from "@/ui";
import { decisionSummary, reviewChoices, type ReviewChoice } from "../logic";
import { reviewQuery } from "./review-query";
import { setOpenReview, useAdmin } from "./use-admin";

export default function ReviewRequest() {
  const router = useRouter();
  const session = useAdmin();
  const { code } = useLocalSearchParams<{ code: string }>();
  const propertyId = session?.selectedPropertyId ?? null;
  const query = useQuery({
    ...reviewQuery(code, propertyId),
    enabled: propertyId !== null,
    staleTime: 10_000,
    // Opening a request changes it, so it is never repeated in the background.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const review = query.data;
  const toPanel = () => router.dismissTo(routes.admin);

  const decide = useMutation({
    mutationFn: (choice: ReviewChoice) => api("decideAccessRequest", { params: { id: review!.requestId }, body: choice.decision }),
    onSuccess: (result) => {
      setOpenReview(null);
      void queryClient.invalidateQueries({ queryKey: ["admin"] });
      const approved = result.phoneDecision === "approved" || result.userDecision === "approved";
      showBanner({ ...decisionSummary({ ...result, hotel: result.property.name, person: review!.name }), tone: approved ? "success" : "neutral" });
      toPanel();
    },
    onError: (error) => {
      if (isApiError(error, "REQUEST_CLOSED")) setOpenReview(null);
    },
  });

  const header = <Header title="Review request" onBack={toPanel} />;
  if (query.isPending) {
    return (
      <Screen header={header}>
        <Loading />
      </Screen>
    );
  }
  const closed = isApiError(decide.error, "REQUEST_CLOSED");
  if (!review || closed) {
    return (
      <Screen
        testID="review-closed"
        header={header}
        footer={
          <Button
            label="Approve another request"
            testID="review-scan-again"
            onPress={() => {
              setOpenReview(null);
              router.replace(routes.adminApprove);
            }}
          />
        }
      >
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.md }}>
          <Ionicons name="close-circle" size={56} color={colors.danger} />
          <AppText variant="heading" center>
            {closed ? "This request is no longer open" : "Couldn't open this request"}
          </AppText>
          <AppText variant="body" center color={colors.inkSoft}>
            {closed ? "The app was closed on the other phone. Ask them to start again and use the new code." : describeError(query.error)}
          </AppText>
        </View>
      </Screen>
    );
  }

  return (
    <Screen
      testID="review-request"
      scroll
      header={header}
      footer={
        <>
          <InlineError message={decide.isError ? describeError(decide.error) : null} />
          {reviewChoices(review).map((choice) => (
            <Button
              key={choice.id}
              label={choice.label}
              testID={`review-${choice.id}`}
              variant={choice.id === "approve" ? "primary" : choice.id === "reject" ? "ghost" : "secondary"}
              size={choice.id === "approve" ? "large" : "medium"}
              disabled={decide.isPending}
              loading={decide.isPending && decide.variables?.id === choice.id}
              onPress={() => decide.mutate(choice)}
            />
          ))}
        </>
      }
    >
      <View style={{ gap: spacing.md }}>
        <View style={{ backgroundColor: colors.ink, borderRadius: radius.lg, padding: spacing.xl, gap: spacing.xs }}>
          <AppText variant="label" color="#BDBDBD">
            Hotel
          </AppText>
          <AppText testID="review-hotel" color="#FFFFFF" style={{ fontSize: 28, lineHeight: 34, fontWeight: "700" }}>
            {review.property.name}
          </AppText>
          <AppText variant="small" color="#BDBDBD">
            Check that this is the right hotel. Approving gives access to it.
          </AppText>
        </View>
        {review.wantsPhone ? (
          <Part icon="phone-portrait-outline" label="Phone" title="Bind this phone" testID="review-phone" body={[review.phoneLabel, review.phoneAlreadyBound ? "already set up for this hotel" : null].filter(Boolean).join(" · ")} />
        ) : null}
        {review.wantsUser ? <Part icon="person-outline" label="Person" title={review.name ?? ""} testID="review-person" body={`New account · ${review.role ? STAFF_ROLE_LABELS[review.role] : ""}`} /> : null}
        {!review.requesterConnected ? (
          <View testID="review-offline" style={{ backgroundColor: colors.warningBg, borderRadius: radius.lg, padding: spacing.lg }}>
            <AppText variant="small" color={colors.warning}>
              The other phone isn't connected right now. Ask them to keep the app open.
            </AppText>
          </View>
        ) : null}
      </View>
    </Screen>
  );
}

function Part({ icon, label, title, body, testID }: { icon: keyof typeof Ionicons.glyphMap; label: string; title: string; body: string; testID: string }) {
  return (
    <Card testID={testID}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.md }}>
        <Ionicons name={icon} size={24} color={colors.ink} />
        <View style={{ flex: 1, gap: 2 }}>
          <AppText variant="label">{label}</AppText>
          <AppText variant="heading">{title}</AppText>
          {body ? <AppText variant="small">{body}</AppText> : null}
        </View>
      </View>
    </Card>
  );
}
