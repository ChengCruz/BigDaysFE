// src/components/pages/RSVPs/RsvpDesignRouting.tsx
// Picks the designer for an event. The version is stored per event by the
// backend (designerVersion on the design row): 3 = the frozen v3 designer,
// 4 = the v4 designer. Missing means 3 (rows from before the column existed).
//
//   /app/rsvps/designer     RsvpDesignDispatcher: load once, then redirect
//   /app/rsvps/designer-v3  wrapped in DesignerVersionGuard(expected 3)
//   /app/rsvps/designer-v4  wrapped in DesignerVersionGuard(expected 4)
//
// The v3 page itself is frozen (it must stay exactly as shipped), so the guard
// is a wrapper around it rather than a change inside it.

import { useState, type ReactNode } from "react";
import { Navigate, useLocation } from "react-router";
import { useEventContext } from "../../../context/EventContext";
import { useRsvpDesign } from "../../../api/hooks/useRsvpDesignApi";
import { PageLoader } from "../../atoms/PageLoader";
import { Button } from "../../atoms/Button";
import { NoEventsState } from "../../molecules/NoEventsState";

export const DESIGNER_PATH = "/app/rsvps/designer";
export const DESIGNER_V3_PATH = "/app/rsvps/designer-v3";
export const DESIGNER_V4_PATH = "/app/rsvps/designer-v4";

/** The route for a loaded design: null (confirmed none) is a new event, so v4. */
export function designerPathFor(design: { designerVersion?: number } | null | undefined): string {
  if (design == null) return DESIGNER_V4_PATH;
  return design.designerVersion === 4 ? DESIGNER_V4_PATH : DESIGNER_V3_PATH;
}

export function RsvpDesignDispatcher() {
  const { eventId, eventsLoading } = useEventContext();
  const location = useLocation();
  const { data, isLoading, isError, isFetching, refetch } = useRsvpDesign(eventId ?? "");

  if (eventsLoading) return <PageLoader message="Loading..." />;
  if (!eventId) {
    return <NoEventsState title="No Event for RSVP Design" message="Create your first event to start customising your RSVP page." />;
  }
  if (isError) {
    // Never route on a failed load: a v3 event must not be sent to v4 by a guess.
    return (
      <div data-testid="designer-dispatch-error" role="alert" className="flex items-center justify-center py-32 px-6">
        <div className="max-w-md rounded-2xl border border-red-200 bg-white p-6 text-center shadow-lg">
          <p className="text-base font-semibold text-gray-900">We couldn&apos;t load your invitation design</p>
          <p className="mt-2 text-sm text-gray-600">Nothing has been changed. Check your connection, then retry.</p>
          <Button variant="primary" className="mt-4" onClick={() => void refetch()} disabled={isFetching}>
            {isFetching ? "Retrying..." : "Retry"}
          </Button>
        </div>
      </div>
    );
  }
  if (isLoading || data === undefined) return <PageLoader message="Opening your designer..." />;

  return <Navigate replace to={{ pathname: designerPathFor(data), search: location.search }} />;
}

/**
 * Keeps an event in the designer that owns it, including when the host switches
 * event while the page is open. A failed load never redirects: v3 renders as it
 * always did, and v4 shows its own error screen (saving is off there).
 */
export function DesignerVersionGuard({ expected, children }: { expected: 3 | 4; children: ReactNode }) {
  const { eventId } = useEventContext();
  const location = useLocation();
  const { data, isLoading, isError } = useRsvpDesign(eventId ?? "");
  // Decided once per event: a refetch after the host's own save must not flip
  // them to another designer mid-session (e.g. a backend that does not echo
  // designerVersion yet would read a fresh v4 save as v3).
  const [stayedOn, setStayedOn] = useState<string | undefined>(undefined);
  // After a failed load the page it wraps shows its own error and Retry. Its
  // retry refetches the same query (isLoading again), and swapping in a loader
  // then would unmount that page and loop, so keep it mounted until data arrives.
  const [sawError, setSawError] = useState(false);
  // v4 decides on entry only: when the host switches event inside v4, the page
  // holds the old event until they answer its unsaved-changes dialog, and the
  // page sends them back through the dispatcher once the switch is adopted.
  const settled = !!eventId && (expected === 4 ? stayedOn !== undefined : stayedOn === eventId);

  const owner = data == null ? null : data.designerVersion === 4 ? 4 : 3;
  const keepMounted = isError || (sawError && isLoading);
  const mismatch = !settled && !isLoading && !isError && owner !== null && owner !== expected;
  const canStay = !!eventId && !isLoading && !isError && !mismatch;

  // Remembered with set-state-during-render (guarded, so it settles at once).
  if (isError && !sawError) setSawError(true);
  else if (sawError && !isError && !isLoading) setSawError(false);
  if (canStay && !settled) setStayedOn(eventId);

  if (settled || !eventId || keepMounted) return <>{children}</>;
  if (isLoading) return <PageLoader message="Opening your designer..." />;
  if (mismatch) {
    return <Navigate replace to={{ pathname: owner === 4 ? DESIGNER_V4_PATH : DESIGNER_V3_PATH, search: location.search }} />;
  }
  // A confirmed absence (null) stays where the host is: v3 as before, v4 for new events.
  return <>{children}</>;
}
