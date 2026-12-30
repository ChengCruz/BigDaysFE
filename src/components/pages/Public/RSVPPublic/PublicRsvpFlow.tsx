// src/components/pages/Public/RSVPPublic/PublicRsvpFlow.tsx
// The loaded-invitation half of a public RSVP page: form, confirmed result,
// read-only invitation and "RSVP has closed". Both /rsvp/:slug and
// /rsvp/submit/:token render this, so they cannot drift apart.
import type { RsvpDesign } from "../../../../types/rsvpDesign";
import type { FormFieldConfig } from "../../../../api/hooks/useFormFieldsApi";
import RsvpFormRenderer from "./RsvpFormRenderer";
import RsvpSuccessScreen, { RsvpStateScreen } from "./RsvpSuccessScreen";
import { usePublicRsvpSubmission } from "./usePublicRsvpSubmission";

export function RsvpClosedScreen({
  rsvpDueDate,
  notSent = false,
}: {
  rsvpDueDate?: string | null;
  /** True when the guest had already filled in the form: say their reply was not sent. */
  notSent?: boolean;
}) {
  return (
    <RsvpStateScreen
      testId="rsvp-closed"
      title="RSVP has closed"
      message={
        notSent
          ? "The RSVP deadline passed before your reply was sent, so it was not received. Please contact the host if you need assistance."
          : "The RSVP deadline for this event has passed. Please contact the host if you need assistance."
      }
      detail={
        rsvpDueDate
          ? `Deadline was ${new Date(rsvpDueDate).toLocaleDateString(undefined, {
              year: "numeric",
              month: "long",
              day: "numeric",
            })}`
          : undefined
      }
    />
  );
}

export function RsvpInvalidScreen({ title }: { title: string }) {
  return (
    <RsvpStateScreen
      testId="rsvp-invalid"
      title={title}
      message="This link doesn't work any more. Please ask the host for a new link."
    />
  );
}

/** The link is right, but the host has nothing published at the moment. */
export function RsvpUnpublishedScreen() {
  return (
    <RsvpStateScreen
      testId="rsvp-unpublished"
      title="Invitation temporarily unavailable"
      message="The host is updating this invitation. Please try this same link again later."
    />
  );
}

export function RsvpLoadErrorScreen({ onRetry }: { onRetry: () => void }) {
  return (
    <RsvpStateScreen
      testId="rsvp-load-error"
      title="We couldn't load the invitation"
      message="Please check your connection and try again."
    >
      <button
        type="button"
        onClick={onRetry}
        className="rounded-full bg-white/10 px-6 py-2.5 text-sm font-semibold text-white hover:bg-white/20 transition-colors"
      >
        Retry
      </button>
    </RsvpStateScreen>
  );
}

interface Props {
  design: RsvpDesign;
  formFields: FormFieldConfig[];
  eventId: string;
  eventDate?: string;
  eventTime?: string;
  eventLocation?: string;
  rsvpDueDate?: string | null;
}

export default function PublicRsvpFlow({
  design,
  formFields,
  eventId,
  eventDate,
  eventTime,
  eventLocation,
  rsvpDueDate,
}: Props) {
  const sub = usePublicRsvpSubmission();

  // No event to write to: never post into a guessed or empty event.
  if (!eventId) return <RsvpInvalidScreen title="Invalid or expired link" />;

  if (sub.snapshot && !sub.viewingInvitation) {
    return (
      <RsvpSuccessScreen snapshot={sub.snapshot} design={design} onBack={sub.viewInvitation} />
    );
  }

  // Closed after the form was opened: the server said no, so say so. Nothing
  // was stored, and nothing is shown as sent.
  if (sub.closed && !sub.snapshot) return <RsvpClosedScreen rsvpDueDate={rsvpDueDate} notSent />;

  return (
    <RsvpFormRenderer
      design={design}
      formFields={formFields}
      eventId={eventId}
      eventDate={eventDate}
      eventTime={eventTime}
      eventLocation={eventLocation}
      onSubmit={sub.submit}
      isSubmitting={sub.isSubmitting}
      sentAttempts={sub.sentAttempts}
      submitError={sub.error}
      submitted={sub.snapshot}
    />
  );
}
