// src/api/hooks/useRsvpsApi.ts
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import client from "../client";
import { RsvpsEndpoints } from "../endpoints";
import type { AnswerItem } from "./useAnswersApi";
import { trackAction } from "../../utils/analytics";
import { envelopeError, isSuccessEnvelope } from "../../utils/apiEnvelope";

/** Host RSVP writes: only a success envelope counts as saved (an HTTP 200 refusal is an error). */
function assertHostRsvpWrite(body: unknown): unknown {
  // Success needs an explicit isSuccess:true, and a boolean result of false
  // (UpdateRsvp answers ApiResponse<bool>) is a refusal even inside it.
  if (isSuccessEnvelope(body) && (body as { data?: unknown }).data !== false) return body;
  const msg = body && typeof body === "object" && typeof (body as { message?: unknown }).message === "string"
    ? (body as { message: string }).message
    : "";
  throw new Error(msg.trim() || "The reply was not saved. Please try again.");
}

/** An HTTP refusal (e.g. 422 for a guest count) carries its message in the body: show that, not axios's text. */
function hostRsvpHttpError(err: unknown): never {
  const msg = (err as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
  if (typeof msg === "string" && msg.trim()) throw new Error(msg.trim());
  throw err;
}

export interface Rsvp {
  // normalize API shape to what components expect
  id: string; // primary id used across UI
  rsvpId?: string; // original api field (optional)
  rsvpGuid?: string; // original api field (optional)
  eventId?: string;
  guestName: string; // human-friendly name used in UI
  noOfPax?: number;
  name?: string; // original api field (optional)
  createdBy?: string;
  updatedBy?: string;
  remarks?: string;
  phoneNo?: string;
  tableId?: string; // used by table assignment features
  answers?: AnswerItem[];
}

// Input shape when creating a new RSVP
export type CreateRsvpInput = Omit<Rsvp, "id"> & { guestName?: string };


// export function useRsvpsApi() {
//   return useQuery({
//     queryKey: ["rsvps"],
//     queryFn: async () => (await client.get(RsvpsEndpoints.all)).data,
//     staleTime: 5 * 60_000,
//   });
// }

export function useRsvpsApi(eventId: string) {
  return useQuery<Rsvp[]>({
    queryKey: ["rsvps", eventId],
    queryFn: async () => {
      const res = await client.get(RsvpsEndpoints.forEvent(eventId));

      // Safely normalize the data shape
      const data = res.data?.data ?? res.data;

      // Ensure it's always an array
      const arr = Array.isArray(data)
        ? data
        : Array.isArray((data as any)?.data)
        ? (data as any).data
        : [];

      return arr.map((r: any) => ({
        // The RsvpGuid is the identity everywhere: writes take it, and
        // Guest.rsvpId holds it. RsvpDetailDto also carries an int RsvpId, but
        // nothing consumes it, and letting it win here silently broke every
        // rsvp↔guest join. Both fields resolve to the Guid on purpose.
        id: r.rsvpGuid ?? r.id ?? r.rsvpId ?? r._id,
        rsvpId: r.rsvpGuid ?? r.rsvpId ?? r.id,
        rsvpGuid: r.rsvpGuid ?? undefined,
        // Same rule as the id above: RsvpDetailDto carries an int EventId next to
        // the Guid, and every RSVP write (Create/Update/Delete) identifies the
        // event by Guid. Capture the Guid so the int can never reach a payload.
        eventId: r.eventGuid,
        guestName: r.guestName ?? r.name ?? "",
        noOfPax: r.noOfPax !== undefined && r.noOfPax !== null ? r.noOfPax : 1,
        name: r.name,
        createdBy: r.createdBy ?? "",
        remarks: r.remarks ?? "",
        phoneNo: r.phoneNo ?? "",
        tableId: r.tableId ?? r.table_id ?? undefined,
        answers: Array.isArray(r.answers)
          ? r.answers.map((a: any) => ({
              answerId: String(a.answerId ?? ""),
              questionId: String(a.questionId ?? ""),
              text: a.text ?? "",
            }))
          : [],
      } as Rsvp));
    },
    enabled: Boolean(eventId),
    staleTime: 60_000,
  });
}

export function useRsvpApi(eventId: string, id: string, opts: { alwaysFresh?: boolean } = {}) {
  return useQuery({
    queryKey: ["rsvp", eventId, id],
    // The edit page asks for a refetch on every entry so it never opens from a
    // cached copy that a later save has already made stale.
    ...(opts.alwaysFresh ? { refetchOnMount: "always" as const } : {}),
    enabled: Boolean(eventId && id),
    retry: false,
    queryFn: async (): Promise<Rsvp> => {
      const res = await client.get(RsvpsEndpoints.byId(eventId, id));
      const body = res.data;
      // An HTTP 200 refusal or a missing record must be a load error, never an
      // empty record that would open as a blank editable form.
      if (!isSuccessEnvelope(body)) {
        const msg = envelopeError(body);
        throw new Error(msg ?? "The reply could not be loaded.");
      }
      const r = (body as { data?: unknown }).data as {
        rsvpGuid?: string; eventGuid?: string; guestName?: string; name?: string; noOfPax?: number;
        remarks?: string; phoneNo?: string; answers?: unknown;
      } | null;
      if (!r || typeof r !== "object" || Array.isArray(r)) throw new Error("The reply could not be loaded.");
      return {
        id: r.rsvpGuid ?? id,
        rsvpId: r.rsvpGuid ?? id,
        rsvpGuid: r.rsvpGuid ?? id,
        eventId: r.eventGuid,
        guestName: r.guestName ?? r.name ?? "",
        noOfPax: r.noOfPax ?? 1,
        name: r.name,
        remarks: r.remarks ?? "",
        phoneNo: r.phoneNo ?? "",
        answers: Array.isArray(r.answers)
          ? r.answers.map((a: { answerId?: unknown; questionId?: unknown; text?: string }) => ({
              answerId: String(a.answerId ?? ""),
              questionId: String(a.questionId ?? ""),
              text: a.text ?? "",
            }))
          : [],
      } as Rsvp;
    },
  });
}

// export function useCreateRsvp() {
//   const qc = useQueryClient();
//   return useMutation({
//     mutationFn: async (data: { guestName: string; status: string }) =>
//       (await client.post(RsvpsEndpoints.create, data)).data,
//     onSuccess: () => qc.invalidateQueries({ queryKey: ["rsvps"] }),
//   });
// }

export function useCreateRsvp(eventId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: any) =>
      client.post(RsvpsEndpoints.create(), data).then((r) => assertHostRsvpWrite(r.data), hostRsvpHttpError),
    onSuccess: () => {
      trackAction("rsvps", "created");
      qc.invalidateQueries({ queryKey: ["rsvp", eventId] });
      qc.invalidateQueries({ queryKey: ["rsvps", eventId] });
      qc.invalidateQueries({ queryKey: ["guests", eventId] });
    },
  });
}

