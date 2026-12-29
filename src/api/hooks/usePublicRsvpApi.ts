// src/api/hooks/usePublicRsvpApi.ts
// Hooks for the public guest-facing RSVP submission page
import { useQuery, useMutation } from "@tanstack/react-query";
import axios from "axios";
import client from "../client";
import { PublicRsvpEndpoints, RsvpDesignEndpoints } from "../endpoints";
import { turnstileHeaders } from "../../utils/turnstile";
import type { RsvpDesign, ApiRsvpDesign } from "../../types/rsvpDesign";
import { mapToFrontendDesign } from "../../utils/rsvpDesignMapper";
import { TYPE_KEY_MAP } from "../../utils/eventUtils";
import { trackEvent } from "../../utils/analytics";
import { envelopeError, isSuccessEnvelope } from "../../utils/apiEnvelope";

/**
 * Fetch RSVP design by share token.
 * Tries the backend public token endpoint first, then falls back to the admin
 * design endpoint using eventGuid.
 *
 * Auth reality (verified 2026-04-18):
 *   - GET /RsvpDesign/share/{token}        : intended public, currently 404s
 *     (endpoint not documented in backend-context; see .claude/todo/rsvp-v3-preview-public-sync.md).
 *   - GET /RsvpDesign/{eventGuid}/design   : requires JWT (returns 401 without it).
 *     The fallback therefore only works when the caller is a logged-in admin in
 *     the same browser; real guests fall through to null and see "Invalid link".
 *   - Public guests should use the slug URL (/rsvp/:slug → useEventBySlug), which
 *     hits /event/eventRsvp/slug/{slug} and works with only apiKey+author headers.
 */
export function usePublicRsvpDesign(
  token: string | undefined,
  eventGuid?: string | null,
) {
  return useQuery<RsvpDesign | null>({
    queryKey: ["rsvpDesign", "public", token, eventGuid],
    enabled: !!token || !!eventGuid,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<RsvpDesign | null> => {
      // Keep transient failures so the page can offer Retry if neither lookup succeeds.
      let lookupFailed = false;
      const noteStatus = (status: number) => {
        if (status === 429 || status >= 500) lookupFailed = true;
      };
      const noteFailure = (err: unknown) => {
        if (!axios.isAxiosError(err) || !err.response) {
          lookupFailed = true;
        } else {
          noteStatus(err.response.status);
        }
      };

      // 1. Try backend public endpoint (token)
      if (token) {
        try {
          const res = await client.get(PublicRsvpEndpoints.designByToken(token), { public: true });
          noteStatus(Number(res.data?.statusCode));
          const apiData = res.data?.data ?? res.data;
          if (apiData?.design) {
            const design = mapToFrontendDesign(apiData as ApiRsvpDesign) as RsvpDesign;
            if (!design.formFieldConfigs && apiData.design?.formFieldConfigs) {
              design.formFieldConfigs = apiData.design.formFieldConfigs;
            }
            return design;
          }
        } catch (err) {
          // API unavailable or 404, so fall through
          noteFailure(err);
        }
      }

      // 2. Admin-only fallback via eventGuid.
      // NOTE: GET /RsvpDesign/{eventGuid}/design requires JWT (401 without it);
      // this path only succeeds when a logged-in admin is previewing in the same
      // browser. For real public guests, prefer the slug URL instead.
      if (eventGuid) {
        try {
          const designRes = await client.get(RsvpDesignEndpoints.get(eventGuid), { public: true });
          noteStatus(Number(designRes.data?.statusCode));
          const apiData = designRes.data?.data ?? designRes.data;
          if (apiData?.design) {
            const design = mapToFrontendDesign(apiData as ApiRsvpDesign) as RsvpDesign;
            design.eventGuid = eventGuid;

            // Fetch form field configs if not embedded in design payload
            if (!design.formFieldConfigs?.length) {
              try {
                const fieldsRes = await client.get(`/question/GetQuestions/${eventGuid}`, { public: true });
                const raw = fieldsRes.data?.data;
                if (envelopeError(fieldsRes.data) || !Array.isArray(raw)) {
                  throw new Error("Could not load RSVP questions");
                }
                design.formFieldConfigs = raw.map((r) => ({
                  questionId: String(r.questionId ?? r.id ?? ""),
                  id: String(r.questionId ?? r.id ?? ""),
                  label: r.label ?? r.text ?? r.name ?? "",
                  text: r.text ?? r.label ?? "",
                  isRequired: r.isRequired ?? false,
                  // This admin endpoint also returns hidden questions; keep the
                  // flag so the form never asks a guest one.
                  isActive: r.isActive ?? true,
                  type: typeof r.type === "number" ? r.type : undefined,
                  typeKey: typeof r.type === "number"
                    ? (TYPE_KEY_MAP[r.type] ?? "text")
                    : (r.typeKey ?? "text"),
                  options: r.options,
                  order: r.order ?? 0,
                }));
              } catch {
                lookupFailed = true;
                throw new Error("Could not load RSVP questions");
              }
            }
            return design;
          }
        } catch (err) {
          // Design not accessible, so fall through to null
          noteFailure(err);
        }
      }

      if (lookupFailed) throw new Error("Could not load the RSVP form");
      return null;
    },
  });
}

