// src/components/pages/Public/RSVPPublic/RsvpBySlugPage.tsx
// Slug-based public RSVP page.
// Route: /rsvp/:slug
// 1. Fetches event info + design + questions from GET /event/eventRsvp/slug/{slug} (anonymous).
// 2. design.designerVersion picks the flow: 4 hands the invitation to
//    PublicRsvpFlow (form, confirmed result, read-only view, closed), shared
//    with the token page; 3 or missing renders the frozen v3 page (./v3), which
//    reads the same cached response instead of fetching again.
import { useParams } from "react-router";
import { useEventBySlug } from "../../../../api/hooks/useEventBySlugApi";
import { RsvpLoadingSkeleton } from "./RsvpSuccessScreen";
import PublicRsvpFlow, {
  RsvpClosedScreen,
  RsvpInvalidScreen,
  RsvpLoadErrorScreen,
  RsvpUnpublishedScreen,
} from "./PublicRsvpFlow";
import RsvpBySlugPageV3 from "./v3/RsvpBySlugPageV3";

export default function RsvpBySlugPage() {
  const { slug } = useParams<{ slug: string }>();

  const { data: template, isLoading, isError, error, refetch } = useEventBySlug(slug);

  if (isLoading) return <RsvpLoadingSkeleton />;

  // A request that failed with a client error (e.g. 404) means the link is
  // bad; anything else (offline, 5xx) is worth another try.
  if (isError) {
    const status = (error as { response?: { status?: number } } | null)?.response?.status;
    if (status && status >= 400 && status < 500) {
      return <RsvpInvalidScreen title="Invitation not found" />;
    }
    return <RsvpLoadErrorScreen onRetry={() => void refetch()} />;
  }

  if (template?.unpublished) return <RsvpUnpublishedScreen />;

  // The backend answers an unknown slug with HTTP 200 and an empty payload.
  if (!template || !template.design?.blocks?.length) {
    return <RsvpInvalidScreen title="Invitation not found" />;
  }

  // Events designed before v4 keep the form they were published with.
  if (template.design.designerVersion !== 4) return <RsvpBySlugPageV3 />;

  if (template.isExpired) return <RsvpClosedScreen rsvpDueDate={template.rsvpDueDate} />;

  return (
    <PublicRsvpFlow
      design={template.design}
      formFields={template.formFields}
      eventId={template.eventId}
      eventDate={template.eventDate}
      eventTime={template.eventTime}
      eventLocation={template.eventLocation}
      rsvpDueDate={template.rsvpDueDate}
    />
  );
}
