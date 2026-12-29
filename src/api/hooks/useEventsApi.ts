import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import client from "../client";
import { EventsEndpoints } from "../endpoints";
import type { FormFieldConfig } from "./useFormFieldsApi";
import type { ApiEvent } from "../../types/event";
import type { ApiResponse } from "../../types/api";
import { TYPE_KEY_MAP } from "../../utils/eventUtils";
import { trackEvent } from "../../utils/analytics";
import { trackAction } from "../../utils/analytics";

// --- App-facing Event model ---
export interface Event {
  id: string;
  title: string;
  date: string;
  time?: string;
  noOfTable?: number;
  description?: string;
  location?: string;
  slug?: string;
  eventCode?: string;
  rsvpDueDate?: string | null;
  isExpired?: boolean;
  guestDataPurgedAt?: string | null;
  /** Which RSVP designer the event uses. Anything the server does not call 4 is the old one. */
  designerVersion?: 3 | 4;
  /** GUID of the owning user, used by admins to tell whose event this is. */
  ownerGuid?: string;
  raw?: ApiEvent;
}

function toEvent(e: ApiEvent): Event {
  return {
    id: e.eventGuid.toString(),
    title: e.eventName,
    date: e.eventDate,
    time: e.eventTime,
    noOfTable: e.noOfTable,
    description: e.eventDescription,
    location: e.eventLocation,
    slug: e.slug,
    eventCode: e.eventCode,
    rsvpDueDate: e.rsvpDueDate,
    isExpired: e.isExpired,
    guestDataPurgedAt: e.guestDataPurgedAt,
    designerVersion: e.designerVersion === 4 ? 4 : 3,
    ownerGuid: e.userGuid,
    raw: e,
  };
}

/**
 * Get all events
 */
export function useEventsApi(includeDeleted = false, opts?: { enabled?: boolean }) {
  return useQuery<Event[]>({
    // include includeDeleted in the cache key so toggling updates cache correctly
    queryKey: ["events", includeDeleted],
    enabled: opts?.enabled ?? true,
    queryFn: async () => {
      const res = await client.get<ApiResponse<ApiEvent[]>>(EventsEndpoints.allByUser);
      const items = Array.isArray(res.data?.data) ? res.data.data : [];
      if (includeDeleted) return items.map(toEvent);
      // Filter out deleted events (backend marks deactivated events with isDeleted = true)
      const active = items.filter((e) => !e.isDeleted);
      return active.map(toEvent);
    },
  });
}

/**
 * Get single event
 */
export function useEventApi(id: string, opts?: { enabled?: boolean }) {
  return useQuery<Event>({
    queryKey: ["event", id],
    enabled: opts?.enabled ?? Boolean(id),
    queryFn: async () => {
      const res = await client.get<ApiResponse<ApiEvent>>(
        EventsEndpoints.byId(id)
      );
      const item = res.data?.data;
      if (!item) throw new Error("Event not found");
      return toEvent(item);
    },
  });
}

/**
 * The new event's GUID out of a Create response. The backend answers
 * ApiResponse<Guid>, so `data` is the bare GUID string; an event object is
 * accepted too in case the shape ever widens. Undefined when it cannot be read,
 * so a caller never selects a guess.
 */
export function createdEventGuid(res: unknown): string | undefined {
  const data = (res as { data?: unknown } | null | undefined)?.data;
  if (typeof data === "string" && data.trim()) return data.trim();
  const obj = data as { eventGuid?: unknown } | null | undefined;
  if (obj && typeof obj.eventGuid === "string" && obj.eventGuid) return obj.eventGuid;
  return undefined;
}

/**
 * Create event
 */
