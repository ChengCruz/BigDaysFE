// src/components/pages/Guests/CoupleGuestsPage.tsx
//
// Couple-mode guest list: RSVPs and Guests shown as ONE list instead of two
// pages. A couple thinks about "the people coming to my wedding", not about
// invitation records versus attendee records.
//
// ── The data model (verified against MyBigDays_Mono) ───────────────────────
// One RSVP creates exactly ONE Guest row, and `Guest.Pax` is the party size:
//
//     Rsvp (1) ──── (0..1) Guest        Guest.Pax = number of people
//
// RsvpGuestHandler.CreateAsync calls CreateGuestAsync once, never in a loop;
// RsvpDetailDto.Guest is singular; GetByRsvpIdAsync uses FirstOrDefaultAsync.
//
// So there are NO per-attendee records and no per-attendee names. A party is
// the atomic unit of both seating and check-in: AssignTable takes one guestId
// and seats all Pax, and one QR pass covers the whole party.
//
// A Guest row is absent when noOfPax is 0 (the backend soft-deletes it), so
// `guest` is optional here.
//
// No API changes: this reads the same endpoints the planner pages already use
// and joins them client-side on Guest.rsvpId.

import { ExternalLinkIcon } from "@heroicons/react/solid";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import {
  UserGroupIcon,
  CheckCircleIcon,
  ExclamationCircleIcon,
  ChevronDownIcon,
  PencilIcon,
  SearchIcon,
} from "@heroicons/react/solid";
import { useQueryClient } from "@tanstack/react-query";

import { PageLoader } from "../../atoms/PageLoader";
import { ErrorState } from "../../atoms/ErrorState";
import { Button } from "../../atoms/Button";
import { Dropdown, DropdownItem } from "../../atoms/Dropdown";
import { StatsCard } from "../../atoms/StatsCard";
import { NoEventsState } from "../../molecules/NoEventsState";
import { RsvpFormModal } from "../../molecules/RsvpFormModal";
import QrStatusBadge from "../../molecules/QrStatusBadge";

import { useRsvpDesign } from "../../../api/hooks/useRsvpDesignApi";
import { MoveToNewDesigner } from "../../organisms/MoveToNewDesigner";
import { designerBuiltIn, designerQuestions, questionsInDesigner, questionsLine } from "../../../utils/questionsHome";
import { useQuestionsLiveSync } from "../../../api/hooks/useFormFieldsApi";
import { useEventContext } from "../../../context/EventContext";
import { useAuth } from "../../../api/hooks/useAuth";
import { useGuestsApi } from "../../../api/hooks/useGuestsApi";
import {
  useRsvpsApi,
  useCreateRsvp,
  useUpdateRsvp,
  type Rsvp,
} from "../../../api/hooks/useRsvpsApi";
import { useTablesApi } from "../../../api/hooks/useTablesApi";
import { useQrListApi } from "../../../api/hooks/useQrApi";
import { useFormFields } from "../../../api/hooks/useFormFieldsApi";
import { useBudgetsApi } from "../../../api/hooks/useBudgetApi";
import { useTransactionsApi } from "../../../api/hooks/useTransactionApi";
import type { QrToken, QrStatus } from "../../../types/qr";
import { CURRENCY_CONFIG } from "../../../types/budget";
import type { Currency } from "../../../types/budget";
import { isDemoActive, DemoGate } from "../../../demo";
import { buildGuestRows } from "../../../utils/guestExport";
import { downloadCsv, downloadXlsx } from "../../../utils/exportUtils";
import { trackAction } from "../../../utils/analytics";
import {
  buildParties,
  summarizeParties,
  resolveAnswers,
  type Party,
} from "../../../utils/guestSummary";

// ─── Model ────────────────────────────────────────────────────────────────────

type Filter = "all" | "coming" | "needsSeat" | "notComing";

const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "Everyone" },
  { key: "coming", label: "Coming" },
  { key: "needsSeat", label: "No table yet" },
  // Matches the row badge below, which already said "Can’t make it". One phrase
  // for one state; the filter chip was the odd one out.
  { key: "notComing", label: "Can’t make it" },
];

function qrStatusOf(token: QrToken | undefined): QrStatus {
  if (!token) return "None";
  if (token.checkedInAt) return "CheckedIn";
  if (token.isRevoked) return "Revoked";
  return "Generated";
}

