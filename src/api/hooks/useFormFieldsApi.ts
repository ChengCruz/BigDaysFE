// src/api/hooks/useFormFieldsApi.ts
import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import client from "../client";
import { FormFieldsEndpoints } from "../endpoints";
import { TYPE_KEY_MAP } from "../../utils/eventUtils";
import { trackAction } from "../../utils/analytics";
import { envelopeError } from "../../utils/apiEnvelope";

/** UI model for the modal / page */
export interface FormFieldConfig {
  // identifiers (API may use questionId or id)
  questionId?: string;
  id?: string;
  eventGuid?: string;

  // API DTO fields
  text?: string; // question text
  isRequired?: boolean;
  isActive?: boolean;
  // numeric enum type used by API (0..7)
  type?: number;
  options?: string | string[];
  order?: number;

  // UI-friendly fields (optional)
  label?: string;
  name?: string;
  // string type used in some UI components
  typeKey?: "text" | "textarea" | "select" | "radio" | "checkbox" | "email" | "number" | "date";
  // true when guests have already submitted answers for this question
  hasExistingAnswers?: boolean;
  // Carried through so an Update (full replace) hands back what the server gave us.
  isDeleted?: boolean;
  version?: number;
}

/** Payload we actually send to the Question API (needs eventId too) */
export type QuestionPayload = FormFieldConfig;


// ─── Cache + cross-tab sync ──────────────────────────────────────────────────
//
// The public RSVP form reads the active questions LIVE, so any question write
// reaches guests at once. Everything that mirrors the question list has to move
// with it: the management list, the internal RSVP template (Guests step card),
// the saved design bundle, and the slug-keyed event reads.

const CHANNEL = "mbd-questions";

/** Invalidate every cache that mirrors this event's questions. */
export function invalidateQuestionCaches(qc: QueryClient, eventGuid?: string) {
  if (!eventGuid) return;
  qc.invalidateQueries({ queryKey: ["formFields", eventGuid] });
  qc.invalidateQueries({ queryKey: ["eventRsvpInternal", eventGuid] });
  qc.invalidateQueries({ queryKey: ["rsvpDesign", eventGuid] });
  qc.invalidateQueries({ queryKey: ["event", eventGuid] });
  qc.invalidateQueries({ queryKey: ["event", "slug"] });
}

/** Tell other tabs. Carries the event id only: no question text, no answers. */
function broadcastQuestionsChanged(eventGuid?: string) {
  if (!eventGuid || typeof BroadcastChannel === "undefined") return;
  try {
    const ch = new BroadcastChannel(CHANNEL);
    ch.postMessage({ type: "questions-changed", eventGuid });
    ch.close();
  } catch {
    /* a missing channel only means other tabs refresh on focus instead */
  }
}

function afterQuestionWrite(
  qc: QueryClient,
  eventGuid: string | undefined,
  result: unknown,
  action: string
) {
  // Refetch even on a refusal: the server is the source of truth.
  invalidateQuestionCaches(qc, eventGuid);
  if (envelopeError(result)) return;
  broadcastQuestionsChanged(eventGuid);
  trackAction("form_fields", action);
}

/**
 * Keeps the question list fresh while a page is open: refetches when another tab
 * edits questions (BroadcastChannel) and when this tab regains focus. Refetching
 * only replaces cached data; local form state is never reset by it.
 */
export function useQuestionsLiveSync(eventGuid?: string) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!eventGuid) return;
    const refresh = () => invalidateQuestionCaches(qc, eventGuid);
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisible);
    let ch: BroadcastChannel | undefined;
    if (typeof BroadcastChannel !== "undefined") {
      ch = new BroadcastChannel(CHANNEL);
      ch.onmessage = (e: MessageEvent) => {
        if (e.data?.type === "questions-changed" && e.data?.eventGuid === eventGuid) refresh();
      };
    }
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisible);
      ch?.close();
    };
  }, [qc, eventGuid]);
}

/** The question list could not be read (a refusal, or an answer that is not a list). */
export class QuestionsLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QuestionsLoadError";
  }
}

/**
 * The questions array inside a GetQuestions answer. A true empty list is `[]`
 * from a successful answer; a 200 that refuses (`isSuccess:false`, a failing
 * statusCode) or carries no list at all is a FAILURE, never "no questions":
 * the designer must not treat an unread question bank as an empty one.
 */
function readQuestionList(body: unknown): unknown[] {
  if (Array.isArray(body)) return body;
  if (!body || typeof body !== "object") {
    throw new QuestionsLoadError("The server returned an unreadable question list.");
  }
  const refusal = envelopeError(body);
  if (refusal) throw new QuestionsLoadError(refusal);
  const data = (body as { data?: unknown }).data;
  if (!Array.isArray(data)) {
    throw new QuestionsLoadError("The server returned an unreadable question list.");
  }
  return data;
}

