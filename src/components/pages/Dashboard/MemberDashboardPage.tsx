// src/components/pages/Dashboard/MemberDashboardPage.tsx
//
// Planner-mode home: the event overview. Dense on purpose, and every figure is
// a link into the page that owns it.
//
// Units (CLAUDE.md, "Counting guests: rows vs people"): anything about seats or
// people is a pax sum and says "pax"; anything about parties, replies or
// payments is a row count and says so. `tableStats.occupiedSeats` is a party
// count wearing a seat label, so seat figures come from the live guest list
// instead (utils/seatingSummary.ts), the same source as couple Home.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import toast from "react-hot-toast";
import {
  ArrowRightIcon,
  CheckCircleIcon,
  ClipboardCheckIcon,
  ClockIcon,
  CurrencyDollarIcon,
  ExternalLinkIcon,
  MailIcon,
  QrcodeIcon,
  TableIcon,
} from "@heroicons/react/solid";

import { useEventContext } from "../../../context/EventContext";
import { useDashboardApi } from "../../../api/hooks/useDashboardApi";
import { useBudgetsApi } from "../../../api/hooks/useBudgetApi";
import { useTransactionsApi } from "../../../api/hooks/useTransactionApi";
import { useQrListApi } from "../../../api/hooks/useQrApi";
import { useChecklistApi } from "../../../api/hooks/useChecklistApi";
import { useSeatingSummary } from "../../../api/hooks/useSeatingSummary";
import {
  useAssignGuestToTable,
  useUnassignGuestFromTable,
  type Guest,
} from "../../../api/hooks/useGuestsApi";
import { Button } from "../../atoms/Button";
import { PageLoader } from "../../atoms/PageLoader";
import { StatsCard } from "../../atoms/StatsCard";
import { BrandWordmark } from "../../atoms/BrandWordmark";
import { NoEventsState } from "../../molecules/NoEventsState";
import { checklistProgress } from "../../molecules/ChecklistPanel";
import { CURRENCY_CONFIG, type Currency } from "../../../types/budget";
import { PaymentStatus, TransactionType } from "../../../types/transaction";
import { formatAmount } from "../../../utils/transactionUtils";
import { arrivedGuestIds, seatPax, type SeatingSummary } from "../../../utils/seatingSummary";
import { countdownLabel, formatEventDate, formatEventTime } from "../../../utils/eventUtils";

const MAX_TABLES = 8;
const MAX_GUESTS = 5;

const panel = "min-w-0 rounded-xl border border-primary/10 bg-white";
const panelTitle = "text-lg font-semibold text-text";
const textLink =
  "inline-flex items-center gap-1.5 rounded text-[13px] font-semibold text-button outline-none hover:underline focus-visible:ring-2 focus-visible:ring-button/50";
const kpiLink =
  "rounded-xl outline-none [&>div]:h-full max-md:last:col-span-2 focus-visible:ring-2 focus-visible:ring-button/50 focus-visible:ring-offset-2";

