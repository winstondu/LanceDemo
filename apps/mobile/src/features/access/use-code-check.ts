import type { EndpointResponse } from "@lance/shared";
import { api } from "@/api";
import { canonicalCode } from "./logic";

/** Query options shared by "I have a code" (which checks it) and "Create your PIN" (which shows whose it is). */
export const codeCheckQuery = (propertyId: string, code: string) => ({
  queryKey: ["access", "code", propertyId, canonicalCode(code)] as const,
  queryFn: (): Promise<EndpointResponse<"codeCheck">> => api("codeCheck", { body: { propertyId, code } }),
});