/** Optional: fetcher (kept as-is) */
export function useFormFields(eventId?: string, options?: { enabled?: boolean }) {
  return useQuery<FormFieldConfig[], Error>({
    queryKey: ["formFields", eventId],
    enabled: !!eventId && (options?.enabled ?? true),
    // A refusal will not fix itself; a transient failure gets one more go, so the
    // Retry panel appears promptly instead of after the app-wide backoff.
    retry: (count, err) => !(err instanceof QuestionsLoadError) && count < 1,
    queryFn: () => fetchFormFields(eventId),
  });
}

/** Reads the event's question list from the server (the queryFn of useFormFields). */
async function fetchFormFields(eventId?: string): Promise<FormFieldConfig[]> {
  if (!eventId) return [] as FormFieldConfig[];

  const res = await client.get(FormFieldsEndpoints.all(eventId));
  const raw = readQuestionList(res.data);

  return raw.map((r: any) => ({
    // QuestionDto.questionId is an integer from the API. Always stringify so
    // comparisons with select onChange values (always strings) work correctly.
    questionId: String(r.questionId ?? r.id ?? ""),
    id: String(r.questionId ?? r.id ?? ""),
    // QuestionDto carries BOTH an int eventId and a Guid eventGuid. Capture the
    // Guid only: every question write identifies the event by Guid (eventGuid on
    // create/update, eventId-carrying-a-Guid on the toggles), so an int riding
    // along on the config is a 400 waiting for someone to spread it into a payload.
    eventGuid: r.eventGuid,
    label: r.label ?? r.text ?? r.name ?? "",
    name: r.name ?? (r.label ?? r.text ?? "").toLowerCase().replace(/\s+/g, "_"),
    text: r.text ?? r.label ?? "",
    isRequired: r.isRequired ?? r.required ?? false,
    type: typeof r.type === "number" ? r.type : undefined,
    typeKey: typeof r.type === "number" ? TYPE_KEY_MAP[r.type] : (r.typeKey ?? r.type),
    options: Array.isArray(r.options)
      ? r.options
      : typeof r.options === "string"
      ? r.options
      : undefined,
    order: r.order ?? 0,
    isActive: r.isActive ?? true,
    hasExistingAnswers: r.hasExistingAnswers ?? false,
    ...(typeof r.isDeleted === "boolean" ? { isDeleted: r.isDeleted } : {}),
    ...(typeof r.version === "number" ? { version: r.version } : {}),
  } as FormFieldConfig));
}

/** A question write was refused before sending because the browser is offline. */
export class QuestionOfflineError extends Error {
  constructor() {
    super("You are offline, so this question was not saved. Your text is kept: reconnect, then save again.");
    this.name = "QuestionOfflineError";
  }
}

// Question writes are never queued. With React Query's default online mode an
// offline mutation pauses and is sent by itself on reconnect, possibly after the
// host has discarded that question. "always" runs it now, and the check below
// refuses it while offline, so nothing can be sent later behind the host's back.
const assertOnline = () => {
  if (typeof navigator !== "undefined" && navigator.onLine === false) throw new QuestionOfflineError();
};

// ─── A write whose answer was lost ───────────────────────────────────────────
//
// Three different failures, three different messages:
// - QuestionOfflineError: refused before sending. Nothing reached the server.
// - The server answered with a refusal (an HTTP error status, or a 200 envelope
//   that says no): nothing was written.
// - Sent, but no answer came back (the connection dropped, a timeout, or a
//   gateway answered for the API): the write MAY have been applied. Saying
//   "failed, try again" here invites a second copy of a new question, so the
//   caller reads the question list back from the server before saying anything.

/** True when a question write was sent but its outcome is unknown. */
export function isWriteOutcomeUnknown(err: unknown): boolean {
  if (!err || typeof err !== "object" || err instanceof QuestionOfflineError) return false;
  const e = err as { isAxiosError?: boolean; response?: { status?: number } };
  if (!e.isAxiosError) return false;
  if (!e.response) return true;
  const status = e.response.status ?? 0;
  return status === 502 || status === 503 || status === 504;
}

export type QuestionWriteCheck =
  /** The server's list shows the write. */
  | { state: "applied"; id?: string }
  /**
   * A read started after the write does not show it. Most likely it was not
   * applied, but one read is not proof, so callers never say "definitely not saved".
   */
  | { state: "absent" }
  /** The list could not be read: still unknown. */
  | { state: "unreadable" };

