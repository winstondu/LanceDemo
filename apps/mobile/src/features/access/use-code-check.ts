import type { EndpointResponse } from "@lance/shared";
import { api } from "@/api";
import { canonicalCode } from "./logic";

/**
 * Query options shared by "I have a code" (which checks it) and "Create your PIN" (which shows
 * whose it is). Without a hotel (a phone that is not bound yet) the server finds it from the code.
 */
export const codeCheckQuery = (propertyId: string | null, code: string) => ({
  queryKey: ["access", "code", propertyId, canonicalCode(code)] as const,
  queryFn: (): Promise<EndpointResponse<"codeCheck">> => api("codeCheck", { body: { propertyId: propertyId ?? undefined, code } }),
});
