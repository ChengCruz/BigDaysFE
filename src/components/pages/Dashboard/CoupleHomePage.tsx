// src/components/pages/Dashboard/CoupleHomePage.tsx
//
// Couple-mode Home: the couple's own day, the one thing to do next, then the
// invitation and seating plan as doorways into the real features.
//
// Progress and replies come from GET /Dashboard/summary, as on the planner
// overview. The checklist, seating and invitation cards read the same cached
// queries as their own pages, so each loads, fails and retries on its own and
// a change made there shows here without waiting for the summary's 60s cache.
//
// ── Counting rules: party, exactly as the backend counts ──────────────────
// Every number in `tableStats` is a ROW count, and one Guest row is one RSVP
// *party*, not one person (docs/COUPLE_MODE.md → "The Guest / RSVP model").
// So this page speaks in parties and never converts to head count client-side:
//
//   tableStats.assignedGuests    parties that have a table
//   tableStats.unassignedGuests  parties still needing one
//   assigned + unassigned        every party on the list
//
// The one genuine head count on the page is `rsvpStats.totalGuestsConfirmed`,
// which the backend computes as SUM(NoOfPax) over confirmed RSVPs
// (DashboardHandler.BuildRsvpStats). That one is labelled "people"; nothing
// else is.
//
// Declines never reach the seat pool: a decline has an RSVP but NO Guest row
// (utils/guestSummary.ts), so `assignedGuests + unassignedGuests` is already
// "parties that are coming" plus any the host added by hand. No client-side
// filtering is needed, and none is attempted.
//
// `tableStats.occupiedSeats` is deliberately unused. The backend assigns it
// `= assignedGuests` (DashboardHandler.cs:199, comment "Assuming 1 guest = 1
// seat"), so it is a party count wearing a seat label; pairing it with
// `totalSeats` in one ratio would mix units and under-report. The seating
// meter below is parties/parties instead, which is unit-clean and needs
// nothing from the backend.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import {
  ArrowRightIcon,
  CalendarIcon,
  CheckCircleIcon,
  ClockIcon,
  CurrencyDollarIcon,
  ExclamationIcon,
  LocationMarkerIcon,
  MailIcon,
  QrcodeIcon,
  SparklesIcon,
  TableIcon,
} from "@heroicons/react/solid";

import { PageLoader } from "../../atoms/PageLoader";
import { ErrorState } from "../../atoms/ErrorState";
import { StatsCard } from "../../atoms/StatsCard";
import { Button } from "../../atoms/Button";
import { BrandWordmark } from "../../atoms/BrandWordmark";
import { NoEventsState } from "../../molecules/NoEventsState";
import { ChecklistPanel, ProgressBar, checklistProgress } from "../../molecules/ChecklistPanel";
import { InvitationCard, SeatingCard } from "./ProjectCards";

import { useEventContext } from "../../../context/EventContext";
import { useDashboardApi } from "../../../api/hooks/useDashboardApi";
import { useRsvpDesign } from "../../../api/hooks/useRsvpDesignApi";
import { useChecklistApi } from "../../../api/hooks/useChecklistApi";
import { useSeatingSummary } from "../../../api/hooks/useSeatingSummary";
import { isDemoActive } from "../../../demo";
import type { DashboardSummary } from "../../../types/dashboard";
import { trackEvent } from "../../../utils/analytics";
import {
  formatEventDate,
  formatEventTime,
  daysUntilEvent,
  countdownToEvent,
} from "../../../utils/eventUtils";
import {
  ALMOST_THERE_MSGS,
  ALMOST_THERE_DAYS,
  FAR_MSGS,
  randomMsg,
} from "../../../utils/countdownMessages";

