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

import { Fragment, useEffect, useState, type ReactNode } from "react";
import { Navigate, useLocation } from "react-router";
import { useEventContext } from "../../../context/EventContext";
import { useQueryClient } from "@tanstack/react-query";
import { useRsvpDesign } from "../../../api/hooks/useRsvpDesignApi";
import { DESIGNER_MISMATCH_EVENT } from "../../../utils/designerMismatch";
import { designerLink } from "../../../utils/questionsHome";
import { PageLoader } from "../../atoms/PageLoader";
import { Button } from "../../atoms/Button";
import { NoEventsState } from "../../molecules/NoEventsState";

export const DESIGNER_PATH = "/app/rsvps/designer";
export const DESIGNER_V3_PATH = "/app/rsvps/designer-v3";
export const DESIGNER_V4_PATH = "/app/rsvps/designer-v4";

type Versioned = { designerVersion?: number } | null | undefined;

/**
 * The designer an event uses. The version belongs to the event, and a saved design
 * carries the same one. An event only ever moves 3 to 4, so if either copy says 4 the
 * other is just older. Null when neither is known: never guess.
 */
export function designerFor(event: Versioned, design: Versioned): 3 | 4 | null {
  if (event?.designerVersion === 4 || design?.designerVersion === 4) return 4;
  return event || design ? 3 : null;
}

const pathFor = (designer: 3 | 4) => (designer === 4 ? DESIGNER_V4_PATH : DESIGNER_V3_PATH);

function DesignLoadError({ retrying, onRetry }: { retrying: boolean; onRetry: () => void }) {
  return (
    <div data-testid="designer-dispatch-error" role="alert" className="flex items-center justify-center py-32 px-6">
      <div className="max-w-md rounded-2xl border border-red-200 bg-white p-6 text-center shadow-lg">
        <p className="text-base font-semibold text-gray-900">We couldn&apos;t load your invitation design</p>
        <p className="mt-2 text-sm text-gray-600">Nothing has been changed. Check your connection, then retry.</p>
        <Button variant="primary" className="mt-4" onClick={onRetry} disabled={retrying}>
          {retrying ? "Retrying..." : "Retry"}
        </Button>
      </div>
    </div>
  );
}

export function RsvpDesignDispatcher() {
  const { eventId: selectedId, event: selected, events, eventsLoading, setEventId } = useEventContext();
  const qc = useQueryClient();
  const location = useLocation();
  // A link can name its event (?event=). That one opens, whatever another tab selected since.
  const params = new URLSearchParams(location.search);
  const eventId = params.get("event") ?? selectedId;
  const event = eventId === selectedId ? selected : events?.find((e) => e.id === eventId);
  const switchTo = event && eventId !== selectedId ? eventId : undefined;
  useEffect(() => { if (switchTo) setEventId(switchTo); }, [switchTo, setEventId]);
  const { data, isLoading, isError, isFetching, refetch } = useRsvpDesign(eventId ?? "");

  const retry = () => { void qc.invalidateQueries({ queryKey: ["events"] }); void refetch(); };

  if (eventsLoading) return <PageLoader message="Loading..." />;
  if (!eventId) {
    return <NoEventsState title="No Event for RSVP Design" message="Create your first event to start customising your RSVP page." />;
  }
  const designer = designerFor(event, data);
  // No design and no event record means the events list failed to load.
  // A named event that is not in the list can't be selected, so another one must not open in its place.
  if (isError || (data === null && designer === null) || (eventId !== selectedId && !event)) {
    // Never route on a failed load: a v3 event must not be sent to v4 by a guess.
    return <DesignLoadError retrying={isFetching} onRetry={retry} />;
  }
  if (isLoading || data === undefined || designer === null || switchTo) return <PageLoader message="Opening your designer..." />;

  params.delete("event");
  return <Navigate replace to={{ pathname: pathFor(designer), search: params.toString() }} />;
}

