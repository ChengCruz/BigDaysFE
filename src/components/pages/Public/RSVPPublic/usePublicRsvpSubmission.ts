// src/components/pages/Public/RSVPPublic/usePublicRsvpSubmission.ts
// Submit lifecycle shared by the slug page and the token page, so both behave
// identically: one POST per user action, a stable session id, a confirmed
// snapshot only after a confirmed success, and typed errors for the form.
import { useCallback, useRef, useState } from "react";
import {
  MSG_OFFLINE,
  MSG_UNKNOWN,
  RsvpSubmitError,
  toRsvpSubmitError,
  useSubmitPublicRsvp,
  type RsvpSubmitPayload,
} from "../../../../api/hooks/usePublicRsvpApi";
import { newSessionId, snapshotFromPayload, type RsvpSnapshot } from "../../../../utils/rsvpForm";

const MSG_STILL_UNKNOWN =
  "We still couldn't confirm your reply. Please contact the host to check before sending again.";

const MSG_CLOSED_AFTER_UNKNOWN =
  "RSVP has closed, and we couldn't confirm whether your earlier reply was received. It may have arrived. Please contact the host to check.";

// Offline now, after an earlier attempt whose outcome is unknown. Nothing is sent
// this time, but that proves nothing about the earlier attempt, so the guest is
// not told to simply send again.
const MSG_OFFLINE_AFTER_UNKNOWN =
  "You're offline, so nothing was sent this time. We still couldn't confirm your earlier reply: it may have arrived. Please contact the host to check before sending again.";

// Added to a captcha or validation refusal after an unknown attempt. The guest
// must still be able to fix the field or retry the check, so the kind stays,
// but the earlier reply may already be stored: never a bare "try again".
const NOTE_EARLIER_UNKNOWN =
  "We also couldn't confirm your earlier reply: it may have arrived. Please contact the host to check before sending again.";

const isOffline = () => typeof navigator !== "undefined" && navigator.onLine === false;

export function usePublicRsvpSubmission() {
  const { mutateAsync, isPending } = useSubmitPublicRsvp();

  // Held in refs so a second click in the same tick sees them before React renders.
  const inFlight = useRef(false);
  const confirmed = useRef(false);
  const uncertain = useRef(false);
  // One id for the whole form session; reused on every retry so a duplicate
  // insert is rejected by the backend instead of creating a second reply.
  const sessionId = useRef<string | null>(null);

  const [snapshot, setSnapshot] = useState<RsvpSnapshot | null>(null);
  const [error, setError] = useState<RsvpSubmitError | null>(null);
  const [closed, setClosed] = useState(false);
  const [viewingInvitation, setViewingInvitation] = useState(false);
  // Counts attempts that were actually sent and have finished. The form uses it
  // to fetch a fresh single-use captcha token (a sent token is spent), without
  // relying on a "pending" render that an instant failure may skip.
  const [sentAttempts, setSentAttempts] = useState(0);

  const submit = useCallback(
    async (payload: RsvpSubmitPayload): Promise<void> => {
      if (inFlight.current || confirmed.current) return;
      // Offline: nothing is queued or sent, and the captcha token is not spent.
      // The guest presses send again once back online.
      if (isOffline()) {
        setError(uncertain.current
          ? new RsvpSubmitError("unknown", MSG_OFFLINE_AFTER_UNKNOWN)
          : new RsvpSubmitError("offline", MSG_OFFLINE));
        return;
      }
      inFlight.current = true;
      setError(null);
      if (!sessionId.current) sessionId.current = newSessionId();
      let sent = false;
      try {
        sent = true;
        await mutateAsync({ ...payload, sessionId: sessionId.current });
        confirmed.current = true;
        setSnapshot(snapshotFromPayload(payload));
      } catch (err) {
        let e = toRsvpSubmitError(err);
        // The request layer refused before sending (it went offline in between).
        if (e.kind === "offline") sent = false;
        if (e.kind === "offline" && uncertain.current) {
          e = new RsvpSubmitError("unknown", MSG_OFFLINE_AFTER_UNKNOWN);
        } else if (e.kind === "unknown") {
          uncertain.current = true;
          e = new RsvpSubmitError("unknown", MSG_UNKNOWN);
        } else if (e.kind === "failed" && uncertain.current) {
          // The earlier attempt may have landed; a refusal now is not proof it didn't.
          e = new RsvpSubmitError("unknown", MSG_STILL_UNKNOWN);
        } else if ((e.kind === "captcha" || e.kind === "validation") && uncertain.current) {
          e = new RsvpSubmitError(e.kind, `${e.message} ${NOTE_EARLIER_UNKNOWN}`);
        } else if (e.kind === "closed" && uncertain.current) {
          // The deadline passed between attempts. The 409 only proves THIS
          // attempt was refused; the first one may have been stored, so do not
          // claim "not received" and keep the form's unknown state.
          e = new RsvpSubmitError("unknown", MSG_CLOSED_AFTER_UNKNOWN);
        }
        if (e.kind === "closed") setClosed(true);
        setError(e);
      } finally {
        inFlight.current = false;
        if (sent) setSentAttempts((n) => n + 1);
      }
    },
    [mutateAsync],
  );

  return {
    submit,
    isSubmitting: isPending,
    error,
    /** The server refused because RSVP is closed (a rejected submit, not the loaded flag). */
    closed,
    /** Set only after a confirmed success. */
    snapshot,
    /** Finished attempts that reached the network: each one spent its captcha token. */
    sentAttempts,
    viewingInvitation,
    viewInvitation: useCallback(() => setViewingInvitation(true), []),
  };
}