/** Relative time for the activity feed. Mirrors MemberDashboardPage. */
function formatRelativeTime(timestamp: string): string {
  const now = new Date();
  const then = new Date(timestamp.endsWith("Z") ? timestamp : `${timestamp}Z`);
  const mins = Math.floor((now.getTime() - then.getTime()) / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours > 1 ? "s" : ""} ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return then.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** The single next action, plus the optional progress meter that belongs to it. */
interface NextAction {
  /**
   * Stable analytics id for which rung of the ladder this is. Separate from
   * `title`, which is prose and interpolates live counts ("3 parties still
   * need a seat"), so it would be a different string every week and could
   * never be grouped in a report. Never reuse a key for a different rung.
   */
  key: string;
  tone: "primary" | "amber" | "calm";
  Icon: React.FC<React.SVGProps<SVGSVGElement>>;
  title: string;
  body: string;
  /** `to` is an in-app route; `href` is an external link opened in a new tab. */
  cta?: { label: string; to?: string; href?: string };
  /** A second, quieter action next to the CTA (e.g. copy the guest link). */
  copyText?: { label: string; text: string };
  /** Parties seated / parties total; only set when the action is seating. */
  meter?: { done: number; total: number; caption: string };
  /** A piece of data this card needs could not be loaded; offers a retry for just that piece. */
  retry?: { message: string; run: () => void };
  /** Still working out which card this is; shown quietly and not counted as a view. */
  pending?: boolean;
}

/**
 * What we know about the invitation design. Four real answers plus "unknown":
 * a failed or unfinished request is never read as "no design".
 */
type DesignState = "loading" | "unknown" | "none" | "draft" | "published" | "present";

const toneClasses: Record<NextAction["tone"], { card: string; chip: string; cta: string }> = {
  primary: {
    card: "border border-primary/15 bg-white text-text shadow-sm",
    chip: "bg-primary/12 text-primary",
    cta: "border-button bg-button text-white hover:brightness-110",
  },
  amber: {
    card: "border border-amber-500/25 bg-amber-50 text-text shadow-sm",
    chip: "bg-amber-500/15 text-amber-600",
    cta: "border-amber-700 bg-amber-700 text-white hover:brightness-110",
  },
  calm: {
    card: "border border-primary/10 bg-accent/40 text-text",
    chip: "bg-sect-home/15 text-sect-home",
    cta: "border-button/30 bg-white text-button hover:border-button",
  },
};

/** One section failed to load: say so where it would be, with its own Retry. */
function SectionRetry({ message, onRetry }: { message: ReactNode; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-50 px-4 py-4 text-text"
    >
      <p className="text-[14px] font-semibold">{message}</p>
      <Button variant="secondary" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}

const sectionHeading = "font-display text-xl text-text sm:text-2xl";

/** The designer always opens in its own tab; everything else stays in the app. */
const DESIGNER_PATH = "/app/rsvps/designer";

/** The one thing to do next. */
function NextActionCard({ next, navigate }: { next: NextAction; navigate: (to: string) => void }) {
  const [copied, setCopied] = useState(false);

  return (
        <div className={`flex items-start gap-3 rounded-2xl px-4 py-4 ${toneClasses[next.tone].card}`}>
          <span
            className={`grid h-10 w-10 flex-shrink-0 place-items-center rounded-xl ${toneClasses[next.tone].chip}`}
          >
            <next.Icon className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-bold">{next.title}</p>
            <p className="text-[13px] text-text/65">{next.body}</p>

            {next.meter && next.meter.total > 0 && (
              <div className="mt-3">
                <div className="h-2 w-full overflow-hidden rounded-full bg-primary/10">
                  <div
                    className="h-full rounded-full bg-sect-seating transition-all"
                    style={{ width: `${Math.round((next.meter.done / next.meter.total) * 100)}%` }}
                  />
                </div>
                <p className="mt-1.5 text-[12px] text-text/55">{next.meter.caption}</p>
              </div>
            )}

            {(next.cta || next.copyText) && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {next.cta?.to && (
                  <button
                    type="button"
                    onClick={() => {
                      trackEvent("couple_next_action_click", { step: next.key });
                      if (next.cta!.to === DESIGNER_PATH)
                        window.open(DESIGNER_PATH, "_blank", "noopener,noreferrer");
                      else navigate(next.cta!.to!);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-4 py-2.5 text-[13px] font-semibold transition ${toneClasses[next.tone].cta}`}
                  >
                    {next.cta.label}
                    <ArrowRightIcon className="h-3.5 w-3.5" />
                  </button>
                )}
                {next.cta?.href && (
                  // A plain link, so a pop-up blocker cannot swallow it and
                  // nothing opens until the host chooses to.
                  <a
                    href={next.cta.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => trackEvent("couple_next_action_click", { step: next.key })}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-4 py-2.5 text-[13px] font-semibold transition ${toneClasses[next.tone].cta}`}
                  >
                    {next.cta.label}
                    <ArrowRightIcon className="h-3.5 w-3.5" />
                    <span className="sr-only">(opens in a new tab)</span>
                  </a>
                )}
                {next.copyText && (
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard
                        ?.writeText(next.copyText!.text)
                        .then(() => {
                          setCopied(true);
                          window.setTimeout(() => setCopied(false), 2500);
                        })
                        .catch(() => setCopied(false));
                    }}
                    className="inline-flex items-center rounded-full px-2.5 py-1.5 text-xs font-semibold text-text/60 underline-offset-2 hover:text-text hover:underline"
                  >
                    {copied ? "Link copied" : next.copyText.label}
                  </button>
                )}
              </div>
            )}
            {next.copyText && (
              <p className="mt-2 break-all text-[11.5px] text-text/45">{next.copyText.text}</p>
            )}

            {next.retry && (
              <p className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-text/55" role="status">
                {next.retry.message}
                <button
                  type="button"
                  onClick={next.retry.run}
                  className="rounded-full border border-primary/25 px-2.5 py-1 text-[11.5px] font-semibold text-primary hover:border-primary"
                >
                  Retry
                </button>
              </p>
            )}
          </div>
        </div>
  );
}

