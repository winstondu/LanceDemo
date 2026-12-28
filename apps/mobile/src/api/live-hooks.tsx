/**
 * <LiveBridge/> keeps one PropertyLiveClient for the signed-on staff session and feeds the query
 * cache. It is mounted once in the root layout; features only subscribe:
 *
 *   useLiveMessage("board.delta", (m) => { if (m.activity) showToast(m.activity.message) });
 *   const status = useLiveStatus();   // "open" | "reconnecting" | ...
 */
import type { PropertyLiveMessage, PropertyLiveMessageType } from "@lance/shared";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { clearSession, resetPhone, useInstallation, useSession } from "@/state/phone";
import { installationHeader } from "./client";
import { PropertyLiveClient, type LiveStatus } from "./live";
import { applyLiveMessage, queryClient, refetchHotelData } from "./queries";

type Listener = (message: PropertyLiveMessage) => void;
const listeners = new Set<Listener>();
let status: LiveStatus = "closed";
const statusListeners = new Set<() => void>();
let current: PropertyLiveClient | null = null;

function setStatus(next: LiveStatus): void {
  status = next;
  for (const listener of [...statusListeners]) listener();
}

/** The running client, for demo tools ("simulate a dropped connection"). Null when nobody is signed on. */
export function currentLiveClient(): PropertyLiveClient | null {
  return current;
}

export function LiveBridge(): null {
  const session = useSession();
  const installation = useInstallation();
  const staff = session?.kind === "staff" ? session : null;
  const propertyId = staff?.property.id ?? null;
  const token = staff?.token ?? null;
  const installationValue = installation ? installationHeader(installation) : null;

  useEffect(() => {
    if (!propertyId || !token || !installationValue) return;
    const client = new PropertyLiveClient({
      propertyId,
      token,
      installation: installationValue,
      onMessage: (message) => {
        if (message.type === "demo.reset") {
          if (message.scope === "work") {
            // still signed on: everything about the hotel is refetched in place
            void queryClient.invalidateQueries();
          } else {
            queryClient.clear();
            if (message.scope === "staff") clearSession();
            else resetPhone();
          }
        } else if (message.type === "session.ended") {
          queryClient.clear();
          clearSession();
        } else {
          applyLiveMessage(propertyId, message);
        }
        for (const listener of [...listeners]) listener(message);
      },
      onResync: (reason) => {
        if (reason !== "connected") refetchHotelData();
      },
      onSessionEnded: () => {
        queryClient.clear();
        clearSession();
      },
    });
    current = client;
    const offStatus = client.onStatus(setStatus);
    setStatus("connecting");
    client.start();
    return () => {
      offStatus();
      client.stop();
      if (current === client) current = null;
      setStatus("closed");
    };
  }, [propertyId, token, installationValue]);

  return null;
}

/** Run `handler` for every live message of one type while the component is mounted. */
export function useLiveMessage<T extends PropertyLiveMessageType>(type: T, handler: (message: Extract<PropertyLiveMessage, { type: T }>) => void): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const listener: Listener = (message) => {
      if (message.type === type) ref.current(message as Extract<PropertyLiveMessage, { type: T }>);
    };
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, [type]);
}

export function useLiveStatus(): LiveStatus {
  return useSyncExternalStore(
    (listener) => {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
    () => status,
    () => status,
  );
}