export interface RsvpSubmitPayload {
  eventId: string;
  /**
   * One id per form session. The backend stores it as the RSVP's GUID under a
   * unique (event, rsvp guid) index, so a second insert of the same session is
   * rejected instead of creating a duplicate reply.
   */
  sessionId?: string;
  guestName: string;
  /** Number of guests (pax) attending */
  noOfPax: number;
  /**
   * The guest's explicit choice. Sent so the server can refuse a count that
   * disagrees with it (attending with 0, not attending with guests).
   */
  isAttending?: boolean;
  /** Phone number */
  phoneNo?: string;
  /** Guest remarks / dietary notes */
  remarks?: string;
  /** Custom form field answers keyed by questionId */
  answers: Record<string, string | string[]>;
  /**
   * Consent to process dietary/health/accessibility data the guest volunteered
   * in the `remarks` field (LEGAL_TODO item 1). Undefined when `remarks` was
   * left empty, so there was nothing to consent to — a custom "askedQuestions"
   * question (e.g. a couple-authored "Dietary restrictions" question) is a
   * separate free-form answer this flag does not cover.
   *
   * TODO(be): sent on every submit already, but there is no column to persist
   * it yet — confirm a field lands on the RSVP record before relying on this
   * as a producible consent record.
   */
  consentSensitiveData?: boolean;
  /** Cloudflare Turnstile token; sent as a header, not part of the body. */
  captchaToken?: string;
}

// ── Submit result handling ────────────────────────────────────────────────────

export type RsvpSubmitErrorKind = "closed" | "captcha" | "validation" | "failed" | "unknown" | "offline";

/** Why a submit did not produce a confirmed reply. `message` is safe to show a guest. */
export class RsvpSubmitError extends Error {
  readonly kind: RsvpSubmitErrorKind;
  constructor(kind: RsvpSubmitErrorKind, message: string) {
    super(message);
    this.name = "RsvpSubmitError";
    this.kind = kind;
  }
}

/**
 * A stalled POST would otherwise hang until the browser gives up, long after
 * the captcha token that authorised it has expired. A timeout has no response,
 * so it lands in "unknown" (the reply may have been stored).
 */
export const RSVP_SUBMIT_TIMEOUT_MS = 20_000;

export const MSG_UNKNOWN =
  "We couldn't confirm your reply was received. Please check with the host before sending again.";
export const MSG_CLOSED =
  "RSVP has closed. Please contact the host if you need assistance.";
/** Nothing was sent: the browser reported no connection when the guest pressed submit. */
export const MSG_OFFLINE =
  "You're offline, so your reply was not sent. Your answers are still here. Reconnect, then press send again.";
const MSG_CAPTCHA = "We couldn't verify you're human. Please try again.";
const MSG_VALIDATION =
  "Some of your details weren't accepted. Please check them and try again.";
const MSG_FAILED = "We couldn't send your reply. Your answers are still here, please try again.";

function fromCodes(status: number | undefined, errorCode: unknown): RsvpSubmitError {
  if (status === 409 || errorCode === "RSVP_CLOSED") {
    return new RsvpSubmitError("closed", MSG_CLOSED);
  }
  if (errorCode === "CAPTCHA_FAILED") return new RsvpSubmitError("captcha", MSG_CAPTCHA);
  if (errorCode === "INVALID_RSVP_QUESTION") {
    return new RsvpSubmitError("validation", "The RSVP questions have changed. Reload the form and try again.");
  }
  if (status === 400) return new RsvpSubmitError("validation", MSG_VALIDATION);
  // The server refused the party size (negative, or not matching the choice): nothing was saved.
  if (errorCode === "INVALID_GUEST_COUNT" || errorCode === "ATTENDANCE_COUNT_MISMATCH") {
    return new RsvpSubmitError("validation", MSG_VALIDATION);
  }
  if (status === 404) {
    return new RsvpSubmitError(
      "failed",
      "We couldn't find this invitation. Please contact the host for a new link.",
    );
  }
  if (status === 401 || status === 403) {
    return new RsvpSubmitError(
      "failed",
      "This invitation can't accept replies right now. Please contact the host.",
    );
  }
  return new RsvpSubmitError("failed", MSG_FAILED);
}