/** Replies, people, seating and budget, each a link into its section. */
function Glance({ dashboard }: { dashboard: DashboardSummary }) {
  const { rsvpStats: r, tableStats: t, budgetStats: b } = dashboard;
  const link =
    "rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-button/50 focus-visible:ring-offset-2";

  // Replies and parties are row counts; "people coming" is the backend's own
  // SUM(NoOfPax). Labelled separately on purpose (docs/COUPLE_MODE.md, open
  // question 1). `unassignedGuests` is a guest-row count, hence "parties".
  return (
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      <Link to="/app/guests" className={link}>
        <StatsCard
          label="Replied"
          value={`${r.comingCount + r.notComingCount}/${r.totalRsvpsReceived}`}
          hint={`${r.notComingCount} can’t make it`}
          variant="primary"
          size="sm"
        />
      </Link>
      <Link to="/app/guests" className={link}>
        <StatsCard
          label="People coming"
          value={r.totalGuestsConfirmed}
          hint={`from ${r.comingCount} ${plural(r.comingCount, "reply", "replies")}`}
          variant="success"
          size="sm"
        />
      </Link>
      <Link to="/app/tables/v3" className={link}>
        <StatsCard
          label="No table yet"
          value={t.unassignedGuests}
          hint={plural(t.unassignedGuests, "party", "parties")}
          variant={t.unassignedGuests > 0 ? "warning" : "success"}
          size="sm"
        />
      </Link>
      <Link to="/app/budget" className={link}>
        <StatsCard
          label="Budget"
          value={b.totalBudget > 0 ? `${b.spentPercentage}%` : "Not set"}
          hint={b.totalBudget > 0 ? "spent so far" : "Set one up"}
          variant={b.status === "over_budget" ? "warning" : "accent"}
          size="sm"
        />
      </Link>
    </div>
  );
}

