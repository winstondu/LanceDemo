/**
 * TanStack Query setup and the query keys every feature shares. NOTHING is persisted: there is
 * no persister and no storage adapter (user decision: memory only).
 *
 * Keys are listed here so that live events and sign-out can invalidate the right data without
 * features knowing about each other. Add a key here when another feature needs to invalidate it;
 * keys private to one feature can live in that feature.
 */
import { computeTotals, type BoardResponseT, type PropertyLiveMessage } from "@lance/shared";
import { QueryClient, useQuery, type UseQueryResult } from "@tanstack/react-query";
import type { EndpointResponse } from "@lance/shared";
import { api, ApiClientError } from "./client";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      gcTime: 5 * 60_000,
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
      // Client errors are answers, not glitches: only network failures and 5xx are retried.
      retry: (failures, error) => failures < 2 && (!(error instanceof ApiClientError) || error.status === 0 || error.status >= 500),
    },
    mutations: { retry: false },
  },
});

export const queryKeys = {
  demoInfo: ["demo", "info"] as const,
  health: ["health"] as const,
  /** Bound properties of this phone. Includes the installation id so a new phone refetches. */
  myProperties: (installationId: string | null) => ["installation", installationId, "properties"] as const,
  propertyStaff: (propertyId: string) => ["property", propertyId, "staff"] as const,
  adminProperties: ["admin", "properties"] as const,
  adminStaff: (propertyId: string | null) => ["admin", "staff", propertyId] as const,
  adminNotifications: (propertyId: string | null) => ["admin", "notifications", propertyId] as const,
  adminCodes: (propertyId: string | null) => ["admin", "codes", propertyId] as const,
  floors: (propertyId: string) => ["property", propertyId, "floors"] as const,
  /** Plans never change while the demo data stands; cached until a reset. */
  floorPlan: (floorId: string) => ["floor", floorId, "plan"] as const,
  board: (propertyId: string) => ["property", propertyId, "board"] as const,
  activity: (propertyId: string) => ["property", propertyId, "activity"] as const,
  myJobs: ["me", "jobs"] as const,
  job: (jobId: string) => ["job", jobId] as const,
};

/** The supervisor's board. Kept current by live "board.delta" events (see applyLiveMessage). */
export function useBoard(propertyId: string, enabled = true): UseQueryResult<BoardResponseT> {
  return useQuery({
    queryKey: queryKeys.board(propertyId),
    queryFn: ({ signal }) => api("board", { params: { id: propertyId }, signal }),
    enabled,
  });
}

/** The signed-on person's jobs for today. Refetched on every live change to work data. */
export function useMyJobs(enabled = true): UseQueryResult<EndpointResponse<"myJobs">> {
  return useQuery({ queryKey: queryKeys.myJobs, queryFn: ({ signal }) => api("myJobs", { signal }), enabled });
}

/** Apply a "board.delta" to a cached board: replace the listed rooms and workers, recompute totals. */
export function applyBoardDelta(board: BoardResponseT, delta: Extract<PropertyLiveMessage, { type: "board.delta" }>): BoardResponseT {
  if (delta.revision <= board.revision) return board;
  const rooms = new Map(delta.rooms.map((room) => [room.id, room]));
  const workers = new Map(delta.workers.map((worker) => [worker.id, worker]));
  const nextRooms = board.rooms.map((room) => rooms.get(room.id) ?? room);
  const known = new Set(board.workers.map((w) => w.id));
  const nextWorkers = [...board.workers.map((worker) => workers.get(worker.id) ?? worker), ...delta.workers.filter((w) => !known.has(w.id))];
  return {
    ...board,
    revision: delta.revision,
    property: { ...board.property, revision: delta.revision },
    rooms: nextRooms,
    workers: nextWorkers,
    totals: computeTotals(nextRooms),
  };
}

/**
 * What every live message does to the cache, wherever the user is. Called by <LiveBridge/>.
 *  - board.delta       patch the board in place; refetch job lists and open job details it touches
 *  - board.invalidate  refetch everything about the hotel
 */
export function applyLiveMessage(propertyId: string, message: PropertyLiveMessage): void {
  if (message.type === "board.delta") {
    queryClient.setQueryData<BoardResponseT>(queryKeys.board(propertyId), (board) => (board ? applyBoardDelta(board, message) : board));
    void queryClient.invalidateQueries({ queryKey: queryKeys.myJobs });
    void queryClient.invalidateQueries({ queryKey: queryKeys.activity(propertyId) });
    for (const room of message.rooms) {
      for (const job of room.jobs) void queryClient.invalidateQueries({ queryKey: queryKeys.job(job.id) });
    }
    return;
  }
  if (message.type === "board.invalidate") refetchHotelData();
}

/** Refetch everything that depends on hotel data (after a reconnect, a revision gap, or an invalidate). */
export function refetchHotelData(): void {
  void queryClient.invalidateQueries({ queryKey: ["property"] });
  void queryClient.invalidateQueries({ queryKey: ["me"] });
  void queryClient.invalidateQueries({ queryKey: ["job"] });
  void queryClient.invalidateQueries({ queryKey: ["admin"] });
}