/** Maps anything thrown by the submit call to a typed error. */
export function toRsvpSubmitError(err: unknown): RsvpSubmitError {
  if (err instanceof RsvpSubmitError) return err;
  if (axios.isAxiosError(err)) {
    // No response at all (offline, timeout, reset): the server may or may not
    // have stored the reply, so this is "unknown", not "failed".
    if (!err.response) return new RsvpSubmitError("unknown", MSG_UNKNOWN);
    const body = err.response.data as { errorCode?: unknown } | undefined;
    return fromCodes(err.response.status, body?.errorCode);
  }
  return new RsvpSubmitError("unknown", MSG_UNKNOWN);
}

/**
 * The backend can refuse inside an HTTP 200 envelope, and a non-JSON 200 (a
 * proxy page, an empty body, {} or []) proves nothing. Only a positive receipt
 * passes: a success envelope whose data is the session id this submit sent
 * (RsvpGuestHandler returns request.SessionId). Anything else that is not an
 * explicit refusal is an UNKNOWN outcome: keep the input, no success screen.
 * When no expected id is given, only the success envelope is required.
 */
export function assertRsvpConfirmed(body: unknown, expectedSessionId?: string): void {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new RsvpSubmitError("unknown", MSG_UNKNOWN);
  }
  const env = body as { statusCode?: unknown; errorCode?: unknown; data?: unknown };
  if (envelopeError(body) !== null) {
    const code = Number(env.statusCode);
    throw fromCodes(Number.isFinite(code) ? code : undefined, env.errorCode);
  }
  if (!isSuccessEnvelope(body)) {
    // A bare known errorCode is still a clear refusal; anything else is unknown.
    if (env.errorCode === "RSVP_CLOSED" || env.errorCode === "CAPTCHA_FAILED") {
      throw fromCodes(undefined, env.errorCode);
    }
    throw new RsvpSubmitError("unknown", MSG_UNKNOWN);
  }
  if (expectedSessionId !== undefined) {
    const got = typeof env.data === "string" ? env.data.trim().toLowerCase() : "";
    if (got === "" || got !== expectedSessionId.trim().toLowerCase()) {
      throw new RsvpSubmitError("unknown", MSG_UNKNOWN);
    }
  }
}

/**
 * Submit a guest's RSVP answers.
 * Uses POST /rsvp/Create which only requires apiKey+author headers (no JWT),
 * making it accessible to unauthenticated public guests.
 *
 * Resolves only on a confirmed business success; every other outcome throws an
 * RsvpSubmitError. Never retries on its own: a dropped connection can mean the
 * server already stored the reply.
 */
export function useSubmitPublicRsvp() {
  return useMutation({
    retry: false,
    // Never let TanStack park this mutation while offline: a paused mutation
    // would fire by itself on reconnect, with stale content and a stale captcha
    // token, without the guest pressing send again. Offline is refused below.
    networkMode: "always",
    mutationFn: async (payload: RsvpSubmitPayload) => {
      // Refused before any request exists, so the outcome is known (not sent):
      // keep the input and make the guest submit again after reconnecting.
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        throw new RsvpSubmitError("offline", MSG_OFFLINE);
      }
      // Convert answers from Record<questionId, string|string[]>
      // to the API's CreateAnswerRequest[] format: { questionId, text }[]
      const answers = Object.entries(payload.answers).map(([questionId, value]) => ({
        questionId,
        text: Array.isArray(value) ? value.join(", ") : String(value ?? ""),
      }));

      let body: unknown;
      try {
        const res = await client.post(
          PublicRsvpEndpoints.submit(),
          {
            sessionId: payload.sessionId,
            eventId: payload.eventId,
            guestName: payload.guestName,
            noOfPax: payload.noOfPax,
            isAttending: payload.isAttending,
            phoneNo: payload.phoneNo ?? "",
            remarks: payload.remarks ?? "",
            createdBy: payload.guestName,
            answers,
            // Omitted (not coerced to false) when nothing sensitive was
            // offered, so a stored `false` always means "consent withheld"
            // rather than "never asked" -- see the field's doc comment above.
            consentSensitiveData: payload.consentSensitiveData,
          },
          { headers: turnstileHeaders(payload.captchaToken), public: true, timeout: RSVP_SUBMIT_TIMEOUT_MS },
        );
        body = res.data;
      } catch (err) {
        throw toRsvpSubmitError(err);
      }
      assertRsvpConfirmed(body, payload.sessionId);
      return body;
    },
    // The one event a guest generates. Deliberately carries no name, phone or
    // answer text: the guest never agreed to be measured, and `pax` is the only
    // thing here that is about the wedding rather than about a person. Fires
    // only after a confirmed success (mutationFn resolved), once per submit.
    onSuccess: (_d, vars) => trackEvent("rsvp_submitted", { pax: vars.noOfPax }),
  });
}
