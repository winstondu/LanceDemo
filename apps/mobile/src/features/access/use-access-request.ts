/**
 * One access request, from "ask for a code" to the decision. Creates the request when the screen
 * opens, keeps its socket, and cancels it when the screen closes (RequestLiveClient also cancels
 * on pagehide, i.e. when the tab is closed or reloaded). Everything is in memory only.
 */
import type { AccessRequestState, EndpointBody } from "@lance/shared";
import { useCallback, useEffect, useState } from "react";
import { api, ensureInstallation, installationHeader, queryClient, RequestLiveClient } from "@/api";
import { getPhone } from "@/state/phone";

export type RequestView =
  | { phase: "creating" }
  | { phase: "failed"; error: unknown }
  /** Pending, reviewing or decided. `reconnecting` while the connection is down (the server waits two minutes). */
  | { phase: "live"; state: AccessRequestState; reconnecting: boolean }
  /** Cancelled, or the server gave up on it: a new code is needed. */
  | { phase: "ended" };

export function useAccessRequest(body: EndpointBody<"createAccessRequest">): { view: RequestView; restart: () => void } {
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<RequestView>({ phase: "creating" });
  const { wantsPhone, wantsUser, name, role } = body;

  useEffect(() => {
    let left = false;
    let client: RequestLiveClient | null = null;
    let latest: AccessRequestState | null = null;

    const show = (reconnecting: boolean) => {
      if (left || !latest) return;
      if (latest.status === "cancelled") end();
      else setView({ phase: "live", state: latest, reconnecting });
    };
    const end = () => {
      if (left) return;
      setView({ phase: "ended" });
      // If the request vanished because of a demo reset, this call finds out that the phone is unknown and wipes it.
      void queryClient.invalidateQueries({ queryKey: ["installation"], refetchType: "all" });
    };

    setView({ phase: "creating" });
    void (async () => {
      try {
        await ensureInstallation();
        const created = await api("createAccessRequest", { body: { wantsPhone, wantsUser, name, role } });
        const installation = getPhone().installation;
        if (left || !installation) return;
        latest = created.state;
        client = new RequestLiveClient({
          requestId: created.state.requestId,
          connectSecret: created.connectSecret,
          installation: installationHeader(installation),
          onState: (state) => {
            latest = state;
            if (state.phoneDecision === "approved") void queryClient.invalidateQueries({ queryKey: ["installation"], refetchType: "all" });
            show(false);
          },
          onGone: end,
        });
        client.onStatus((status) => {
          if (status === "reconnecting") show(true);
          else if (status === "open") show(false);
          else if (status === "closed" && latest?.status !== "decided") end();
        });
        client.start();
        show(false);
      } catch (error) {
        if (!left) setView({ phase: "failed", error });
      }
    })();

    return () => {
      left = true;
      client?.cancel();
    };
  }, [attempt, wantsPhone, wantsUser, name, role]);

  return { view, restart: useCallback(() => setAttempt((n) => n + 1), []) };
}
