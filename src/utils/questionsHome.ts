// Where an event's RSVP questions are managed. On the new designer (4) they live
// in the designer's Questions tool; on the old one (3) they keep their own page.
import type { Event } from "../api/hooks/useEventsApi";
import type { FormFieldConfig } from "../api/hooks/useFormFieldsApi";

/**
 * The designer opened for one event. The selected event is shared by every tab, so a link that only
 * said "the designer" could open another event picked in a second tab.
 */
export function designerLink(eventId: string | undefined, tool: Record<string, string> = {}): string {
  const query = new URLSearchParams({ ...(eventId ? { event: eventId } : {}), ...tool }).toString();
  return `/app/rsvps/designer${query ? `?${query}` : ""}`;
}
export const designerQuestions = (eventId: string | undefined) => designerLink(eventId, { tool: "questions" });
export const designerBuiltIn = (eventId: string | undefined) => designerLink(eventId, { tool: "questions", show: "built-in" });

export function questionsInDesigner(event: Pick<Event, "designerVersion"> | null | undefined): boolean {
  return event?.designerVersion === 4;
}

/** One line about the host's own questions, or null when there are none. */
export function questionsLine(fields: FormFieldConfig[]): string | null {
  const kept = fields.filter((f) => !f.isDeleted);
  const active = kept.filter((f) => f.isActive !== false);
  const hidden = kept.length - active.length;
  if (!kept.length) return null;
  const required = active.filter((f) => f.isRequired).length;
  return [
    `${active.length} active ${active.length === 1 ? "question" : "questions"}`,
    required ? `${required} required` : "",
    hidden ? `${hidden} hidden` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