/** Stays until the host refreshes: every further save from this tab would be refused too. */
function DesignerMismatchBar({ eventId }: { eventId: string | undefined }) {
  const [mismatch, setMismatch] = useState(false);
  useEffect(() => {
    const show = () => setMismatch(true);
    window.addEventListener(DESIGNER_MISMATCH_EVENT, show);
    return () => window.removeEventListener(DESIGNER_MISMATCH_EVENT, show);
  }, []);
  if (!mismatch) return null;
  return (
    <div
      role="alert"
      data-testid="designer-mismatch"
      className="fixed inset-x-3 bottom-20 z-[80] mx-auto flex max-w-xl flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 shadow-lg md:bottom-12"
    >
      <p className="min-w-0 flex-1 basis-60">
        <b className="font-semibold">Nothing was saved.</b> This invitation now uses a different designer. Copy anything
        you still need from this screen, then refresh.
      </p>
      <Button variant="primary" onClick={() => window.location.assign(designerLink(eventId))}>Refresh</Button>
    </div>
  );
}

/**
 * Keeps an event in the designer that owns it, including when the host switches
 * event while the page is open. A failed load never redirects and never opens an
 * editor that could save over the design: v3 is held back behind Retry (it would
 * start from its empty template), v4 shows its own error screen with saving off.
 */
export function DesignerVersionGuard({ expected, children }: { expected: 3 | 4; children: ReactNode }) {
  const { eventId, event, eventsLoading } = useEventContext();
  const qc = useQueryClient();
  const location = useLocation();
  const { data, isLoading: designLoading, isError, isFetching, refetch } = useRsvpDesign(eventId ?? "");
  // With no design saved, only the event record can tell.
  const isLoading = designLoading || (data === null && !event && eventsLoading);
  // Decided once per event: a refetch after the host's own save must not flip
  // them to another designer mid-session (e.g. a backend that does not echo
  // designerVersion yet would read a fresh v4 save as v3).
  const [stayedOn, setStayedOn] = useState<string | undefined>(undefined);
  // After a failed load the v4 page shows its own error and Retry. Its
  // retry refetches the same query (isLoading again), and swapping in a loader
  // then would unmount that page and loop, so keep it mounted until data arrives.
  const [sawError, setSawError] = useState(false);
  // v4 decides on entry only: when the host switches event inside v4, the page
  // holds the old event until they answer its unsaved-changes dialog, and the
  // page sends them back through the dispatcher once the switch is adopted.
  const settled = !!eventId && (expected === 4 ? stayedOn !== undefined : stayedOn === eventId);

  const owner = designerFor(event, data);
  const keepMounted = expected === 4 && (isError || (sawError && isLoading));
  const mismatch = !settled && !isLoading && !isError && owner !== null && owner !== expected;
  const canStay = !!eventId && !isLoading && !isError && owner !== null && !mismatch;

  // Remembered with set-state-during-render (guarded, so it settles at once).
  if (isError && !sawError) setSawError(true);
  else if (sawError && !isError && !isLoading) setSawError(false);
  if (canStay && !settled) setStayedOn(eventId);

  // The v3 page loads its design once and keeps it, so without a new key a switch between two
  // cached v3 events would show, and save, the first invitation under the second event. The v4
  // page holds its own event until the host answers the unsaved-changes dialog.
  const page = <><Fragment key={expected === 3 ? eventId : undefined}>{children}</Fragment><DesignerMismatchBar key={`bar-${eventId}`} eventId={eventId} /></>;
  if (settled || !eventId || keepMounted) return page;
  if (isLoading) return <PageLoader message="Opening your designer..." />;
  // Neither the event nor a design is known: never guess which editor it needs.
  if (isError || owner === null) return <DesignLoadError retrying={isFetching} onRetry={() => { void qc.invalidateQueries({ queryKey: ["events"] }); void refetch(); }} />;
  if (mismatch) {
    return <Navigate replace to={{ pathname: pathFor(owner), search: location.search }} />;
  }
  return page;
}
