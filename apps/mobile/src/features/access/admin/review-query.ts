import type { AccessRequestReview } from "@lance/shared";
import { api } from "@/api";
import { canonicalCode } from "../logic";
import { setOpenReview } from "./use-admin";

/**
 * Opening a request by its code. The server marks it as being reviewed for the SELECTED hotel, so
 * the hotel is part of the key: after switching hotels it is opened again for the new one.
 */
export const reviewQuery = (code: string, propertyId: string | null) => ({
  queryKey: ["access", "review", canonicalCode(code), propertyId] as const,
  queryFn: async (): Promise<AccessRequestReview> => {
    const { review } = await api("resolveAccessRequest", { body: { code } });
    setOpenReview({ code, label: review.name ?? "New phone" });
    return review;
  },
});