/**
 * After a write whose answer was lost: read the event's question list from the
 * server now (never from cache) and let `decide` say whether the write is in it.
 * Only a read that STARTS after the lost answer may settle it. A list request
 * already in flight (a background refetch) may have left before the write
 * landed, so it is cancelled first: fetchQuery would otherwise join it, and its
 * late, older list would decide the check (and could overwrite the cache).
 * Nothing is ever re-sent from here. When it landed, every mirror of the list is
 * refreshed and other tabs are told, as after a normal successful write.
 */
export async function checkQuestionWrite(
  qc: QueryClient,
  eventGuid: string,
  decide: (list: FormFieldConfig[]) => { applied: boolean; id?: string }
): Promise<QuestionWriteCheck> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return { state: "unreadable" };
  let list: FormFieldConfig[];
  try {
    await qc.cancelQueries({ queryKey: ["formFields", eventGuid], exact: true });
    list = await qc.fetchQuery({
      queryKey: ["formFields", eventGuid],
      queryFn: () => fetchFormFields(eventGuid),
      staleTime: 0,
      retry: false,
    });
  } catch {
    return { state: "unreadable" };
  }
  const r = decide(list);
  if (!r.applied) return { state: "absent" };
  invalidateQuestionCaches(qc, eventGuid);
  broadcastQuestionsChanged(eventGuid);
  return { state: "applied", id: r.id };
}

/** CREATE question */
export function useCreateFormField(eventId?: string) {
  const qc = useQueryClient();
  return useMutation({
    // allow optional eventId closure so callers can pass id when they want
    networkMode: "always",
    mutationFn: async (payload: QuestionPayload) => {
      assertOnline();
      return client.post(FormFieldsEndpoints.create(), payload).then((r) => r.data);
    },
    onSuccess: (d, vars) => {
      afterQuestionWrite(qc, eventId ?? (vars as any)?.eventId ?? (vars as any)?.eventGuid, d, "created");
    },
  });
}

/** UPDATE question */
export function useUpdateFormField(eventId?: string) {
  const qc = useQueryClient();
  return useMutation({
    // require id (or questionId) and allow eventId in the body
    // The backend expects POST for question updates (not PUT)
    networkMode: "always",
    mutationFn: async (payload: QuestionPayload & { id?: string; questionId?: string }) => {
      assertOnline();
      // Normalize to the API expected field name `questionId`
      const body: any = { ...payload, questionId: payload.questionId ?? payload.id };
      // Ensure we don't send `id` as well since API expects `questionId`
      delete body.id;
      return client.post(FormFieldsEndpoints.update(), body).then((r) => r.data);
    },
    onSuccess: (d, vars) => {
      afterQuestionWrite(qc, eventId ?? (vars as any)?.eventId ?? (vars as any)?.eventGuid, d, "updated");
    },
  });
}

/** DEACTIVATE question: hides from RSVP form but preserves data */
export function useDeactivateFormField(eventId?: string) {
  const qc = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: async (payload: { questionId: string; eventId: string }) => {
      assertOnline();
      return client
        .post(FormFieldsEndpoints.deactivate(), {
          questionId: payload.questionId,
          eventId: payload.eventId,
          isActive: false,
        })
        .then((r) => r.data);
    },
    onSuccess: (d, vars) => {
      afterQuestionWrite(qc, eventId ?? vars.eventId, d, "deactivated");
    },
  });
}

/** ACTIVATE question: re-shows a previously deactivated question on the RSVP form */
export function useActivateFormField(eventId?: string) {
  const qc = useQueryClient();
  return useMutation({
    // Same rule as the other question writes: refused while offline, never queued for reconnect.
    networkMode: "always",
    mutationFn: async (payload: { questionId: string; eventId: string }) => {
      assertOnline();
      return client
        .post(FormFieldsEndpoints.activate(), {
          questionId: payload.questionId,
          eventId: payload.eventId,
        })
        .then((r) => r.data);
    },
    onSuccess: (d, vars) => {
      afterQuestionWrite(qc, eventId ?? vars.eventId, d, "activated");
    },
  });
}

/** DELETE question: permanently marks as deleted, cannot be referenced back */
export function useDeleteFormField(eventId?: string) {
  const qc = useQueryClient();
  return useMutation({
    // A permanent delete must never fire by itself on reconnect: refused while offline.
    networkMode: "always",
    mutationFn: async (payload: { questionId: string; eventId: string }) => {
      assertOnline();
      return client
        .post(FormFieldsEndpoints.delete(), {
          questionId: payload.questionId,
          eventId: payload.eventId,
        })
        .then((r) => r.data);
    },
    onSuccess: (d, vars) => {
      afterQuestionWrite(qc, eventId ?? vars.eventId, d, "deleted");
    },
  });
}