/** The last few things that happened, from the dashboard summary. */
function Lately({ dashboard }: { dashboard: DashboardSummary }) {
  return (
      <div className="overflow-hidden rounded-2xl border border-primary/10 bg-white">
        <div className="border-b border-primary/10 px-4 py-3">
          <h2 className="font-display text-lg text-text">Lately</h2>
          <p className="text-[12.5px] text-text/55">The last few things that happened</p>
        </div>
        {dashboard.recentActivity.length > 0 ? (
          <ul className="max-h-[380px] divide-y divide-primary/10 overflow-y-auto">
            {dashboard.recentActivity.map((a, i) => (
              <li key={i} className="flex items-start gap-3 px-4 py-3">
                <span className="grid h-9 w-9 flex-shrink-0 place-items-center rounded-xl bg-accent">
                  <span className="text-base">{a.icon}</span>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13.5px] text-text">{a.description}</span>
                  {a.details && (
                    <span className="block text-[12px] text-text/55">{a.details}</span>
                  )}
                </span>
                <span className="flex-shrink-0 text-[11.5px] text-text/45">
                  {formatRelativeTime(a.timestamp)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
            <span className="grid h-14 w-14 place-items-center rounded-2xl bg-sect-home/12">
              <ExclamationIcon className="h-7 w-7 text-sect-home" />
            </span>
            <p className="font-semibold text-text">Nothing yet</p>
            <p className="max-w-[34ch] text-[13px] text-text/55">
              Replies and updates will show up here as they come in.
            </p>
          </div>
        )}
      </div>
  );
}

export default function CoupleHomePage() {
  const navigate = useNavigate();
  const { eventId, eventsLoading, event } = useEventContext()!;
  const { data: dashboard, isLoading, isError, refetch: refetchDashboard } = useDashboardApi(eventId || "");

  // A minute tick drives both the countdown tiles and the overnight rollover of
  // `days`. Both are read fresh on every render rather than memoised, so the
  // tick is the only thing they need, since memoising on eventDate alone would have
  // frozen them for as long as the page stayed open.
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 60_000);
    return () => clearInterval(id);
  }, []);

  // The hero reads from the dashboard when it has loaded, and from the event the
  // context already holds when it has not, so a failed dashboard still shows
  // which wedding this is instead of replacing the whole page with an error.
  const hero = dashboard?.eventStats
    ? dashboard.eventStats
    : event
      ? {
          eventName: event.title,
          eventDate: event.date,
          eventTime: event.time ?? "",
          eventLocation: event.location ?? "",
        }
      : undefined;
  const eventDate = hero?.eventDate;
  const eventTime = hero?.eventTime;

  // Whole calendar days, for the next-action ladder below. Slices YYYY-MM-DD and
  // anchors to UTC midnight; parsing the raw API string lands a day early in
  // GMT+8 (see eventUtils.ts:6-11).
  const days = daysUntilEvent(eventDate);

  // The display countdown, which counts to the ceremony time rather than to
  // midnight. It can read one day lower than `days` late in the evening; that
  // is correct, and why the ladder does not use it.
  const countdown = countdownToEvent(eventDate, eventTime);

  // Picked once per mount so the line doesn't reshuffle on every tick.
  const almostMsg = useMemo(() => randomMsg(ALMOST_THERE_MSGS), []);
  const farMsg = useMemo(() => randomMsg(FAR_MSGS), []);

  const { data: checklistItems } = useChecklistApi(eventId);
  const journey = checklistProgress(
    Array.isArray(checklistItems) ? checklistItems : undefined,
    dashboard?.checklistStats
  );
  const { summary: seating } = useSeatingSummary(eventId);
  const overTables = seating?.overCapacity;

  // The invitation card always shows the design's status, but the next-action
  // card only acts on it while nobody has replied and the day is still ahead.
  // The demo has no saved design to ask for.
  const demo = isDemoActive();
  const needsDesign =
    !!dashboard && dashboard.rsvpStats.totalRsvpsReceived === 0 && (days === null || days > 0);
  const designQuery = useRsvpDesign(eventId && !demo ? eventId : "");
  const designState: DesignState = !needsDesign
    ? "unknown"
    : designQuery.isError
      ? "unknown"
      : designQuery.isLoading || designQuery.data === undefined
        ? "loading"
        : designQuery.data === null
          ? "none"
          : designQuery.data.isPublished === true
            ? "published"
            : designQuery.data.isPublished === false
              ? "draft"
              : "present";
  const designRetry = designQuery.refetch;
  const slug = (event?.slug ?? "").trim();
  const guestLink = slug ? `${window.location.origin}/rsvp/${encodeURIComponent(slug)}` : null;

  const next = useMemo<NextAction | null>(() => {
    if (!dashboard) return null;
    const { rsvpStats: r, tableStats: t, budgetStats: b } = dashboard;

    const parties = t.assignedGuests + t.unassignedGuests;
    const seatingMeter = {
      done: t.assignedGuests,
      total: parties,
      caption: `${t.assignedGuests} of ${parties} ${plural(parties, "party", "parties")} seated`,
    };

    if (days !== null && days < 0)
      return {
        key: "day_passed",
        tone: "calm",
        Icon: SparklesIcon,
        title: "Your big day has passed",
        body: "The celebration is over but your story together goes on. Everything here stays available.",
        cta: { label: "Review attendance", to: "/app/checkin" },
      };

    if (days === 0)
      return {
        key: "today",
        tone: "primary",
        Icon: QrcodeIcon,
        title: "It's today 💍",
        body: "Open check-in and start scanning passes as everyone arrives.",
        cta: { label: "Open check-in", to: "/app/checkin" },
      };

    if (r.totalRsvpsReceived === 0) {
      // Nobody has replied. What to suggest depends on the invitation itself,
      // and only on what the server has actually told us about it.
      const base = { tone: "primary" as const, Icon: MailIcon };
      if (designState === "loading")
        return {
          ...base,
          key: "invite_pending",
          pending: true,
          title: "Invite your first guests",
          body: "Checking your invitation…",
        };
      if (designState === "none")
        return {
          ...base,
          key: "create_invitation",
          title: "Invite your first guests",
          body: "Nobody has replied yet. Design your invitation first, then share the link.",
          cta: { label: "Create invitation", to: "/app/rsvps/designer" },
        };
      if (designState === "draft")
        return {
          ...base,
          key: "continue_invitation",
          title: "Finish your invitation",
          body: "You have a saved draft. Pick up where you left off, then publish when you are ready.",
          cta: { label: "Continue editing", to: "/app/rsvps/designer" },
        };
      if (designState === "published")
        return guestLink
          ? {
              ...base,
              key: "share_invitation",
              title: "Your invitation is ready to share",
              body: "Nobody has replied yet. Send this link to your guests yourself; replies will show up here.",
              cta: { label: "View guest link", href: guestLink },
              copyText: { label: "Copy link", text: guestLink },
            }
          : {
              ...base,
              key: "open_designer",
              title: "Your invitation is ready to share",
              body: "Nobody has replied yet. Open the designer to find your guest link.",
              cta: { label: "Open designer", to: "/app/rsvps/designer" },
            };
      if (designState === "present")
        return {
          ...base,
          key: "open_designer",
          title: "Invite your first guests",
          body: "Nobody has replied yet. Open your invitation to review it and find your guest link.",
          cta: { label: "Open designer", to: "/app/rsvps/designer" },
        };
      // Unknown: the design could not be checked. Offer the usual way in and a
      // retry for that one piece; never guess "no design" and never show 0.
      return {
        ...base,
        key: "invite_first_guests",
        title: "Invite your first guests",
        body: "Nobody has replied yet. Add your guest list and share the invitation link.",
        cta: { label: "Start inviting", to: "/app/guests" },
        retry: designQuery.isError
          ? { message: "We couldn’t check your invitation.", run: () => void designRetry() }
          : undefined,
      };
    }

    if (t.totalTables === 0 && parties > 0)
      return {
        key: "add_first_table",
        tone: "primary",
        Icon: TableIcon,
        title: "Add your first table",
        body:
          r.comingCount > 0
            ? `${parties} ${plural(parties, "party has", "parties have")} said yes, but there is nowhere to seat them yet.`
            : `${parties} ${plural(parties, "party is", "parties are")} on your list, but there is nowhere to seat them yet.`,
        cta: { label: "Add a table", to: "/app/tables/v3" },
      };

    if (overTables && overTables.length > 0) {
      // Never blocked, only pointed out: over-capacity is allowed everywhere.
      const [first] = overTables;
      return {
        key: "over_capacity",
        tone: "amber",
        Icon: ExclamationIcon,
        title:
          overTables.length === 1
            ? `${first.name} is over capacity`
            : `${overTables.length} tables are over capacity`,
        body: `${first.name} needs ${first.taken} seats and has ${first.capacity}. Move a party, or add seats if there is room.`,
        cta: { label: "Review seating", to: "/app/tables/v3" },
        meter: parties > 0 ? seatingMeter : undefined,
      };
    }

    if (t.unassignedGuests > 0)
      return {
        key: "seat_parties",
        tone: "primary",
        Icon: TableIcon,
        title: `${t.unassignedGuests} ${plural(t.unassignedGuests, "party", "parties")} still ${plural(t.unassignedGuests, "needs", "need")} a seat`,
        body: "A party always sits together, so each one takes a whole group of seats.",
        cta: { label: "Sort the seating", to: "/app/tables/v3" },
        meter: seatingMeter,
      };

    if (r.pendingCount > 0)
      return {
        key: "chase_rsvps",
        tone: "amber",
        Icon: MailIcon,
        title: `${r.pendingCount} ${plural(r.pendingCount, "invite is", "invites are")} still waiting on a reply`,
        body: "A gentle nudge usually does it. You can see who hasn't answered on your guest list.",
        cta: { label: "See who's pending", to: "/app/guests" },
      };

    if (b.status === "over_budget")
      return {
        key: "over_budget",
        tone: "amber",
        Icon: CurrencyDollarIcon,
        title: "You're over budget",
        body: `Spending is at ${b.spentPercentage}% of what you set aside. Worth a look before the next payment.`,
        cta: { label: "Check the money", to: "/app/budget" },
      };

    return {
      key: "on_track",
      tone: "calm",
      Icon: CheckCircleIcon,
      title: "Everything's on track",
      body: "Replies are in, everyone has a seat and the money is under control. Enjoy the wait.",
      meter: parties > 0 ? seatingMeter : undefined,
    };
  }, [dashboard, days, designState, guestLink, designQuery.isError, designRetry, overTables]);

  // ─── Is the next-action card actually earning its place? ───────────────────
  //
  // The card is the whole premise of couple-mode Home: one answer to "what do
  // we do next?" instead of six equal panels. Whether that premise holds is a
  // measurable question, and these two events are what make it measurable:
  //
  //   shown / click            per key -- which rungs get acted on, and which
  //                            are read and ignored. A rung with traffic and no
  //                            clicks is wrong prose or a wrong priority.
  //   click -> the matching    whether the click finished the job. Chain to
  //   feature_used action      feature_used in a GA funnel; see
  //                            docs/ANALYTICS_GA4.md.
  //
  // Keyed on `next.key`, not on `next`: the minute tick rebuilds the object
  // every 60s and the counts inside the title move whenever data changes, so
  // depending on the object would re-fire this all afternoon and turn one
  // sitting into dozens of impressions. The rung itself changing is the event.
  useEffect(() => {
    if (next && !next.pending) trackEvent("couple_next_action_shown", { step: next.key });
    // Depending on `next` is exactly what must not happen here; see above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [next?.key]);

  // ─── Guards ────────────────────────────────────────────────────────────────

  if (!eventId) {
    if (eventsLoading) return <PageLoader message="Loading…" />;
    return (
      <NoEventsState
        title={<>Welcome to <BrandWordmark /> ✨</>}
        message="Create your wedding to start planning: your countdown, guest list and seating all live here."
        buttonLabel="Create your wedding"
      />
    );
  }
  if (isLoading || (!dashboard && !isError)) return <PageLoader message="Loading your big day…" />;
  // A failed dashboard with no event to show in its place is the only case that
  // still replaces the page. Otherwise the hero stays and the failed part says so.
  if (!dashboard && !hero)
    return <ErrorState message="We couldn’t load your big day." onRetry={() => void refetchDashboard()} />;
  const e = hero!;

  return (
    <div className="mx-auto flex max-w-[1440px] flex-col gap-5">
      {/* ─── The day itself ───────────────────────────────────────────────── */}
      <div className="workspace-hero flex items-center gap-4 rounded-3xl border border-primary/15 p-5 text-text sm:p-8">
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-button">Our celebration</p>
          <h1 className="mt-1.5 break-words font-display text-[26px] leading-tight sm:text-4xl xl:text-5xl">
            {e.eventName}
          </h1>
          <div className="mt-3 flex flex-col gap-1.5 text-[13px] sm:text-sm">
            {e.eventDate && (
              <span className="flex items-center gap-2">
                <CalendarIcon className="h-4 w-4 flex-shrink-0 text-button" />
                {formatEventDate(e.eventDate)}
              </span>
            )}
            {e.eventTime && (
              <span className="flex items-center gap-2">
                <ClockIcon className="h-4 w-4 flex-shrink-0 text-button" />
                {formatEventTime(e.eventDate, e.eventTime)}
              </span>
            )}
            {e.eventLocation && (
              <span className="flex min-w-0 items-start gap-2">
                <LocationMarkerIcon className="mt-0.5 h-4 w-4 flex-shrink-0 text-button" />
                <span className="min-w-0 break-words">{e.eventLocation}</span>
              </span>
            )}
          </div>
          {days !== null && days > 0 && countdown && (
            <p className="mt-3 text-[13px] text-text/75">
              {countdown.days < ALMOST_THERE_DAYS ? almostMsg : farMsg}
            </p>
          )}
        </div>

        <div className="max-w-[40%] flex-shrink-0 text-center">
          {days === null ? (
            <Link to="/app/events" className="text-sm font-semibold text-button hover:underline">
              Set a date to start the countdown
            </Link>
          ) : days > 0 && countdown ? (
            <>
              <div className="mx-auto grid h-24 w-24 place-content-center rounded-full border border-white bg-white/70 sm:h-32 sm:w-32">
                <p className="font-display text-4xl leading-none text-button sm:text-5xl">{countdown.days}</p>
                <p className="mt-1 text-[10.5px] font-bold uppercase tracking-wider text-text/75">Days</p>
              </div>
              <p className="mt-2 flex flex-wrap justify-center gap-x-1.5 text-[11.5px] text-text/75">
                <span className="font-bold tabular-nums">{countdown.hours}</span>
                <span>Hours</span>
                <span className="font-bold tabular-nums">{countdown.minutes}</span>
                <span>Minutes</span>
              </p>
            </>
          ) : days === 0 ? (
            <p className="font-display text-xl text-button sm:text-2xl">Today is the day 💍</p>
          ) : (
            <p className="text-sm font-semibold text-text/75">
              {Math.abs(days)} {plural(Math.abs(days), "day", "days")} ago 🤍
            </p>
          )}
        </div>
      </div>

      {/* ─── How far along ────────────────────────────────────────────────── */}
      {journey && journey.total > 0 && (
        <Link
          to="/app/checklist"
          className="flex items-center gap-3 rounded-lg px-1 py-1 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-button/50"
        >
          <span className="flex-shrink-0 font-bold text-text">Wedding journey</span>
          <ProgressBar {...journey} label="Wedding journey" />
          <span className="flex-shrink-0 font-semibold text-button">
            {journey.done}/{journey.total} tasks done
          </span>
        </Link>
      )}

      {/* ─── Next step beside the projects; first in reading order so it also
             comes first on a phone. ─────────────────────────────────────────── */}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.9fr)_minmax(270px,1fr)]">
        <div className="flex min-w-0 flex-col gap-4 lg:col-start-2 lg:row-start-1">
          {next && (
            <>
              <h2 className={sectionHeading}>Up next</h2>
              <NextActionCard next={next} navigate={navigate} />
            </>
          )}
          <ChecklistPanel eventId={eventId} stats={dashboard?.checklistStats} limit={4} />
        </div>

        <div className="flex min-w-0 flex-col gap-4 lg:col-start-1 lg:row-start-1">
          <h2 className={sectionHeading}>Your designs</h2>
          <div className="grid grid-cols-2 gap-3 sm:gap-4">
            <InvitationCard
              title={e.eventName}
              date={e.eventDate}
              design={designQuery.data}
              failed={designQuery.isError}
            />
            <SeatingCard eventId={eventId} />
          </div>

          <h2 className={`${sectionHeading} mt-2`}>At a glance</h2>
          {dashboard ? (
            <>
              <Glance dashboard={dashboard} />
              <Lately dashboard={dashboard} />
            </>
          ) : (
            <SectionRetry
              message="We couldn’t load your progress and replies."
              onRetry={() => void refetchDashboard()}
            />
          )}
        </div>
      </div>
    </div>
  );
}
