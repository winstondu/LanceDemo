import { useQuery } from "@tanstack/react-query";
import { api, queryKeys } from "@/api";

/** The hotel and its people for the sign-on screens. */
export function usePropertyStaff(propertyId: string) {
  return useQuery({
    queryKey: queryKeys.propertyStaff(propertyId),
    queryFn: ({ signal }) => api("propertyStaff", { params: { id: propertyId }, signal }),
    // Locks, new PINs and new people come from other phones, and nobody is signed on here to hear about them live.
    staleTime: 0,
  });
}
