// src/utils/weeksToEvent.ts
//
// How far away the active event is, as a coarse bucket attached to every
// analytics event, so usage can be read by stage of planning ("which modules
// matter in the last month").
//
// Pure (no window, no app imports) so a Playwright spec can test the edges in Node.

export type WeeksToEventBucket = "over_26" | "13_26" | "5_12" | "1_4" | "event_week" | "after";

const DAY_MS = 86_400_000;

/**
 * Whole calendar days from `now` to the event date. Same convention as
 * daysUntilEvent in eventUtils.ts: only the YYYY-MM-DD part of the API value is
 * used, anchored to UTC midnight, and "today" is the user's local calendar day
 * anchored the same way, so a GMT+8 browser does not land a day early.
 */
function daysUntil(eventDate: string, now: Date): number | null {
  const target = new Date(`${eventDate.slice(0, 10)}T00:00:00Z`).getTime();
  if (Number.isNaN(target)) return null;
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target - today) / DAY_MS);
}

/**
 * Bucket for an event on `eventDate` as seen on `now`.
 *
 * - `event_week`: 0 to 6 days to go, the day itself included
 * - `1_4`, `5_12`, `13_26`: whole weeks to go (7–34, 35–90, 91–188 days)
 * - `over_26`: 27 weeks or more (189 days or more)
 * - `after`: the event date has passed
 *
 * Undefined when there is no date or it cannot be read.
 */
export function weeksToEventBucket(
  eventDate: string | null | undefined,
  now: Date = new Date(),
): WeeksToEventBucket | undefined {
  if (!eventDate) return undefined;
  const days = daysUntil(eventDate, now);
  if (days === null) return undefined;
  if (days < 0) return "after";
  const weeks = Math.floor(days / 7);
  if (weeks === 0) return "event_week";
  if (weeks <= 4) return "1_4";
  if (weeks <= 12) return "5_12";
  if (weeks <= 26) return "13_26";
  return "over_26";
}
