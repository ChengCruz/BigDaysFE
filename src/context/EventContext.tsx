// src/context/EventContext.tsx
import { createContext, useContext, useState, useEffect, useMemo, type ReactNode } from "react";
import { useEventsApi, useEventApi, type Event } from "../api/hooks/useEventsApi";
import { AuthContext } from "./AuthProvider";
import { crewEventGuidStore } from "../utils/tokenStore";
import { isDemoActive } from "../demo";
import { setAnalyticsEventDate } from "../utils/analytics";

interface EventContextValue {
  eventId?: string;
  event?: Event;
  events?: Event[];
  eventsLoading: boolean;
  mustChooseEvent: boolean;
  setEventId: (id: string) => void;
}

const EventContext = createContext<EventContextValue>({
  eventId: undefined,
  event: undefined,
  events: [],
  eventsLoading: false,
  mustChooseEvent: false,
  setEventId: () => {},
});

export function EventProvider({ children }: { children: ReactNode }) {
  // Consume AuthContext so this provider re-renders whenever the auth state
  // changes (e.g. after login/token-refresh), which re-enables the events query.
  const { userGuid, userRole, loading: authLoading } = useContext(AuthContext);
  const isAuthenticated = !!userGuid;
  const isCrew = userRole === 6;

  // Crew users are scoped to a single event set at login, so skip the admin
  // events-list endpoint entirely and use the guid stored in sessionStorage.
  const crewEventGuid = isCrew ? (crewEventGuidStore.get() ?? undefined) : undefined;

  // Demo mode has no user, so the query would stay disabled and every page would
  // sit on "no event". Enabling it lets the demo adapter answer with the sample
  // event, after which everything downstream works unmodified: autoSelectedId
  // picks it, `event` resolves from the list, and mustChooseEvent stays false
  // because it still requires isAuthenticated. See src/demo/README.md.
  const { data: events, isLoading: eventsLoading } = useEventsApi(false, {
    enabled: (isAuthenticated || isDemoActive()) && !isCrew,
  });

  const [eventId, _setEventId] = useState<string | undefined>(
    () => isCrew ? crewEventGuid : (localStorage.getItem("eventId") || undefined)
  );

  // Clear stale eventId if events loaded and it doesn't match any known event
  useEffect(() => {
    if (isCrew) return;
    if (!eventsLoading && events && eventId) {
      const stillExists = events.some((e: Event) => e.id === eventId);
      if (!stillExists) {
        localStorage.removeItem("eventId");
        _setEventId(undefined);
      }
    }
  }, [isCrew, eventsLoading, events, eventId]);

  // Synchronously resolve the best event when none is stored (e.g. after login).
  // Using useMemo means effectiveEventId is available on the same render that
  // events finish loading, with no flash of "no event" or selector modal.
  const autoSelectedId = useMemo((): string | undefined => {
    if (isCrew) return undefined;
    if (eventId || eventsLoading || !events || events.length === 0) return undefined;
    const now = Date.now();
    const upcoming = events
      .filter(ev => new Date(ev.date).getTime() >= now)
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    return (upcoming[0] ?? events[0])?.id;
  }, [isCrew, eventId, eventsLoading, events]);

  // Persist the auto-selected event to localStorage + state
  useEffect(() => {
    if (!autoSelectedId) return;
    localStorage.setItem("eventId", autoSelectedId);
    _setEventId(autoSelectedId);
  }, [autoSelectedId]);

  // Use the auto-selected id immediately (before the effect persists it)
  const effectiveEventId = isCrew ? crewEventGuid : (eventId ?? autoSelectedId);

  // True only when a non-crew user is fully loaded but has no selectable event.
  const mustChooseEvent = !isCrew && !authLoading && isAuthenticated && !eventsLoading && !effectiveEventId;

  const setEventId = (id: string) => {
    if (isCrew) return;
    localStorage.setItem("eventId", id);
    _setEventId(id);
  };

  // For crew, fetch the single event directly instead of searching the list.
  const { data: crewEvent } = useEventApi(crewEventGuid ?? "", { enabled: isCrew && !!crewEventGuid });
  const event = isCrew ? crewEvent : events?.find((e: Event) => e.id === effectiveEventId);

  // Every analytics event says how far away the active event is (weeks_to_event).
  const eventDate = event?.date;
  useEffect(() => {
    setAnalyticsEventDate(eventDate);
  }, [eventDate]);

  return (
    <EventContext.Provider
      value={{
        eventId: effectiveEventId,
        event,
        events,
        eventsLoading,
        mustChooseEvent,
        setEventId,
      }}
    >
      {children}
    </EventContext.Provider>
  );
}

export function useEventContext() {
  return useContext(EventContext);
}
