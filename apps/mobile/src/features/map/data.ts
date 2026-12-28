/**
 * OWNER: app-map. Where the map gets its data.
 *
 * The screen only talks to `MapBackend`, which is the typed API client.
 */
import {
  computeTotals,
  computeWorkload,
  type AssignmentBodyT,
  type AssignmentResponseT,
  type BoardResponseT,
  type EndpointResponse,
  type Job,
} from "@lance/shared";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api } from "@/api/client";
import { queryClient, queryKeys } from "@/api/queries";

export interface MapBackend {
  board(propertyId: string, signal?: AbortSignal): Promise<BoardResponseT>;
  floorPlan(floorId: string, signal?: AbortSignal): Promise<EndpointResponse<"floorPlan">>;
  assign(propertyId: string, body: AssignmentBodyT): Promise<AssignmentResponseT>;
  undo(eventId: string, requestId: string): Promise<AssignmentResponseT>;
}

const apiBackend: MapBackend = {
  board: (propertyId, signal) => api("board", { params: { id: propertyId }, signal }),
  floorPlan: (floorId, signal) => api("floorPlan", { params: { id: floorId }, signal }),
  assign: (propertyId, body) => api("assign", { params: { id: propertyId }, body }),
  undo: (eventId, requestId) => api("undo", { params: { id: eventId }, body: { requestId } }),
};

export function mapBackend(): MapBackend {
  return apiBackend;
}

/** The board, under the shared query key so live deltas (see LiveBridge) keep it current. */
export function useMapBoard(propertyId: string): UseQueryResult<BoardResponseT> {
  return useQuery({
    queryKey: queryKeys.board(propertyId),
    queryFn: ({ signal }) => mapBackend().board(propertyId, signal),
    enabled: propertyId !== "",
  });
}

/** A floor's drawing. Plans do not change while the demo data stands, so they are fetched once. */
export function useFloorPlan(floorId: string | null): UseQueryResult<EndpointResponse<"floorPlan">> {
  return useQuery({
    queryKey: queryKeys.floorPlan(floorId ?? ""),
    queryFn: ({ signal }) => mapBackend().floorPlan(floorId!, signal),
    enabled: floorId !== null,
    staleTime: Infinity,
  });
}

/** Fetch the other floors' plans ahead of time so switching floors is instant. */
export function prefetchFloorPlans(floorIds: readonly string[]): void {
  for (const floorId of floorIds) {
    void queryClient.prefetchQuery({ queryKey: queryKeys.floorPlan(floorId), queryFn: () => mapBackend().floorPlan(floorId), staleTime: Infinity });
  }
}

/**
 * Show a confirmed assignment at once, without waiting for the live delta. Only the job and the
 * figures derived from it change; the board's revision is left alone, so the delta for the same
 * change (which carries the server's complete room and workers) still applies on top.
 */
export function applyConfirmedJob(propertyId: string, response: AssignmentResponseT): void {
  queryClient.setQueryData<BoardResponseT>(queryKeys.board(propertyId), (board) => {
    if (!board || board.revision >= response.revision) return board;
    const job: Job = response.job;
    const rooms = board.rooms.map((room) => (room.id === job.roomId ? { ...room, jobs: room.jobs.map((j) => (j.id === job.id ? { ...job, notes: j.notes } : j)) } : room));
    const jobs = rooms.flatMap((room) => room.jobs);
    const floorOfRoom = Object.fromEntries(rooms.map((room) => [room.id, room.floorId]));
    const touched = new Set([response.fromWorkerId, response.toWorkerId]);
    const workers = board.workers.map((worker) =>
      touched.has(worker.id) ? { ...worker, workload: computeWorkload({ workerId: worker.id, shift: worker.shift, demoNow: board.demoNow, jobs, floorOfRoom }) } : worker,
    );
    return { ...board, rooms, workers, totals: computeTotals(rooms) };
  });
}
