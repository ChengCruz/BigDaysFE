// src/components/pages/Public/RSVPPublic/RSVPPublicPage.tsx
// Token-based guest RSVP page.
// Route: /rsvp/submit/:token
// 1. Fetches the admin's RSVP design by token (API, then an admin-only fallback).
// 2. Form field configs are embedded in the design (no separate auth-only call).
// 3. design.designerVersion picks the flow: 4 hands the invitation to
//    PublicRsvpFlow, shared with the slug page; 3 or missing renders the frozen
//    v3 page (./v3), which reads the same cached design instead of fetching again.
import { useParams, useSearchParams } from "react-router";
import { usePublicRsvpDesign } from "../../../../api/hooks/usePublicRsvpApi";
import { RsvpLoadingSkeleton } from "./RsvpSuccessScreen";
import PublicRsvpFlow, { RsvpInvalidScreen, RsvpLoadErrorScreen } from "./PublicRsvpFlow";
import RSVPPublicPageV3 from "./v3/RSVPPublicPageV3";

export default function RSVPPublicPage() {
  const { token } = useParams<{ token: string }>();
  const [searchParams] = useSearchParams();
  // ?event={eventGuid} is embedded in the link for cross-device design loading
  const eventGuid = searchParams.get("event") ?? undefined;

  // Load the design by token (formFieldConfigs are embedded in the design)
  const { data: design, isLoading, isError, refetch } = usePublicRsvpDesign(token, eventGuid);

  if (isLoading) return <RsvpLoadingSkeleton />;

  if (isError) return <RsvpLoadErrorScreen onRetry={() => void refetch()} />;

  if (!design || !design.blocks?.length) {
    return <RsvpInvalidScreen title="Invalid or expired link" />;
  }

  // Events designed before v4 keep the form they were published with.
  if (design.designerVersion !== 4) return <RSVPPublicPageV3 />;

  return (
    <PublicRsvpFlow
      design={design}
      formFields={design.formFieldConfigs ?? []}
      eventId={design.eventGuid ?? ""}
    />
  );
}