/** Human status, deliberately not UNASSIGNED/ASSIGNED. */
function StatusPill({ party }: { party: Party }) {
  const base =
    "flex-shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-semibold whitespace-nowrap";

  switch (party.state) {
    case "notComing":
      return <span className={`${base} bg-secondary/15 text-secondary`}>Can’t make it</span>;
    case "awaitingGuest":
      return <span className={`${base} bg-primary/10 text-primary`}>Just replied</span>;
    case "seated":
      return (
        <span className={`${base} bg-sect-seating/15 text-sect-seating`}>
          {party.table ?? "Seated"}
        </span>
      );
    default:
      return <span className={`${base} bg-sect-home/15 text-sect-home`}>No table yet</span>;
  }
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function CoupleGuestsPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { eventId, event, eventsLoading } = useEventContext()!;
  const { userRole } = useAuth();
  const isReadOnly = userRole === 6;

  const {
    data: rsvps = [],
    isLoading: rsvpsLoading,
    isError: rsvpsError,
    refetch: refetchRsvps,
  } = useRsvpsApi(eventId!);
  const {
    data: guests = [],
    isLoading: guestsLoading,
    isError: guestsError,
    refetch: refetchGuests,
  } = useGuestsApi(eventId!);
  const { data: tables = [] } = useTablesApi(eventId!);
  const { data: qrTokens = [] } = useQrListApi(eventId!);
  // The full management list (hidden questions included, deleted ones not). The
  // public list drops isActive, so it cannot say what is hidden, and it would
  // make a hidden question's answer lose its label (G03).
  const {
    data: formFields = [],
    isLoading: formFieldsLoading,
    isError: formFieldsError,
    refetch: refetchFormFields,
  } = useFormFields(eventId ?? undefined);
  // The saved design tells the Invitation card what to say. Error and "unknown"
  // never pretend: they fall back to a plain "Open designer".
  const {
    data: design,
    isLoading: designLoading,
    isError: designError,
  } = useRsvpDesign(eventId ?? "");
  const inDesigner = questionsInDesigner(event);
  // Questions are edited in another tab (the designer) or another page; refetch
  // them, the design and the internal template when that happens or on focus.
  useQuestionsLiveSync(eventId ?? undefined);
  // Read-only, purely so the export carries gift amounts like planner mode
  // does, since couples have a Money section, so the data is theirs.
  const { data: budget } = useBudgetsApi(eventId!);
  const { data: transactions = [] } = useTransactionsApi(budget?.walletGuid ?? "", eventId!);

  const createRsvp = useCreateRsvp(eventId!);
  const updateRsvp = useUpdateRsvp(eventId!);

  const listRef = useRef<HTMLDivElement>(null);
  // Back from the designer tab: re-read replies too, so the numbers are current.
  useEffect(() => {
    const onFocus = () => {
      if (document.visibilityState === "visible") {
        void refetchRsvps();
        void refetchGuests();
      }
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [refetchRsvps, refetchGuests]);

  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [modal, setModal] = useState<{ open: boolean; rsvp?: Rsvp }>({ open: false });

  const tableMap = useMemo(() => new Map(tables.map((t) => [t.id, t.name])), [tables]);

  // Gift map: guestCode → amount, joined from budget transactions.
  const giftMap = useMemo(() => {
    const map = new Map<string, number>();
    transactions
      .filter((t) => (t.category as string) === "Gift")
      .forEach((t) => {
        if (t.referenceId) map.set(t.referenceId, t.amount);
      });
    return map;
  }, [transactions]);

  const currencySymbol = budget
    ? (CURRENCY_CONFIG[budget.currency as Currency]?.symbol ?? budget.currency)
    : "";

  const qrMap = useMemo(() => {
    const map = new Map<string, QrToken>();
    qrTokens.forEach((t) => map.set(t.guestId, t));
    return map;
  }, [qrTokens]);

  const parties = useMemo<Party[]>(
    () => buildParties(rsvps, guests, (id) => tableMap.get(id)),
    [rsvps, guests, tableMap]
  );

  const summary = useMemo(() => summarizeParties(parties), [parties]);

  // Step 1's status line. Four honest states, and failure is never one of the
  // "zero questions" ones: a failed load says so and offers Retry (Q01).
  // Zero questions is a valid setup ("Basic RSVP only"), not a fault.
  // Stays blank while loading; that blank is a non-breaking space, not "", or
  // the card would shrink and jitter the row height once the fetch lands.
  const questionsHint = useMemo(() => {
    if (formFieldsLoading) return { label: " ", tone: "text-text/40" };
    if (formFieldsError) return { label: "Couldn’t load", tone: "text-red-500" };
    const active = formFields.filter((q) => q.isActive !== false).length;
    const hidden = formFields.length - active;
    if (formFields.length === 0) return { label: "Basic RSVP only", tone: "text-text/40" };
    const parts = [`${active} active`];
    if (hidden > 0) parts.push(`${hidden} hidden`);
    return { label: parts.join(" · "), tone: "text-text/40" };
  }, [formFields, formFieldsLoading, formFieldsError]);

  // Invitation card. Only a CONFIRMED published flag says "Published".
  const invitation = useMemo(() => {
    if (designLoading) return { label: " ", tone: "text-text/40", live: false };
    if (designError) return { label: "Open designer", tone: "text-text/40", live: false };
    if (design === null || design === undefined) return { label: "Create", tone: "text-primary", live: false };
    if (design.isPublished === true) return { label: "Published", tone: "text-sect-guests", live: true };
    if (design.isPublished === false) return { label: "Continue editing", tone: "text-primary", live: false };
    return { label: "Open designer", tone: "text-text/40", live: false };
  }, [design, designLoading, designError]);

  const repliesLine =
    summary.replies === 0
      ? "No replies yet"
      : `${summary.replies} ${summary.replies === 1 ? "reply" : "replies"} · ${summary.attendingPax} attending · ${summary.declinedParties} declined`;

  const goToReplies = () => {
    setFilter("all");
    listRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return parties.filter((p) => {
      const okFilter =
        filter === "all" ||
        (filter === "coming" && p.state !== "notComing") ||
        (filter === "needsSeat" && p.state === "needsSeat") ||
        (filter === "notComing" && p.state === "notComing");
      const okSearch = !q || p.name.toLowerCase().includes(q);
      return okFilter && okSearch;
    });
  }, [parties, filter, search]);

  // ─── Export ─────────────────────────────────────────────────────────────────
  // Exports every guest, not the filtered view: this is a backup, and a
  // partial one is worse than useless.
  const exportRows = () => buildGuestRows({ guests, tables, giftMap, currencySymbol });

  // A demo visitor gets the prompt instead of the file. This is the one place
  // the demo withholds something that technically works, and it is deliberate:
  // the guest list is the thing worth keeping, so it is the honest moment to
  // ask for an account. Everything else they can see, they can use.
  const [exportGate, setExportGate] = useState(false);
  const [inviteGate, setInviteGate] = useState(false);
  const demo = isDemoActive();

  // Tracked only on the branch that actually produces a file: a demo visitor
  // hitting the gate is already counted as demo_cta_click, and counting it here
  // too would inflate exports with downloads that never happened.
  const handleExportXlsx = () => {
    if (demo) return setExportGate(true);
    trackAction("guests", "exported", { format: "xlsx" });
    downloadXlsx(exportRows(), `guests-event-${eventId}.xlsx`, "Guests");
  };
  const handleExportCsv = () => {
    if (demo) return setExportGate(true);
    trackAction("guests", "exported", { format: "csv" });
    downloadCsv(exportRows(), `guests-event-${eventId}.csv`);
  };

  // ─── Guards ─────────────────────────────────────────────────────────────────

  if (eventsLoading) return <PageLoader message="Loading…" />;
  if (!eventId)
    return (
      <NoEventsState
        title="No wedding yet"
        message="Create your wedding first, then your guest list has somewhere to live."
      />
    );
  if (rsvpsLoading || guestsLoading) return <PageLoader message="Loading your guests…" />;
  // Either list failing means the numbers would be wrong (a missing Guest list
  // would read as "everyone is unseated"), so neither is shown half-loaded.
  if (rsvpsError || guestsError)
    return (
      <ErrorState
        message="We couldn’t load your guest list."
        onRetry={() => {
          void refetchRsvps();
          void refetchGuests();
        }}
      />
    );

  // Labels come from the full question list, so hidden and deleted questions
  // keep their answers instead of dropping them. While that list is still
  // loading or failed, unknown ids read "Question #ID" rather than disappearing.
  const answersOf = (r?: Rsvp) => resolveAnswers(r?.answers, formFields);

  return (
    <div className="flex flex-col gap-5">
      {/* ─── Header ──────────────────────────────────────────────────────── */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-3xl font-semibold text-text">Your guests</h1>
          <p className="text-sm text-text/60">Everyone you invited, and who’s replied.</p>
        </div>
        <Dropdown trigger={<Button variant="secondary">Export ▾</Button>}>
          <DropdownItem onClick={handleExportXlsx}>Export as XLSX</DropdownItem>
          <DropdownItem onClick={handleExportCsv}>Export as CSV</DropdownItem>
          <DropdownItem onClick={() => navigate("/app/guests/print")}>Print check-in sheet</DropdownItem>
        </Dropdown>
      </div>

      {/* ─── Getting guests in ───────────────────────────────────────────── */}
      {/* The main path is Design invite -> Preview -> Publish & Share -> Replies;
          the designer owns the middle two. Questions are optional and can be
          visited any time. Every card carries a third line so the row stays even. */}
      <div className="flex gap-2 overflow-x-auto pb-0.5">
        {/* In the demo this asks before leaving, instead of navigating away.
            The designer must open in a new tab (see below), and a new tab is a
            new sessionStorage, so it would never carry the demo flag and the
            visitor would land on /login with no explanation. Signup is the
            honest destination, but going there is a one-way door, since
            exitDemo() clears the flag and their seating work with it, so it
            takes a confirmation rather than a single stray click. */}
        {demo ? (
          <button
            type="button"
            onClick={() => setInviteGate(true)}
            className="flex min-w-[128px] flex-1 flex-col gap-0.5 rounded-xl border border-primary/15
                       bg-white px-3 py-2.5 text-left transition-colors hover:border-primary/40"
          >
            <span className="text-[9.5px] font-extrabold uppercase tracking-widest text-text/40">
              Step 1
            </span>
            <span className="text-[13px] font-semibold text-text">Design invite</span>
            <span className="text-[10.5px] text-primary">Free account needed</span>
          </button>
        ) : (
          <div
            data-testid="invitation-card"
            className="flex min-w-[128px] flex-1 flex-col gap-0.5 rounded-xl border border-primary/15
                       bg-white px-3 py-2.5 transition-colors hover:border-primary/40"
          >
            <span className="text-[9.5px] font-extrabold uppercase tracking-widest text-text/40">
              Step 1
            </span>
            {/* The designer must open in a new tab, never an in-app navigation.
                A plain link, so a blocked popup still has a working fallback. */}
            <a
              href="/app/rsvps/designer"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[13px] font-semibold text-text hover:underline"
            >
              Design invite {inDesigner ? <ExternalLinkIcon className="ml-1 inline h-3.5 w-3.5 opacity-50" /> : "↗"}
            </a>
            <span className={`text-[10.5px] font-semibold ${invitation.tone}`}>{invitation.label}</span>
            <span className="text-[10.5px] text-text/40">Opens in a new tab</span>
            {invitation.live && event?.slug && (
              <a
                href={`/rsvp/${event.slug}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[10.5px] font-semibold text-primary underline"
              >
                View live
              </a>
            )}
          </div>
        )}

        {/* /app/form-fields, not /app/events/:id/form-fields: the :id segment
            is decorative (the page reads eventId from context, and every write
            sends it in the body), and only this path matches the Guests section
            in coupleSections.ts. The other one highlights Home. */}
        {formFieldsError ? (
          /* A failed question load keeps the card usable (the page is still one
             click away) and puts Retry beside it. Two sibling buttons, never one
             button nested in another. */
          <div
            className="flex min-w-[128px] flex-1 flex-col gap-0.5 rounded-xl border border-red-300
                       bg-white px-3 py-2.5 text-left"
          >
            <span className="text-[9.5px] font-extrabold uppercase tracking-widest text-text/40">
              Optional
            </span>
            <button
              type="button"
              onClick={() => navigate("/app/form-fields")}
              className="text-left text-[13px] font-semibold text-text hover:underline"
            >
              Questions
            </button>
            <span role="alert" className="text-[10.5px] text-red-500">
              Couldn’t load your questions.{" "}
              <button
                type="button"
                onClick={() => void refetchFormFields()}
                className="font-semibold underline"
              >
                Retry
              </button>
            </span>
          </div>
        ) : (
          inDesigner ? (
          <a
            href={designerQuestions(eventId)} target="_blank" rel="noopener noreferrer"
            className="flex min-w-[128px] flex-1 flex-col gap-0.5 rounded-xl border border-primary/15
                       bg-white px-3 py-2.5 text-left transition-colors hover:border-primary/40"
          >
            <span className="text-[9.5px] font-extrabold uppercase tracking-widest text-text/40">Optional</span>
            <span className="text-[13px] font-semibold text-text">Questions<ExternalLinkIcon className="ml-1 inline h-3.5 w-3.5 opacity-50" /></span>
            <span className="text-[10.5px] text-text/60">{formFieldsLoading ? " " : (questionsLine(formFields) ?? "Basic RSVP only")}</span>
            <span className="text-[10.5px] text-text/40">Opens in the designer</span>
          </a>
          ) : (
          <button
            type="button"
            onClick={() => navigate("/app/form-fields")}
            className="flex min-w-[128px] flex-1 flex-col gap-0.5 rounded-xl border border-primary/15
                       bg-white px-3 py-2.5 text-left transition-colors hover:border-primary/40"
          >
            <span className="text-[9.5px] font-extrabold uppercase tracking-widest text-text/40">
              Optional
            </span>
            <span className="text-[13px] font-semibold text-text">Questions</span>
            <span className={`text-[10.5px] ${questionsHint.tone}`}>{questionsHint.label}</span>
            {!formFieldsLoading && formFields.length === 0 && (
              <span className="text-[10.5px] text-primary">Add optional questions</span>
            )}
          </button>
          )
        )}

        {inDesigner ? (
          <a
            href={designerBuiltIn(eventId)} target="_blank" rel="noopener noreferrer"
            className="flex min-w-[128px] flex-1 flex-col gap-0.5 rounded-xl border border-primary/15
                       bg-white px-3 py-2.5 text-left transition-colors hover:border-primary/40"
          >
            <span className="text-[9.5px] font-extrabold uppercase tracking-widest text-text/40">Built in</span>
            <span className="text-[13px] font-semibold text-text">Guest details<ExternalLinkIcon className="ml-1 inline h-3.5 w-3.5 opacity-50" /></span>
            <span className="text-[10.5px] text-text/60">Name, contact &amp; attendance</span>
            <span className="text-[10.5px] text-text/40">Opens in the designer</span>
          </a>
        ) : (
        <button
          type="button"
          onClick={() => navigate("/app/form-fields")}
          className="flex min-w-[128px] flex-1 flex-col gap-0.5 rounded-xl border border-primary/15
                     bg-white px-3 py-2.5 text-left transition-colors hover:border-primary/40"
        >
          <span className="text-[9.5px] font-extrabold uppercase tracking-widest text-text/40">
            Built in
          </span>
          <span className="text-[13px] font-semibold text-text">Guest details</span>
          <span className="text-[10.5px] text-text/40">Name, contact &amp; attendance</span>
        </button>
        )}

        <button
          type="button"
          onClick={goToReplies}
          className="flex min-w-[128px] flex-1 flex-col gap-0.5 rounded-xl border border-sect-guests
                     bg-sect-guests/10 px-3 py-2.5 text-left transition-colors hover:bg-sect-guests/15"
        >
          <span className="text-[9.5px] font-extrabold uppercase tracking-widest text-text/40">
            Step 2
          </span>
          <span className="text-[13px] font-semibold text-sect-guests">Replies</span>
          <span className="text-[10.5px] text-text/55">{repliesLine}</span>
        </button>
      </div>

      <MoveToNewDesigner key={eventId} variant="card" eventId={eventId} event={event} replyCount={rsvps.length} questionCount={formFields.length} />

      <p className="-mt-3 text-[12px] text-text/55">
        Main path: Design invite → Preview → Publish &amp; Share → Replies. Preview and publish happen in the designer.
      </p>

      {/* ─── Stats ───────────────────────────────────────────────────────── */}
      {/* Units are in the labels. Replies is a row count of RSVPs ONLY: a decline
          is a reply, a guest you added yourself is not. "People" are pax sums,
          kept apart: coming (from replies), added by you, and the seats both
          need together. A decline never enters the seat pool. No "waiting on"
          figure: how many invites went out is unknown, so a pending number or a
          reply rate would be invented. */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3" data-testid="guest-stats">
        <StatsCard
          label="Replies"
          value={summary.replies}
          variant="primary"
          size="sm"
          icon={<UserGroupIcon className="h-4 w-4" />}
        />
        <StatsCard
          label="People coming"
          value={summary.attendingPax}
          variant="success"
          size="sm"
          icon={<CheckCircleIcon className="h-4 w-4" />}
        />
        <StatsCard
          label="Can’t make it (replies)"
          value={summary.declinedParties}
          variant="secondary"
          size="sm"
          icon={<ExclamationCircleIcon className="h-4 w-4" />}
        />
        <StatsCard
          label="Added by you (people)"
          value={summary.manualPax}
          variant="accent"
          size="sm"
          icon={<PencilIcon className="h-4 w-4" />}
        />
        <StatsCard
          label="Seats needed (people)"
          value={summary.totalSeatNeed}
          variant="primary"
          size="sm"
          icon={<UserGroupIcon className="h-4 w-4" />}
        />
        <StatsCard
          label="No table yet (people)"
          value={summary.unassignedPax}
          variant="warning"
          size="sm"
          icon={<ExclamationCircleIcon className="h-4 w-4" />}
        />
      </div>
      <p className="-mt-3 text-[11.5px] text-text/45">
        Replies counts invite replies only. “Added by you” and the seat totals include guests you
        entered yourself.
      </p>

      {/* ─── Filters + search ────────────────────────────────────────────── */}
      <div className="flex flex-col gap-3">
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text/35" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name…"
            aria-label="Search guests by name"
            className="w-full rounded-xl border border-primary/15 bg-white py-2.5 pl-9 pr-3 text-sm
                       text-text placeholder-text/35 focus:border-primary/40 focus:outline-none
                       focus:ring-2 focus:ring-primary/20"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilter(f.key)}
              aria-pressed={filter === f.key}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
                filter === f.key
                  ? "bg-primary text-white"
                  : "border border-primary/15 bg-white text-text/60 hover:border-primary/40 hover:text-text"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div ref={listRef} className="scroll-mt-4" />
      {/* ─── The list ────────────────────────────────────────────────────── */}
      {visible.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-primary/10 bg-white px-6 py-12 text-center">
          <span className="grid h-16 w-16 place-items-center rounded-2xl bg-sect-guests/12">
            <UserGroupIcon className="h-8 w-8 text-sect-guests" />
          </span>
          <p className="font-semibold text-text">
            {parties.length === 0 ? "Nobody on the list yet" : "Nobody matches that"}
          </p>
          <p className="max-w-[34ch] text-sm text-text/55">
            {parties.length === 0
              ? "Share your invite and replies will land here. You can also add someone yourself."
              : "Try a different filter, or clear your search."}
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-primary/10 overflow-hidden rounded-2xl border border-primary/10 bg-white">
          {visible.map((party) => {
            const isOpen = expanded === party.key;
            const answers = answersOf(party.rsvp);
            const guestKey = party.guest?.guestId ?? party.guest?.id;

            return (
              <li key={party.key}>
                <button
                  type="button"
                  onClick={() => setExpanded(isOpen ? null : party.key)}
                  aria-expanded={isOpen}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left"
                >
                  <span className="grid h-10 w-10 flex-shrink-0 place-items-center rounded-full bg-sect-guests/12 text-[13px] font-bold text-sect-guests">
                    {party.name.slice(0, 2).toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14.5px] font-semibold text-text">
                      {party.name}
                    </span>
                    <span className="block text-[12.5px] text-text/55">
                      {/* `pax` is the whole party, the guest included, so it
                          is a seat count, not a plus-one count. "Bringing 1"
                          read as "them plus one". Matches the seating page. */}
                      {party.state === "notComing"
                        ? "Not coming"
                        : `${party.pax} seat${party.pax === 1 ? "" : "s"}`}
                      {party.phoneNo ? ` · ${party.phoneNo}` : ""}
                      {/* No RSVP behind it: the host typed this one in. */}
                      {!party.rsvp ? " · Added by you" : ""}
                    </span>
                  </span>

                  <StatusPill party={party} />

                  <ChevronDownIcon
                    className={`h-4 w-4 flex-shrink-0 text-text/35 transition-transform ${
                      isOpen ? "rotate-180" : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {/* ─── Expanded: their reply, seat and pass ────────────── */}
                {isOpen && (
                  <div className="flex flex-col gap-3 border-t border-primary/10 bg-accent/40 px-4 py-3">
                    {/* Seat + pass. One pass covers the whole party. */}
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full px-2.5 py-1 text-[11.5px] font-semibold ${
                          party.table
                            ? "bg-sect-seating/15 text-sect-seating"
                            : "bg-sect-home/15 text-sect-home"
                        }`}
                      >
                        {party.table ?? "No table yet"}
                      </span>
                      {guestKey && <QrStatusBadge status={qrStatusOf(qrMap.get(guestKey))} />}
                      {party.guest?.guestCode && (
                        <span className="font-mono text-[11px] text-text/45">
                          {party.guest.guestCode}
                        </span>
                      )}
                    </div>

                    {answers.length > 0 && (
                      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                        {answers.map((a) => (
                          <div key={a.questionId} className="contents">
                            <dt className="text-[12px] font-semibold text-text/50">
                              {a.label}
                              {a.hidden ? " (hidden)" : ""}
                            </dt>
                            <dd
                              className={`text-[12px] ${
                                a.answered ? "text-text/80" : "italic text-text/40"
                              }`}
                            >
                              {a.text}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    )}

                    {party.remarks && (
                      <p className="text-[12.5px] italic text-text/60">“{party.remarks}”</p>
                    )}

                    {!isReadOnly && (
                      <div className="flex flex-wrap gap-2">
                        {party.state === "needsSeat" && (
                          <Button
                            variant="primary"
                            className="!px-3 !py-1.5 !text-xs"
                            onClick={() => navigate("/app/tables/v3")}
                          >
                            Give them a seat
                          </Button>
                        )}
                        {party.rsvp && (
                          <Button
                            variant="secondary"
                            className="!px-3 !py-1.5 !text-xs"
                            onClick={() => setModal({ open: true, rsvp: party.rsvp })}
                          >
                            <PencilIcon className="mr-1.5 h-3.5 w-3.5" />
                            Edit their reply
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {!isReadOnly && (
        <Button variant="secondary" className="w-full" onClick={() => setModal({ open: true })}>
          + Add someone
        </Button>
      )}

      {/* Deletion stays in planner mode: it goes through the RSVP module, which
          also soft-deletes the Guest row and unseats the party.
          Hidden in the demo, where CoupleShell removes the advanced-view switch —
          the hint would point at a control that isn't on screen. */}
      {!demo && (
        <p className="text-center text-[11.5px] text-text/40">
          Need bulk import, exports, or to remove someone? Switch to Planner at the top of
          the page.
        </p>
      )}

      <DemoGate
        isOpen={exportGate}
        onClose={() => setExportGate(false)}
        action="export your guest list"
        reason="Exports pull your real guest list out of My Big Days as a spreadsheet, so there has to be an account holding it."
        source="guest_export"
      />

      <DemoGate
        isOpen={inviteGate}
        onClose={() => setInviteGate(false)}
        action="design your invite"
        reason="The invite designer opens in its own tab and publishes a link guests can reply to, so it needs an account to publish from."
        source="design_invite"
      />

      <RsvpFormModal
        isOpen={modal.open}
        onClose={() => setModal({ open: false })}
        eventId={eventId!}
        initial={modal.rsvp}
        initialAnswers={modal.rsvp?.answers ?? []}
        onSave={async (data, id) => {
          try {
            if (id) await updateRsvp.mutateAsync({ rsvpGuid: id, ...data });
            else await createRsvp.mutateAsync(data);
            qc.invalidateQueries({ queryKey: ["rsvps", eventId] });
            qc.invalidateQueries({ queryKey: ["guests", eventId] });
          } catch (err) {
            console.error("Couple guests save error", err);
            throw err; // the modal stays open and shows the error
          }
        }}
      />
    </div>
  );
}
