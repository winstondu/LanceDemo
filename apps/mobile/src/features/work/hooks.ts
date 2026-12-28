import type { AvatarColor, JobActionResponseT, JobDetailResponseT, MyJobsResponseT } from "@lance/shared";
import { useMutation, useQuery, type MutateOptions, type UseMutationResult, type UseQueryResult } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, describeError, isApiError } from "@/api/client";
import { queryClient, queryKeys } from "@/api/queries";
import { useStaffSession } from "@/state/phone";

/** The current real time, ticking once a second while `running`. Timers always derive from startedAt. */
export function useNow(running: boolean, interval = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), interval);
    return () => clearInterval(timer);
  }, [running, interval]);
  return now;
}

/** One job with its room and activity. Shows what My work already knows while the rest loads. */
export function useJob(jobId: string): UseQueryResult<JobDetailResponseT> {
  const { staff } = useStaffSession();
  const mine = queryClient.getQueryData<MyJobsResponseT>(queryKeys.myJobs)?.jobs.find(({ job }) => job.id === jobId);
  const known: JobDetailResponseT | undefined = mine && { job: mine.job, room: mine.room, assignee: mine.job.assigneeId === staff.id ? staff : null, activity: [] };
  return useQuery({
    queryKey: queryKeys.job(jobId),
    queryFn: ({ signal }) => api("job", { params: { id: jobId }, signal }),
    enabled: jobId.length > 0,
    placeholderData: known,
  });
}

/** Avatar colours of everyone at the hotel, for feeds that only carry a staff id. */
export function usePersonLookup(): (staffId: string) => { initials: string; avatarColor: AvatarColor } | null {
  const { property } = useStaffSession();
  const { data } = useQuery({
    queryKey: queryKeys.propertyStaff(property.id),
    queryFn: ({ signal }) => api("propertyStaff", { params: { id: property.id }, signal }),
  });
  return useCallback((staffId: string) => data?.staff.find((person) => person.id === staffId) ?? null, [data]);
}

export type JobAction = "start" | "complete" | "stop";

/**
 * A mutation whose `mutate` does nothing while an earlier call is still on its way. A button's
 * `disabled` only changes on the next render, so the second tap of a double tap would otherwise
 * send the request again and be refused ("This changed on another phone").
 */
function useOneAtATime<Data, Variables>(mutation: UseMutationResult<Data, Error, Variables>): UseMutationResult<Data, Error, Variables> {
  const busy = useRef(false);
  const { mutate } = mutation;
  const guarded = useCallback(
    (variables: Variables, options?: MutateOptions<Data, Error, Variables>) => {
      if (busy.current) return;
      busy.current = true;
      mutate(variables, {
        ...options,
        onSettled: (...args) => {
          busy.current = false;
          options?.onSettled?.(...args);
        },
      });
    },
    [mutate],
  );
  return { ...mutation, mutate: guarded } as UseMutationResult<Data, Error, Variables>;
}

function refreshJob(jobId: string, propertyId: string): void {
  void queryClient.invalidateQueries({ queryKey: queryKeys.job(jobId) });
  void queryClient.invalidateQueries({ queryKey: queryKeys.myJobs });
  void queryClient.invalidateQueries({ queryKey: queryKeys.activity(propertyId) });
}

/** Start, complete or stop a job, put the answer into the cached lists at once, then refetch them. */
export function useJobAction(jobId: string) {
  const { property } = useStaffSession();
  const mutation = useMutation({
    mutationFn: (action: JobAction): Promise<JobActionResponseT> => {
      const args = { params: { id: jobId } };
      return action === "start" ? api("startJob", args) : action === "complete" ? api("completeJob", args) : api("stopJob", args);
    },
    onSuccess: async ({ job, room }) => {
      // An older answer still on its way must not overwrite this one.
      await Promise.all([queryClient.cancelQueries({ queryKey: queryKeys.job(jobId) }), queryClient.cancelQueries({ queryKey: queryKeys.myJobs })]);
      queryClient.setQueryData<JobDetailResponseT>(queryKeys.job(jobId), (old) => (old ? { ...old, job, room } : old));
      queryClient.setQueryData<MyJobsResponseT>(queryKeys.myJobs, (old) => (old ? { ...old, jobs: old.jobs.map((item) => (item.job.id === job.id ? { job, room } : item)) } : old));
      refreshJob(jobId, property.id);
    },
    // A refusal means this screen was out of date: show the reason and load the truth.
    onError: () => refreshJob(jobId, property.id),
  });
  return useOneAtATime(mutation);
}

export function useAddNote(jobId: string) {
  const { property } = useStaffSession();
  const mutation = useMutation({
    mutationFn: (body: string) => api("addNote", { params: { id: jobId }, body: { body } }),
    onSuccess: async ({ job }) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.job(jobId) });
      queryClient.setQueryData<JobDetailResponseT>(queryKeys.job(jobId), (old) => (old ? { ...old, job } : old));
      refreshJob(jobId, property.id);
    },
  });
  return useOneAtATime(mutation);
}

export function describeWorkError(error: unknown): string {
  if (isApiError(error, "ALREADY_WORKING")) return `You're still working in ${String(error.values.roomNumber ?? "another room")}. Complete or stop that first.`;
  if (isApiError(error, "NOT_YOUR_JOB")) return "This isn't assigned to you any more.";
  if (isApiError(error, "JOB_WRONG_STATE")) return "This changed on another phone. It's up to date now.";
  return describeError(error);
}