function formatRelativeTime(timestamp: string): string {
  const then = new Date(timestamp.endsWith("Z") ? timestamp : `${timestamp}Z`);
  const mins = Math.floor((Date.now() - then.getTime()) / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours > 1 ? "s" : ""} ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return then.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/** One panel failed: say so where it would be, with its own way to try again. */
function PanelRetry({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 p-4 text-sm text-text/75">
      {message}
      <Button variant="secondary" className="!px-3 !py-1.5 !text-xs" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}

// ─── Table capacity ──────────────────────────────────────────────────────────

function TableCapacity({
  summary,
  isError,
  onRetry,
}: {
  summary?: SeatingSummary;
  isError: boolean;
  onRetry: () => void;
}) {
  // Overfull first, then fullest: the ones worth a look are never cut off.
  const tables = useMemo(
    () =>
      [...(summary?.tables ?? [])].sort(
        (a, b) =>
          Number(b.over) - Number(a.over) ||
          b.taken / Math.max(b.capacity, 1) - a.taken / Math.max(a.capacity, 1)
      ),
    [summary]
  );
  const hidden = tables.length - MAX_TABLES;

  return (
    <section aria-labelledby="table-capacity" className={`${panel} p-4`}>
      <div className="flex items-center justify-between gap-3">
        <h2 id="table-capacity" className={panelTitle}>
          Table capacity <span className="text-sm font-normal text-text/60">(pax)</span>
        </h2>
        <Link to="/app/tables/v3" className={textLink}>
          Manage Tables <ArrowRightIcon className="h-4 w-4" />
        </Link>
      </div>

      {isError ? (
        <PanelRetry message="We couldn’t load tables and guests." onRetry={onRetry} />
      ) : !summary ? (
        <p role="status" className="py-6 text-sm text-text/60">Loading tables…</p>
      ) : tables.length === 0 ? (
        <p className="py-6 text-sm text-text/70">
          No tables yet.{" "}
          <Link to="/app/tables/v3" className={textLink}>Add the first one</Link>
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-primary/10">
          {tables.slice(0, MAX_TABLES).map((t) => (
            <li key={t.id} className="flex items-center gap-3 py-2.5 text-sm">
              <span className="w-[34%] min-w-0 truncate font-medium text-text" title={t.name}>
                {t.name}
              </span>
              <span aria-hidden="true" className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-primary/12">
                <span
                  className={`block h-full rounded-full ${t.over ? "bg-red-600" : "bg-button"}`}
                  style={{ width: `${Math.min(100, (t.taken / Math.max(t.capacity, 1)) * 100)}%` }}
                />
              </span>
              <span
                className={`w-16 flex-shrink-0 text-right font-bold tabular-nums ${t.over ? "text-red-700" : "text-text"}`}
              >
                {t.taken} / {t.capacity}
                {t.over && <span className="sr-only"> over capacity</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {hidden > 0 && (
        <p className="pt-2 text-xs text-text/60">
          and {hidden} more {hidden === 1 ? "table" : "tables"}
        </p>
      )}
    </section>
  );
}

// ─── Needs attention ─────────────────────────────────────────────────────────

interface Issue {
  label: string;
  /** Undefined while its data is loading or failed: unknown, never zero. */
  count: number | undefined;
  to: string;
  urgent?: boolean;
}

/** One request behind the list that failed, named as the reader would say it. */
interface FailedCheck {
  what: string;
  retry: () => void;
}

/** Says "nothing needs you" only once every count is known and is zero. */
function NeedsAttention({ issues, failed }: { issues: Issue[]; failed: FailedCheck[] }) {
  const open = issues.filter((i) => i.count !== undefined && i.count > 0);
  const unknown = issues.some((i) => i.count === undefined);
  return (
    <section aria-labelledby="needs-attention" className={`${panel} p-4`}>
      <h2 id="needs-attention" className={panelTitle}>Needs attention</h2>
      {open.length === 0 ? (
        failed.length === 0 && (
          <p className="py-6 text-sm text-text/70">
            {unknown ? "Checking…" : "Nothing needs you right now."}
          </p>
        )
      ) : (
        <ul className="mt-2 divide-y divide-primary/10">
          {open.map((i) => (
            <li key={i.label}>
              <Link
                to={i.to}
                className="flex items-center gap-3 rounded py-2.5 text-sm font-medium text-text outline-none hover:text-button focus-visible:ring-2 focus-visible:ring-button/50"
              >
                <span
                  className={`min-w-8 rounded-full px-2 py-0.5 text-center text-xs font-bold tabular-nums ${
                    i.urgent ? "bg-red-100 text-red-700" : "bg-primary/12 text-button"
                  }`}
                >
                  {i.count}
                </span>
                <span className="min-w-0 flex-1">{i.label}</span>
                <ArrowRightIcon className="h-4 w-4 flex-shrink-0 text-text/40" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {failed.length > 0 && (
        <div role="status" className="mt-2 flex flex-wrap items-center gap-3 py-2 text-sm text-text/75">
          <span>We couldn’t check: {failed.map((f) => f.what).join(", ")}.</span>
          <Button
            variant="secondary"
            className="!px-3 !py-1.5 !text-xs"
            onClick={() => failed.forEach((f) => f.retry())}
          >
            Check again
          </Button>
        </div>
      )}
    </section>
  );
}

// ─── Guest operations ────────────────────────────────────────────────────────

/** Keeps the parties already listed where they are; new ones follow, unseated first. */
function stableOrder(prev: string[], guests: Guest[]): string[] {
  const active = guests.filter((g) => !g.isDeleted);
  const ids = new Set(active.map((g) => g.id));
  const kept = prev.filter((id) => ids.has(id));
  const listed = new Set(kept);
  const added = active
    .filter((g) => !listed.has(g.id))
    .sort((a, b) => Number(Boolean(a.tableId)) - Number(Boolean(b.tableId)))
    .map((g) => g.id);
  return [...kept, ...added];
}

/**
 * The first few parties, unseated ones first, with the real table picker.
 * Arrival is read-only here: checking someone in needs the scanner's pass,
 * wrong-day and undo handling, so that stays on /app/checkin.
 */
function GuestOperations({
  eventId,
  guests,
  summary,
  arrived,
}: {
  eventId: string;
  guests: Guest[];
  summary: SeatingSummary;
  arrived: Set<string> | undefined;
}) {
  const assign = useAssignGuestToTable(eventId);
  const unassign = useUnassignGuestFromTable(eventId);
  const busy = assign.isPending || unassign.isPending;

  // Order is fixed per event rather than recomputed, so a party does not jump
  // away from under the pointer the moment it is given a table.
  const [order, setOrder] = useState<string[]>(() => stableOrder([], guests));
  const [seen, setSeen] = useState(guests);
  if (seen !== guests) {
    setSeen(guests);
    setOrder(stableOrder(order, guests));
  }

  const byId = useMemo(() => new Map(guests.map((g) => [g.id, g])), [guests]);
  const rows = order.map((id) => byId.get(id)).filter((g): g is Guest => !!g).slice(0, MAX_GUESTS);

  const move = (guest: Guest, tableId: string) => {
    const guestId = guest.guestId ?? guest.id;
    const name = guest.guestName || guest.name;
    if (!tableId) {
      unassign.mutate(guestId, {
        onSuccess: () => toast.success(`${name} unassigned`),
        onError: () => toast.error("Failed to unassign guest from table"),
      });
      return;
    }
    const table = summary.tables.find((t) => t.id === tableId);
    assign.mutate(
      { guestId, tableId },
      {
        onSuccess: () => {
          if (!table) return;
          const after = table.taken + seatPax(guest);
          // Over-capacity is always allowed and only warned about, with the same
          // sentence as every other seating surface (docs/COUPLE_MODE.md).
          if (after > table.capacity)
            toast(`⚠️ ${table.name} is over capacity (${after}/${table.capacity}). Guest assigned anyway.`, {
              duration: 4000,
              style: { background: "#fef3c7", color: "#92400e" },
            });
          else toast.success(`${name} assigned to ${table.name}`);
        },
        onError: () => toast.error("Failed to assign guest to table"),
      }
    );
  };

  if (rows.length === 0) return <p className="p-4 text-sm text-text/70">No guests yet.</p>;

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="bg-primary/8 text-[13px] text-button">
          <tr>
            <th scope="col" className="px-4 py-2.5 font-semibold">Party</th>
            <th scope="col" className="px-3 py-2.5 font-semibold">Pax</th>
            <th scope="col" className="px-3 py-2.5 font-semibold">Table</th>
            <th scope="col" className="hidden px-3 py-2.5 font-semibold sm:table-cell">Arrival</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-primary/10">
          {rows.map((g) => {
            const name = g.guestName || g.name;
            return (
              <tr key={g.id}>
                <th scope="row" className="max-w-[9rem] truncate px-4 py-2 font-medium text-text sm:max-w-[16rem]" title={name}>
                  {name}
                </th>
                <td className="px-3 py-2 tabular-nums">{seatPax(g)}</td>
                <td className="px-3 py-2">
                  <select
                    aria-label={`Table for ${name}`}
                    value={g.tableId ?? ""}
                    disabled={busy}
                    onChange={(e) => move(g, e.target.value)}
                    className="w-36 rounded-lg min-[375px]:w-40 border border-primary/20 bg-white px-2 py-1.5 text-[13px] text-text outline-none focus-visible:ring-2 focus-visible:ring-button/50 disabled:opacity-60 sm:w-48"
                  >
                    <option value="">Unassigned</option>
                    {summary.tables.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.taken}/{t.capacity})
                      </option>
                    ))}
                  </select>
                </td>
                <td className="hidden px-3 py-2 text-text/70 sm:table-cell">
                  {!arrived ? "…" : arrived.has(g.id) ? "Arrived" : "Not yet"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ─── Quick actions ───────────────────────────────────────────────────────────

function QuickAction({ Icon, label, onClick, href }: {
  Icon: React.FC<React.SVGProps<SVGSVGElement>>;
  label: string;
  onClick?: () => void;
  href?: string;
}) {
  const cls =
    "flex min-h-11 items-center gap-2 rounded-lg border border-primary/15 bg-white px-3 py-2 text-[13px] font-medium text-text outline-none transition hover:border-button/40 hover:text-button focus-visible:ring-2 focus-visible:ring-button/50";
  const body: ReactNode = (
    <>
      <Icon className="h-4 w-4 flex-shrink-0 text-button" />
      {label}
    </>
  );
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" className={cls}>
      {body}
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  ) : (
    <button type="button" onClick={onClick} className={cls}>{body}</button>
  );
}

// ─── Page ────────────────────────────────────────────────────────────────────

export default function MemberDashboardPage() {
  const navigate = useNavigate();
  const { eventId, event, eventsLoading } = useEventContext();
  const { data: dashboard, isLoading, isError, refetch } = useDashboardApi(eventId || "");
  const seating = useSeatingSummary(eventId);
  const budgetQuery = useBudgetsApi(eventId ?? "");
  const budget = budgetQuery.data;
  const txQuery = useTransactionsApi(budget?.walletGuid ?? "", eventId ?? "");
  const qrQuery = useQrListApi(eventId ?? "");
  const checklistQuery = useChecklistApi(eventId);
  const checklistItems = checklistQuery.data;

  // Keeps the "days to go" label right on a page left open overnight.
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 60_000);
    return () => clearInterval(id);
  }, []);

  const arrived = useMemo(
    () => (qrQuery.data ? arrivedGuestIds(qrQuery.data) : undefined),
    [qrQuery.data]
  );

  if (!eventId) {
    if (eventsLoading) return <PageLoader message="Loading dashboard..." />;
    return (
      <NoEventsState
        title={<>Welcome to <BrandWordmark /> ✨</>}
        message="Select an event from the sidebar to get started with your planning dashboard."
      />
    );
  }
  if (isLoading || (!dashboard && !isError)) return <PageLoader message="Loading dashboard..." />;

  // The event itself is already in context, so a failed summary still says
  // which event this is and leaves the live panels working.
  const head = dashboard?.eventStats ?? {
    eventName: event?.title ?? "Your event",
    eventDate: event?.date ?? "",
    eventTime: event?.time ?? "",
    eventLocation: event?.location ?? "",
  };
  const countdown = countdownLabel(head.eventDate, head.eventTime);

  const symbol = budget ? CURRENCY_CONFIG[budget.currency as Currency]?.symbol ?? budget.currency : "";
  const unpaid = (txQuery.data ?? []).filter(
    (t) =>
      t.type === TransactionType.Debit &&
      (t.paymentStatus === PaymentStatus.Pending || t.paymentStatus === PaymentStatus.Overdue)
  );
  const overdue = unpaid.filter((t) => t.paymentStatus === PaymentStatus.Overdue).length;
  const moneyFailed = budgetQuery.isError || txQuery.isError;
  const moneyReady = budget === null || (!!budget && !!txQuery.data);

  const s = seating.summary;
  const guestRows = (seating.guests ?? []).filter((g) => !g.isDeleted);
  const checkedIn = arrived ? guestRows.filter((g) => arrived.has(g.id)).length : 0;
  const tasks = checklistProgress(
    Array.isArray(checklistItems) ? checklistItems : undefined,
    dashboard?.checklistStats
  );
  const r = dashboard?.rsvpStats;
  const b = dashboard?.budgetStats;

  const issues: Issue[] = [
    { label: "Tables over capacity", count: s?.overCapacity.length, to: "/app/tables/v3", urgent: true },
    { label: "Overdue payments", count: moneyReady ? overdue : undefined, to: "/app/budget", urgent: true },
    { label: "Unassigned parties", count: s?.unseatedParties, to: "/app/guests" },
    { label: "Invites awaiting a reply", count: r?.pendingCount, to: "/app/rsvps" },
    { label: "Pending payments", count: moneyReady ? unpaid.length - overdue : undefined, to: "/app/budget" },
    { label: "Open checklist tasks", count: tasks ? tasks.total - tasks.done : undefined, to: "/app/checklist" },
  ];
  const failedChecks: FailedCheck[] = [];
  if (seating.isError) failedChecks.push({ what: "seating", retry: seating.refetch });
  if (moneyFailed)
    failedChecks.push({
      what: "payments",
      retry: () => {
        if (budgetQuery.isError) void budgetQuery.refetch();
        if (txQuery.isError) void txQuery.refetch();
      },
    });
  if (!dashboard) failedChecks.push({ what: "invite replies", retry: () => void refetch() });
  // The summary carries checklist totals too, so this is unknown only if both failed.
  if (!tasks && checklistQuery.isError)
    failedChecks.push({ what: "checklist", retry: () => void checklistQuery.refetch() });

  return (
    <div className="mx-auto max-w-[1440px] space-y-5">
      <div data-tour="dashboard-spotlight" className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-button">Event overview</p>
          <h1 className="mt-1 break-words text-2xl font-semibold text-text sm:text-3xl">{head.eventName}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-text/70">
            <span>
              {formatEventDate(head.eventDate)}
              {head.eventTime && ` · ${formatEventTime(head.eventDate, head.eventTime)}`}
            </span>
            {head.eventLocation && (
              <>
                <span aria-hidden="true">/</span>
                <span>{head.eventLocation}</span>
              </>
            )}
            {countdown && (
              <span className="rounded-full bg-primary/12 px-2.5 py-0.5 text-xs font-semibold text-button">
                {countdown}
              </span>
            )}
          </div>
        </div>
        <a
          href="/app/rsvps/designer"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-button px-4 py-2 text-[13px] font-semibold text-white outline-none hover:brightness-110 focus-visible:ring-2 focus-visible:ring-button/50 focus-visible:ring-offset-2"
        >
          Open invitation <ExternalLinkIcon className="h-4 w-4" />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
      </div>

      {!dashboard && (
        <div className={panel}>
          <PanelRetry message="We couldn’t load replies, budget totals or recent activity." onRetry={() => void refetch()} />
        </div>
      )}

      <div data-tour="dashboard-stats" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {r && (
          <Link to="/app/rsvps" className={kpiLink}>
            <StatsCard
              label="Attending (pax)"
              value={r.totalGuestsConfirmed}
              hint={`${r.totalRsvpsReceived} replies · ${r.notComingCount} declined`}
              variant="success"
              size="sm"
            />
          </Link>
        )}
        <Link to="/app/tables/v3" className={kpiLink}>
          <StatsCard
            label="Seats assigned (pax)"
            value={s ? `${s.seatedPax} / ${s.capacity}` : seating.isError ? "Unavailable" : "…"}
            hint={s ? `${s.waitingPax} pax waiting` : undefined}
            variant={s && s.overCapacity.length > 0 ? "warning" : "primary"}
            size="sm"
          />
        </Link>
        {b && (
          <Link to="/app/budget" className={kpiLink}>
            <StatsCard
              label="Budget spent"
              value={b.totalBudget > 0 ? `${b.spentPercentage}%` : "Not set"}
              hint={
                b.totalBudget > 0
                  ? `${symbol} ${b.spentAmount.toLocaleString()} of ${b.totalBudget.toLocaleString()}`.trim()
                  : "Set a budget"
              }
              variant={b.status === "over_budget" ? "warning" : "accent"}
              size="sm"
            />
          </Link>
        )}
        <Link to="/app/budget" className={kpiLink}>
          <StatsCard
            label="Unpaid"
            value={
              moneyFailed
                ? "Unavailable"
                : !moneyReady
                  ? "…"
                  : budget
                    ? formatAmount(unpaid.reduce((sum, t) => sum + t.amount, 0), symbol)
                    : "No budget"
            }
            hint={
              moneyReady && budget
                ? `${unpaid.length} ${unpaid.length === 1 ? "payment" : "payments"}${overdue ? ` · ${overdue} overdue` : ""}`
                : undefined
            }
            variant={overdue ? "warning" : "accent"}
            size="sm"
          />
        </Link>
        <Link to="/app/checkin" className={kpiLink}>
          <StatsCard
            label="Checked in"
            value={
              arrived && seating.guests
                ? `${checkedIn} / ${guestRows.length}`
                : qrQuery.isError || seating.isError
                  ? "Unavailable"
                  : "…"
            }
            hint="guest parties"
            variant="primary"
            size="sm"
          />
        </Link>
      </div>

      <section data-tour="dashboard-quick-actions" aria-labelledby="quick-actions">
        <h2 id="quick-actions" className="mb-2 text-[11px] font-bold uppercase tracking-[0.16em] text-text/65">
          Quick Actions
        </h2>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
          <QuickAction Icon={CheckCircleIcon} label="Add RSVP" onClick={() => navigate("/app/rsvps")} />
          <QuickAction Icon={ClipboardCheckIcon} label="Design RSVP" href="/app/rsvps/designer" />
          <QuickAction Icon={MailIcon} label="Send Invites" onClick={() => navigate("/app/guests")} />
          <QuickAction Icon={TableIcon} label="Arrange Seats" onClick={() => navigate("/app/tables/v3")} />
          <QuickAction Icon={CurrencyDollarIcon} label="Add Expense" onClick={() => navigate("/app/budget")} />
          <QuickAction Icon={QrcodeIcon} label="Check In" onClick={() => navigate("/app/checkin")} />
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(270px,1fr)]">
        <TableCapacity summary={s} isError={seating.isError} onRetry={seating.refetch} />
        <NeedsAttention issues={issues} failed={failedChecks} />
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(270px,1fr)]">
        <section aria-labelledby="guest-operations" className={`${panel} overflow-hidden`}>
          <div className="flex items-center justify-between gap-3 p-4">
            <h2 id="guest-operations" className={panelTitle}>Guest operations</h2>
            <Link to="/app/guests" className={textLink}>
              Full guest list <ArrowRightIcon className="h-4 w-4" />
            </Link>
          </div>
          {s && seating.guests ? (
            <GuestOperations key={eventId} eventId={eventId} guests={seating.guests} summary={s} arrived={arrived} />
          ) : seating.isError ? (
            <PanelRetry message="We couldn’t load your guests." onRetry={seating.refetch} />
          ) : (
            <p role="status" className="p-4 text-sm text-text/60">Loading guests…</p>
          )}
        </section>

        {dashboard && (
          <section
            data-tour="dashboard-recent-activity"
            aria-labelledby="recent-activity"
            className={`${panel} overflow-hidden`}
          >
            <h2 id="recent-activity" className={`${panelTitle} p-4`}>Recent Activity</h2>
            {dashboard.recentActivity.length > 0 ? (
              <ul className="max-h-[320px] divide-y divide-primary/10 overflow-y-auto border-t border-primary/10">
                {dashboard.recentActivity.map((activity, index) => (
                  <li key={index} className="flex items-start gap-3 px-4 py-3">
                    <span className="text-lg leading-none">{activity.icon}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm text-text">{activity.description}</span>
                      {activity.details && (
                        <span className="mt-0.5 block text-xs text-text/65">{activity.details}</span>
                      )}
                    </span>
                    <span className="flex-shrink-0 text-xs text-text/60">
                      {formatRelativeTime(activity.timestamp)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="border-t border-primary/10 px-6 py-10 text-center">
                <ClockIcon className="mx-auto mb-2 h-7 w-7 text-text/30" />
                <p className="text-sm font-medium text-text/75">No activity yet</p>
                <p className="mt-1 text-xs text-text/60">
                  Activity will appear here as guests respond and you manage your event
                </p>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