export function useCreateEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: {
      name: string;
      date: string;
      time: string;
      description: string;
      location: string;
      userGuid: string;
      noOfTable: string;
      rsvpDueDate?: string | null;
    }) => {
      const res = await client.post(EventsEndpoints.create, data);
      return res.data;
    },
    onSuccess: () => {
      trackEvent("event_created");
      trackAction("events", "created");
      // Returned so mutateAsync resolves only after the events list has been
      // refetched. The caller selects the new GUID next, and EventContext
      // clears a selected id that is missing from the list it holds.
      return qc.invalidateQueries({ queryKey: ["events"] });
    },
  });
}

/**
 * Update event (no ID in endpoint, so send in body)
 */
export function useUpdateEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: {
      eventGuid: string;
      name: string;
      date: string;
      description: string;
      location: string;
      time: string;
      userGuid: string;
      noOfTable: number;
      rsvpDueDate?: string | null;
    }) => {
      const res = await client.post(EventsEndpoints.update, data);
      return res.data;
    },
    onSuccess: (_data, variables) => {
      trackAction("events", "updated");
      qc.invalidateQueries({ queryKey: ["events"] });
      qc.invalidateQueries({ queryKey: ["event", variables.eventGuid] });
    },
  });
}

/**
 * Delete event (uses plural /events/{id})
 */
// export function useDeleteEvent() {
//   const qc = useQueryClient();
//   return useMutation({
//     mutationFn: async (id: string) => {
//       const res = await client.delete(EventsEndpoints.delete(id));
//       return res.data;
//     },
//     onSuccess: () => {
//       qc.invalidateQueries({ queryKey: ["events"] });
//     },
//   });
// }

/** Activate event */
export function useActivateEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      // Most backends expect POST for activate/deactivate
      // If your API needs a body, send { eventID: id } instead of {}
      const res = await client.put(EventsEndpoints.activateEvent(id));
      return res.data;
    },
    onSuccess: () => {
      trackAction("events", "activated");
      qc.invalidateQueries({ queryKey: ["events"] });
    },
  });
}

/** Deactivate event */
export function useDeactivateEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await client.put(EventsEndpoints.deactivateEvent(id));
      return res.data;
    },
    onSuccess: () => {
      trackAction("events", "deactivated");
      qc.invalidateQueries({ queryKey: ["events"] });
    },
  });
}

/** Update event slug */
export function useUpdateEventSlug() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: { eventGuid: string; slug: string }) => {
      const res = await client.put(EventsEndpoints.updateSlug, data);
      return res.data;
    },
    onSuccess: (_data, variables) => {
      trackAction("events", "slug_updated");
      qc.invalidateQueries({ queryKey: ["events"] });
      qc.invalidateQueries({ queryKey: ["event", variables.eventGuid] });
    },
  });
}

/** Fetch internal RSVP template (event + questions, no design) for a given event GUID. */
export function useEventRsvpInternal(eventId?: string) {
  return useQuery<FormFieldConfig[]>({
    queryKey: ["eventRsvpInternal", eventId],
    enabled: !!eventId,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const res = await client.get(EventsEndpoints.eventRsvpInternal(eventId!));
      const data = res.data?.data ?? res.data;
      const questions: any[] = data?.questions ?? [];
      return questions.map((q: any) => ({
        questionId: String(q.questionId ?? q.id ?? ""),
        id: String(q.questionId ?? q.id ?? ""),
        // The Guid, never the int eventId beside it; see useFormFieldsApi.
        eventGuid: q.eventGuid,
        label: q.label ?? q.text ?? q.name ?? "",
        name: q.name ?? (q.label ?? q.text ?? "").toLowerCase().replace(/\s+/g, "_"),
        text: q.text ?? q.label ?? "",
        isRequired: q.isRequired ?? q.required ?? false,
        type: typeof q.type === "number" ? q.type : undefined,
        typeKey: typeof q.type === "number" ? TYPE_KEY_MAP[q.type] : (q.typeKey ?? q.type),
        options: Array.isArray(q.options) ? q.options : typeof q.options === "string" ? q.options.split(",").map((s: string) => s.trim()).filter(Boolean) : undefined,
        order: q.order ?? 0,
      } as FormFieldConfig));
    },
  });
}