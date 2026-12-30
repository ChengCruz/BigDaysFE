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

import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";

import { PageLoader } from "../../atoms/PageLoader";
import { ErrorState } from "../../atoms/ErrorState";
import { Dropdown, DropdownItem } from "../../atoms/Dropdown";
import { NoEventsState } from "../../molecules/NoEventsState";
import { RsvpFormModal } from "../../molecules/RsvpFormModal";
import QrStatusBadge from "../../molecules/QrStatusBadge";
import { StudioButton, StudioChoice, StudioEmpty, StudioExpandRow, StudioMetrics, StudioPage, StudioTag } from "../../studio/Studio";
import { ReplyDetail } from "../RSVPs/ReplyDetail";
import { ManageInvitationDialog } from "./ManageInvitationDialog";

import { useRsvpDesign } from "../../../api/hooks/useRsvpDesignApi";
import { MoveToNewDesigner } from "../../organisms/MoveToNewDesigner";
import { questionsInDesigner, questionsLine } from "../../../utils/questionsHome";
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

type Filter = "all" | "coming" | "needsSeat" | "declined";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "Everyone" },
  { value: "coming", label: "Coming" },
  { value: "needsSeat", label: "No table yet" },
  { value: "declined", label: "Declined" },
];

function qrStatusOf(token: QrToken | undefined): QrStatus {
  if (!token) return "None";
  if (token.checkedInAt) return "CheckedIn";
  if (token.isRevoked) return "Revoked";
  return "Generated";
}

const seatsOf = (pax: number) => `${pax} seat${pax === 1 ? "" : "s"}`;

