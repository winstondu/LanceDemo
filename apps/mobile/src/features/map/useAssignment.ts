/**
 * OWNER: app-map. What a tap does in the Assign tool.
 *
 *   1. The shared rules are run on the board the supervisor is looking at, for an instant
 *      "Can't assign". This is only a preview: the server decides.
 *   2. If the preview passes, the intent (assign / unassign), the job version seen and a fresh
 *      request id go to the server, and the room shows as pending until it answers.
 *   3. Success: the room updates and a message with Undo appears. Refusal: the room is left
 *      alone and "Can't assign" gives the server's reason.
 */
import {
  evaluateAssignment,
  isCantAssignCode,
  tapIntent,
  type AssignmentResponseT,
  type BoardResponseT,
  type BoardRoom,
  type BoardWorker,
} from "@lance/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { describeError, isApiError, newRequestId } from "@/api/client";
import { queryClient, queryKeys } from "@/api/queries";
import { showBanner } from "@/ui";
import type { Refused } from "./CantAssignPopup";
import { applyConfirmedJob, mapBackend } from "./data";

const UNDO_MS = 8000;
const REFUSAL_MS = 6000;
const EMPTY: ReadonlySet<string> = new Set();

interface LastChange {
  eventId: string;
  jobId: string;
  /** The job's version right after the change; Undo only works while it still has it. */
  version: number;
  message: string;
  shownAt: number;
}

export interface Assignment {
  /** Rooms with a change waiting for the server. */
  pending: ReadonlySet<string>;
  refused: Refused | null;
  dismissRefusal: () => void;
  tapRoom: (room: BoardRoom, worker: BoardWorker) => void;
}

export function useAssignment(propertyId: string, board: BoardResponseT): Assignment {
  const [pending, setPending] = useState<ReadonlySet<string>>(EMPTY);
  const pendingRef = useRef(new Set<string>());
  const [refused, setRefused] = useState<Refused | null>(null);
  const refusalTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refusalId = useRef(0);
  const lastChange = useRef<LastChange | null>(null);
  const boardRef = useRef(board);
  boardRef.current = board;

  const setRoomPending = useCallback((roomId: string, on: boolean) => {
    if (on) pendingRef.current.add(roomId);
    else pendingRef.current.delete(roomId);
    setPending(new Set(pendingRef.current));
  }, []);

  const dismissRefusal = useCallback(() => {
    if (refusalTimer.current) clearTimeout(refusalTimer.current);
    refusalTimer.current = null;
    setRefused(null);
  }, []);
  const refuse = useCallback((code: string, message: string) => {
    if (refusalTimer.current) clearTimeout(refusalTimer.current);
    setRefused({ id: ++refusalId.current, code, message });
    refusalTimer.current = setTimeout(() => setRefused(null), REFUSAL_MS);
  }, []);
  useEffect(
    () => () => {
      if (refusalTimer.current) clearTimeout(refusalTimer.current);
    },
    [],
  );

  /** A failed call: a reason from the rules goes to the popup, anything else to an error message. */
  const failed = useCallback(
    (error: unknown) => {
      if (isApiError(error) && isCantAssignCode(error.code)) {
        refuse(error.code, describeError(error));
        // The server knew something this phone did not: bring the board up to date.
        void queryClient.invalidateQueries({ queryKey: queryKeys.board(propertyId) });
      } else {
        showBanner({ title: describeError(error), tone: "error" });
      }
    },
    [propertyId, refuse],
  );

  const undo = useCallback(
    async (change: LastChange, roomId: string) => {
      if (pendingRef.current.has(roomId)) return;
      lastChange.current = null;
      setRoomPending(roomId, true);
      try {
        const response = await mapBackend().undo(change.eventId, newRequestId());
        applyConfirmedJob(propertyId, response);
        showBanner({ title: response.message, tone: "success" });
      } catch (error) {
        failed(error);
      } finally {
        setRoomPending(roomId, false);
      }
    },
    [propertyId, failed, setRoomPending],
  );

  const confirmed = useCallback(
    (response: AssignmentResponseT, roomId: string) => {
      applyConfirmedJob(propertyId, response);
      if (response.result === "noop") return;
      if (!response.eventId) {
        showBanner({ title: response.message });
        return;
      }
      const change: LastChange = { eventId: response.eventId, jobId: response.job.id, version: response.job.version, message: response.message, shownAt: Date.now() };
      lastChange.current = change;
      showBanner({ title: response.message, duration: UNDO_MS, action: { label: "Undo", onPress: () => void undo(change, roomId) } });
    },
    [propertyId, undo],
  );

  const tapRoom = useCallback(
    (room: BoardRoom, worker: BoardWorker) => {
      if (pendingRef.current.has(room.id)) return;
      const current = boardRef.current;
      const intent = tapIntent(room.jobs, worker);
      const preview = evaluateAssignment({
        action: intent.action,
        room,
        worker: { id: worker.id, name: worker.name, role: worker.role, shift: worker.shift, limits: worker.limits },
        jobs: current.rooms.flatMap((r) => r.jobs),
        floorOfRoom: Object.fromEntries(current.rooms.map((r) => [r.id, r.floorId])),
        staffNames: Object.fromEntries(current.workers.map((w) => [w.id, w.name])),
        demoNow: current.demoNow,
      });
      if (!preview.ok) {
        refuse(preview.code, preview.message);
        return;
      }
      dismissRefusal();
      setRoomPending(room.id, true);
      mapBackend()
        .assign(propertyId, { action: intent.action, roomId: room.id, workerId: worker.id, version: intent.version, requestId: newRequestId() })
        .then((response) => confirmed(response, room.id), failed)
        .finally(() => setRoomPending(room.id, false));
    },
    [propertyId, confirmed, failed, refuse, dismissRefusal, setRoomPending],
  );

  // Undo is unavailable once the work has started (or the job changed in any other way):
  // take the button off the message as soon as the board shows it.
  useEffect(() => {
    const change = lastChange.current;
    if (!change) return;
    const left = change.shownAt + UNDO_MS - Date.now();
    if (left <= 0) {
      lastChange.current = null;
      return;
    }
    for (const room of board.rooms) {
      const job = room.jobs.find((j) => j.id === change.jobId);
      if (!job) continue;
      if (job.state !== "not_started" || job.version > change.version) {
        lastChange.current = null;
        showBanner({ title: change.message, duration: left });
      }
      return;
    }
  }, [board]);

  return { pending, refused, dismissRefusal, tapRoom };
}