// export function useUpdateRsvp(id: string) {
//   const qc = useQueryClient();
//   return useMutation({
//     mutationFn: async (data: { guestName: string; status: string }) =>
//       (await client.put(RsvpsEndpoints.update(id), data)).data,
//     onSuccess: () => qc.invalidateQueries({ queryKey: ["rsvps"] }),
//   });
// }
export interface UpdateRsvpInput {
  id: string;
  data: CreateRsvpInput;
}

// UPDATE now expects the full Rsvp (id + all fields)

export function useUpdateRsvp(eventId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: any) => {
      // now we read `cfg.id!` inside the mutation
      const res = await client.post(RsvpsEndpoints.update(), payload).catch(hostRsvpHttpError);
      return assertHostRsvpWrite(res.data);
    },
    onSuccess: (_res, payload) => {
      trackAction("rsvps", "updated");
      // Sync this event's single-detail cache with what was just saved, then mark
      // it stale, so re-entering the edit page can never show the old values.
      const guid = payload?.rsvpGuid as string | undefined;
      // The detail is cached under the route's guid, which may differ in case from the server's.
      const keys = guid
        ? qc.getQueryCache().findAll({ queryKey: ["rsvp", eventId] })
            .map((q) => q.queryKey)
            .filter((k) => String(k[2] ?? "").toLowerCase() === guid.toLowerCase())
        : [];
      if (guid && keys.length === 0) keys.push(["rsvp", eventId, guid]);
      for (const key of keys) {
        qc.setQueryData<Rsvp>(key, (old) => {
          if (!old) return old;
          const oldAnswers = old.answers ?? [];
          return {
            ...old,
            guestName: payload.guestName ?? old.guestName,
            noOfPax: payload.noOfPax ?? old.noOfPax,
            remarks: payload.remarks ?? old.remarks,
            phoneNo: payload.phoneNo ?? old.phoneNo,
            answers: Array.isArray(payload.answers)
              ? payload.answers.map((a: { questionId: string; text: string }) => ({
                  answerId: oldAnswers.find((o) => String(o.questionId) === String(a.questionId))?.answerId ?? "",
                  questionId: String(a.questionId),
                  text: a.text ?? "",
                }))
              : old.answers,
          };
        });
        qc.invalidateQueries({ queryKey: key, exact: true });
      }
      qc.invalidateQueries({ queryKey: ["rsvps", eventId] });
      qc.invalidateQueries({ queryKey: ["guests", eventId] });
    },
  });
}

// export function useUpdateRsvp() {
//   const qc = useQueryClient();
//   return useMutation<Rsvp, Error, UpdateRsvpInput>({
//     mutationFn: ({ id, ...data }) =>
//       client.put<Rsvp>(RsvpsEndpoints.update(id), data).then((r) => r.data),
//     onSuccess: () => qc.invalidateQueries({ queryKey: ["rsvps"] }),
//   });
// }

export function useDeleteRsvp(eventId: string) {
  const qc = useQueryClient();
  return useMutation({
    // Expect payload with rsvpGuid and eventId for the delete POST API
    mutationFn: (payload: { rsvpGuid: string; eventId: string }) =>
      client.post(RsvpsEndpoints.delete(), payload).then((r) => r.data),
    onSuccess: () => {
      trackAction("rsvps", "deleted");
      qc.invalidateQueries({ queryKey: ["rsvps", eventId] });
      qc.invalidateQueries({ queryKey: ["guests", eventId] });
    },
  });
}
