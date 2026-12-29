// src/utils/checkInErrors.ts
//
// One mapping for every check-in entry (camera scan, manual pick on the page,
// the manual modal). Only an explicit ALREADY_CHECKED_IN reads as "already
// checked in"; a refusal the app does not recognise is never guessed to be a
// duplicate, because that would tell the door a guest is in when they are not.
import type { CheckInErrorCode } from "../types/qr";

export type CheckInErrorKind = CheckInErrorCode | "NOT_ALLOWED" | "REFUSED" | "UNKNOWN";

const KNOWN: ReadonlySet<string> = new Set<CheckInErrorCode>([
  "ALREADY_CHECKED_IN",
  "TOKEN_REVOKED",
  "WRONG_DAY",
  "TOKEN_NOT_FOUND",
  "GUEST_INACTIVE",
  "WRONG_EVENT",
]);

export const CHECK_IN_ERROR_MESSAGES: Record<CheckInErrorKind, string> = {
  ALREADY_CHECKED_IN: "Already checked in",
  TOKEN_REVOKED: "QR code has been revoked",
  WRONG_DAY: "QR not valid today",
  TOKEN_NOT_FOUND: "Unknown QR code",
  GUEST_INACTIVE: "This guest is no longer on the guest list. Please check with the host",
  WRONG_EVENT: "This QR code is for another of your events. Switch to that event to check this guest in",
  NOT_ALLOWED: "This QR code is for a different event",
  REFUSED: "Check-in was refused. Nothing was recorded, please check with the host",
  UNKNOWN: "Unexpected error, try again",
};

export function mapCheckInError(err: unknown): CheckInErrorKind {
  const e = err as { response?: { status?: number; data?: { errorCode?: string } } };
  const code = e?.response?.data?.errorCode;
  if (typeof code === "string" && KNOWN.has(code)) return code as CheckInErrorCode;
  const status = e?.response?.status;
  if (status === 404) return "TOKEN_NOT_FOUND";
  if (status === 403) return "NOT_ALLOWED";
  // A refusal with no code we know: say it was refused, never "already checked in".
  if (status === 409 || status === 422) return "REFUSED";
  return "UNKNOWN";
}

/** The scan endpoint's success body. Anything else (an HTTP 200 refusal, an empty body) is not a check-in. */
export function assertCheckInSuccess<T extends { guestName?: unknown; noOfPax?: unknown }>(body: unknown): T {
  const env = body as { isSuccess?: unknown; errorCode?: unknown; statusCode?: unknown; data?: unknown } | null;
  if (!env || typeof env !== "object" || env.isSuccess === false) {
    throw Object.assign(new Error("Check-in refused"), {
      response: { status: Number(env?.statusCode) || 422, data: { errorCode: env?.errorCode } },
    });
  }
  const data = (env.data ?? env) as T;
  if (!data || typeof data !== "object" || typeof data.guestName !== "string") {
    throw Object.assign(new Error("Check-in not confirmed"), { response: { status: 422, data: {} } });
  }
  return data;
}