/** Where a coming party sits, in words. */
function seatLine(party: Party): string {
  if (party.state === "awaitingGuest") return "Just replied";
  return party.table ?? (party.state === "seated" ? "Seated" : "No table yet");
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
  // Only a CONFIRMED answer says published or not published.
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
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [manageOpen, setManageOpen] = useState(false);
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

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return parties.filter((p) => {
      const okFilter =
        filter === "all" ||
        (filter === "coming" && p.state !== "notComing") ||
        (filter === "needsSeat" && p.state === "needsSeat") ||
        (filter === "declined" && p.state === "notComing");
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

  const published = !designError && design?.isPublished === true;
  // Loading, failed or unknown is neither: no setup card and no status.
  const notPublished = !designLoading && !designError && (design === null || design?.isPublished === false);
  const liveHref = published && event?.slug ? `/rsvp/${event.slug}` : undefined;
  const questions =
    formFieldsLoading || formFieldsError ? undefined : (questionsLine(formFields) ?? "Basic RSVP only");

  const toggle = (key: string) =>
    setOpened((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  return (
    <StudioPage
      title="Your guests"
      actions={!isReadOnly && <StudioButton tone="primary" onClick={() => setModal({ open: true })}>+ Add someone</StudioButton>}
    >
      {formFieldsError && (
        <p role="alert" className="st-panel st-pad text-red-700">
          Couldn’t load your questions.{" "}
          <StudioButton tone="link" onClick={() => void refetchFormFields()}>Retry</StudioButton>
        </p>
      )}

      {parties.length === 0 ? (
        <>
          <MoveToNewDesigner key={eventId} variant="card" eventId={eventId} event={event} replyCount={rsvps.length} questionCount={formFields.length} />
          <StudioEmpty title="Who’s on your list?" text="Add someone above or publish your invitation to collect replies.">
            <StudioButton tone="soft" onClick={() => setManageOpen(true)}>
              {notPublished ? "Design invitation" : "Manage invitation"}
            </StudioButton>
          </StudioEmpty>
        </>
      ) : (
        <>
          {notPublished && (
            <div className="st-panel st-pad" data-testid="invitation-setup">
              <h2 className="st-h3">Get your invitation ready</h2>
              <p className="my-2">Design your invite, choose your questions, then preview and publish it.</p>
              <StudioButton tone="soft" onClick={() => setManageOpen(true)}>Open designer</StudioButton>
            </div>
          )}

          <div className="st-between">
            {notPublished || designLoading ? (
              <span />
            ) : (
              <StudioButton tone="link" onClick={() => setManageOpen(true)}>Manage invitation</StudioButton>
            )}
            <Dropdown trigger={<StudioButton tone="plain">Export</StudioButton>}>
              <DropdownItem onClick={handleExportXlsx}>Export as XLSX</DropdownItem>
              <DropdownItem onClick={handleExportCsv}>Export as CSV</DropdownItem>
              <DropdownItem onClick={() => navigate("/app/guests/print")}>Print check-in sheet</DropdownItem>
            </Dropdown>
          </div>

          <MoveToNewDesigner key={eventId} variant="card" eventId={eventId} event={event} replyCount={rsvps.length} questionCount={formFields.length} />

          {/* Seats are pax sums, Replies is a row count of RSVPs. */}
          <div data-testid="guest-stats" className="grid gap-1">
            <StudioMetrics
              items={[
                { value: summary.totalSeatNeed, label: "Seats needed" },
                { value: summary.unassignedPax, label: "Without a table" },
                { value: summary.replies, label: "Replies" },
              ]}
            />
            <details className="st-details">
              <summary>See breakdown</summary>
              <div className="st-detail">
                <p>
                  {summary.attendingParties} {summary.attendingParties === 1 ? "reply" : "replies"} coming · {seatsOf(summary.attendingPax)} · {summary.declinedParties} declined.
                </p>
                {summary.manualParties > 0 && (
                  <p>
                    {summary.manualParties} {summary.manualParties === 1 ? "guest" : "guests"} without an RSVP · {seatsOf(summary.manualPax)}.
                  </p>
                )}
                <p>{summary.totalSeatNeed - summary.unassignedPax} seated · {summary.unassignedPax} without a table.</p>
              </div>
            </details>
          </div>

          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name"
            aria-label="Search guests by name"
            className="st-input"
          />
          <StudioChoice look="chips" label="Show" options={FILTERS} value={filter} onChange={setFilter} />

          {visible.length === 0 ? (
            <StudioEmpty title="No matches" text="Try a different name or filter.">
              <StudioButton onClick={() => { setSearch(""); setFilter("all"); }}>Clear filters</StudioButton>
            </StudioEmpty>
          ) : (
            <ul className="st-panel [&>li+li]:border-t [&>li+li]:border-[var(--st-line)]">
              {visible.map((party) => {
                const comingParty = party.state !== "notComing";
                const guestKey = party.guest?.guestId ?? party.guest?.id;
                return (
                  <li key={party.key}>
                    <StudioExpandRow
                      open={opened.has(party.key)}
                      onToggle={() => toggle(party.key)}
                      summary={
                        <>
                          <span className="st-initial" aria-hidden="true">{party.name.slice(0, 1).toUpperCase()}</span>
                          <span className="st-grow">
                            <span className="st-name">{party.name}</span>
                            <span className="st-small">
                              {!party.rsvp ? "No RSVP" : comingParty ? "Replied" : "Declined"}
                            </span>
                          </span>
                          <span className="st-end">
                            {comingParty ? (
                              <>
                                <span className="block">{seatsOf(party.pax)}</span>
                                <span className="st-small">{seatLine(party)}</span>
                              </>
                            ) : (
                              <StudioTag tone="quiet">Declined</StudioTag>
                            )}
                          </span>
                        </>
                      }
                    >
                      <ReplyDetail
                        name={party.name}
                        phone={party.phoneNo}
                        status={comingParty ? `Coming · ${seatsOf(party.pax)} · ${seatLine(party)}` : "Declined"}
                        answers={answersOf(party.rsvp)}
                        message={party.remarks}
                      >
                        {/* One pass covers the whole party. */}
                        {guestKey && <QrStatusBadge status={qrStatusOf(qrMap.get(guestKey))} />}
                        {party.guest?.guestCode && <span className="st-sub font-mono">{party.guest.guestCode}</span>}
                        {!isReadOnly && party.state === "needsSeat" && (
                          <StudioButton tone="primary" onClick={() => navigate("/app/tables/v3")}>Give them a seat</StudioButton>
                        )}
                        {!isReadOnly && party.rsvp && (
                          <StudioButton onClick={() => setModal({ open: true, rsvp: party.rsvp })}>Edit RSVP</StudioButton>
                        )}
                      </ReplyDetail>
                    </StudioExpandRow>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      {/* Deletion stays in planner mode: it goes through the RSVP module, which
          also soft-deletes the Guest row and unseats the party.
          Hidden in the demo, where CoupleShell removes the advanced-view switch,
          so the hint would point at a control that isn't on screen. */}
      {!demo && (
        <p className="st-sub text-center">
          Need bulk import or to remove someone? Switch to Planner at the top of the page.
        </p>
      )}

      {manageOpen && (
        <ManageInvitationDialog
          eventId={eventId}
          inDesigner={inDesigner}
          status={published ? "Published" : notPublished ? "Draft" : undefined}
          questions={questions}
          liveHref={liveHref}
          onDemoDesign={demo ? () => { setManageOpen(false); setInviteGate(true); } : undefined}
          onClose={() => setManageOpen(false)}
        />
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
        addSomeone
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
    </StudioPage>
  );
}
