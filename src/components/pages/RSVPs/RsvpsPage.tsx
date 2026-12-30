// src/components/pages/Rsvps/RsvpsPage.tsx
import { PageLoader } from "../../atoms/PageLoader";
import { ErrorState } from "../../atoms/ErrorState";
import { useState } from "react";
import { ExternalLinkIcon } from "@heroicons/react/solid";
import {
  useRsvpsApi,
  useCreateRsvp,
  useUpdateRsvp,
  useDeleteRsvp,
  type Rsvp,
} from "../../../api/hooks/useRsvpsApi";
import { useFormFields } from "../../../api/hooks/useFormFieldsApi";
import { resolveAnswers } from "../../../utils/guestSummary";
import { useEventRsvpInternal } from "../../../api/hooks/useEventsApi";
import { useTablesApi } from "../../../api/hooks/useTablesApi";
import { useGuestsApi } from "../../../api/hooks/useGuestsApi";
import { RsvpFormModal } from "../../molecules/RsvpFormModal";
import { ImportRsvpsModal } from "../../molecules/ImportRsvpsModal";
import { DeleteConfirmationModal } from "../../molecules/DeleteConfirmationModal";
import { Dropdown, DropdownItem } from "../../atoms/Dropdown";
import { useEventContext } from "../../../context/EventContext";
import { useAuth } from "../../../api/hooks/useAuth";
import { useQueryClient } from "@tanstack/react-query";
import { NoEventsState } from "../../molecules/NoEventsState";
import { MoveToNewDesigner } from "../../organisms/MoveToNewDesigner";
import { designerQuestions, questionsInDesigner, questionsLine } from "../../../utils/questionsHome";
import { StudioButton, StudioChoice, StudioEmpty, StudioExpandRow, StudioMetrics, StudioPage, StudioTag, stBtn } from "../../studio/Studio";
import { ReplyDetail } from "./ReplyDetail";
import { buildRsvpRows } from "../../../utils/rsvpExport";
import { downloadCsv, downloadXlsx } from "../../../utils/exportUtils";

type Filter = "all" | "coming" | "declined";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "coming", label: "Coming" },
  { value: "declined", label: "Declined" },
];
const VIEWS: { value: "list" | "grid"; label: string }[] = [
  { value: "list", label: "List" },
  { value: "grid", label: "Grid" },
];

// ?? not ||: a decline is a real 0.
const paxOf = (r: Rsvp) => r.noOfPax ?? 0;
const phoneOf = (r: Rsvp) => (r.phoneNo ? (r.phoneNo.startsWith("+") ? r.phoneNo : "+" + r.phoneNo) : undefined);

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function RsvpsPage() {
  const { eventId, event, eventsLoading } = useEventContext()!;
  const { data: rsvps = [], isLoading, isError, refetch: refetchRsvps } = useRsvpsApi(eventId!);
  const createRsvp = useCreateRsvp(eventId!);
  const updateRsvp = useUpdateRsvp(eventId!);
  const deleteRsvp = useDeleteRsvp(eventId!);
  const { data: formFields = [], isLoading: formFieldsLoading } = useEventRsvpInternal(eventId ?? undefined);
  // Full management list (hidden questions included) so a hidden or deleted
  // question's answer keeps a label instead of vanishing.
  const { data: allQuestions = [] } = useFormFields(eventId ?? undefined);
  const inDesigner = questionsInDesigner(event);
  const { data: tables = [] } = useTablesApi(eventId!);
  const { data: guests = [], isSuccess: guestsKnown } = useGuestsApi(eventId!);
  const { user } = useAuth();
  const actor = user?.id ?? user?.name ?? "System";
  const qc = useQueryClient();

  const [modal, setModal] = useState<{ open: boolean; rsvp?: Rsvp }>({ open: false });
  const [deleteModal, setDeleteModal] = useState<{ open: boolean; rsvp: Rsvp | null }>({ open: false, rsvp: null });

  const [importModalOpen, setImportModalOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [viewMode, setViewMode] = useState<"list" | "grid">("list");
  const [filter, setFilter] = useState<Filter>("all");
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());

  if (eventsLoading) return <PageLoader message="Loading..." />;
  if (!eventId) return <NoEventsState title="No Events to Manage RSVPs" message="Create your first event to start managing guest responses and invitations." />;
  if (isLoading) return <PageLoader message="Loading RSVPs..." />;
  if (isError) return <ErrorState message="Failed to load RSVPs." onRetry={() => void refetchRsvps()} />;

  const handleDelete = (rsvp: Rsvp) => setDeleteModal({ open: true, rsvp });
  const handleCancelDelete = () => setDeleteModal({ open: false, rsvp: null });
  const handleConfirmDelete = async () => {
    if (!deleteModal.rsvp) return;
    try {
      await deleteRsvp.mutateAsync({
        rsvpGuid: deleteModal.rsvp.rsvpGuid ?? deleteModal.rsvp.rsvpId ?? deleteModal.rsvp.id,
        eventId: eventId!,
      });
      setDeleteModal({ open: false, rsvp: null });
    } catch (error) {
      console.error("Failed to delete RSVP:", error);
    }
  };

  const term = searchTerm.trim().toLowerCase();
  const filtered = rsvps.filter(
    (r) =>
      (filter === "all" || (filter === "coming" ? paxOf(r) > 0 : paxOf(r) <= 0)) &&
      (r.guestName ?? "").toLowerCase().includes(term)
  );

  const comingPax = rsvps.reduce((n, r) => n + Math.max(0, paxOf(r)), 0);
  const declined = rsvps.filter((r) => paxOf(r) <= 0).length;

  const exportRows = () => buildRsvpRows({ rsvps, guests, tables, formFields });

  const handleExportXlsx = () => downloadXlsx(exportRows(), `rsvps-event-${eventId}.xlsx`, "RSVPs");
  const handleExportCsv = () => downloadCsv(exportRows(), `rsvps-event-${eventId}.csv`);

  // Seat as the couple guest list reads it: the RSVP's own Guest row. Nothing while it is not known.
  const seatOf = (r: Rsvp) => {
    if (!guestsKnown) return undefined;
    const tableId = guests.find((g) => g.rsvpId === r.id)?.tableId;
    return tableId ? tables.find((t) => t.id === tableId)?.name : "No table yet";
  };

  const toggle = (id: string) =>
    setOpened((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const row = (r: Rsvp) => {
    const pax = paxOf(r);
    return (
      <StudioExpandRow
        open={opened.has(r.id)}
        onToggle={() => toggle(r.id)}
        summary={
          <>
            <span className="st-initial" aria-hidden="true">{(r.guestName ?? "").slice(0, 1).toUpperCase()}</span>
            <span className="st-grow">
              <span className="st-name">{r.guestName}</span>
              {phoneOf(r) && <span className="st-small">{phoneOf(r)}</span>}
            </span>
            <span className="st-end">{pax > 0 ? `${pax} pax` : <StudioTag tone="quiet">Declined</StudioTag>}</span>
          </>
        }
      >
        <ReplyDetail
          name={r.guestName}
          phone={phoneOf(r)}
          status={pax > 0 ? ["Coming", `${pax} pax`, seatOf(r)].filter(Boolean).join(" · ") : "Declined"}
          // Labelled from the full question list: hidden ones are tagged, deleted ones read "Question #ID".
          answers={resolveAnswers(r.answers, allQuestions)}
          message={r.remarks}
        >
          <StudioButton onClick={() => setModal({ open: true, rsvp: r })}>Edit RSVP</StudioButton>
          <StudioButton tone="danger" onClick={() => handleDelete(r)}>Delete RSVP</StudioButton>
        </ReplyDetail>
      </StudioExpandRow>
    );
  };

  return (
    <>
      <StudioPage
        title={<span data-tour="rsvps-header">RSVPs</span>}
        actions={
          <div data-tour="rsvps-actions">
            <StudioButton tone="primary" onClick={() => setModal({ open: true })}>+ New RSVP</StudioButton>
          </div>
        }
      >
        {rsvps.length > 0 && (
          <div data-tour="rsvps-stats">
            <StudioMetrics
              items={[
                { value: rsvps.length, label: "Replies" },
                { value: comingPax, label: "People coming" },
                { value: declined, label: "Declined" },
              ]}
            />
          </div>
        )}

        <MoveToNewDesigner key={eventId} variant="strip" eventId={eventId} event={event} replyCount={rsvps.length} questionCount={allQuestions.length} />

        {inDesigner && (
          <div data-testid="questions-strip" className="st-panel st-pad st-between">
            <div className="st-grow basis-[200px]">
              <b>What guests are asked</b>
              <span className="st-small">Name, contact and attendance, plus {questionsLine(allQuestions) ?? "no extra questions"}</span>
            </div>
            <a href={designerQuestions(eventId)} target="_blank" rel="noopener noreferrer" className={stBtn("link")}>
              Edit questions in designer<ExternalLinkIcon className="h-3.5 w-3.5 opacity-60" aria-hidden="true" />
            </a>
          </div>
        )}

        {rsvps.length === 0 ? (
          <StudioEmpty title="No replies yet" text="Share your invitation or add a reply above.">
            <StudioButton onClick={() => setImportModalOpen(true)}>Import</StudioButton>
          </StudioEmpty>
        ) : (
          <>
            <div className="st-between">
              <StudioChoice label="View" options={VIEWS} value={viewMode} onChange={setViewMode} />
              <div className="st-tools">
                <StudioButton onClick={() => setImportModalOpen(true)}>Import</StudioButton>
                <Dropdown trigger={<StudioButton>Export</StudioButton>}>
                  <DropdownItem onClick={handleExportXlsx}>Export as XLSX</DropdownItem>
                  <DropdownItem onClick={handleExportCsv}>Export as CSV</DropdownItem>
                </Dropdown>
              </div>
            </div>
            <input
              data-tour="rsvps-search"
              type="search"
              placeholder="Search by name"
              aria-label="Search by name"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="st-input"
            />
            <StudioChoice look="chips" label="Attendance" options={FILTERS} value={filter} onChange={setFilter} />

            {filtered.length === 0 ? (
              <StudioEmpty title="No matches" text="Try a different name or filter.">
                <StudioButton onClick={() => { setSearchTerm(""); setFilter("all"); }}>Clear filters</StudioButton>
              </StudioEmpty>
            ) : viewMode === "list" ? (
              <ul className="st-panel [&>li+li]:border-t [&>li+li]:border-[var(--st-line)]">
                {filtered.map((r) => <li key={r.id}>{row(r)}</li>)}
              </ul>
            ) : (
              <ul className="grid items-start gap-3 md:grid-cols-2">
                {filtered.map((r) => <li key={r.id} className="st-panel">{row(r)}</li>)}
              </ul>
            )}
          </>
        )}
      </StudioPage>

      <RsvpFormModal
        isOpen={modal.open}
        onClose={() => setModal({ open: false })}
        initial={modal.rsvp}
        initialAnswers={modal.rsvp?.answers ?? []}
        eventId={eventId!}
        onSave={async (data, id) => {
          try {
            if (id) {
              await updateRsvp.mutateAsync({ rsvpGuid: id, ...data });
            } else {
              await createRsvp.mutateAsync(data);
            }
            qc.invalidateQueries({ queryKey: ["rsvps", eventId] });
          } catch (err) {
            console.error("RSVP save error", err);
            throw err; // the modal stays open and shows the error
          }
        }}
      />

      <DeleteConfirmationModal
        isOpen={deleteModal.open}
        isDeleting={deleteRsvp.isPending}
        onConfirm={handleConfirmDelete}
        onCancel={handleCancelDelete}
        title="Delete RSVP?"
        description="Are you sure you want to delete this RSVP? This will permanently remove it from your guest list."
      >
        {deleteModal.rsvp && (
          <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-4 border border-gray-100 dark:border-gray-700">
            <p className="font-medium text-gray-800 dark:text-gray-100 mb-1">{deleteModal.rsvp.guestName}</p>
            {deleteModal.rsvp.phoneNo && (
              <p className="text-xs text-gray-500 dark:text-gray-400">Phone: {deleteModal.rsvp.phoneNo.startsWith("+") ? deleteModal.rsvp.phoneNo : "+" + deleteModal.rsvp.phoneNo}</p>
            )}
            {deleteModal.rsvp.noOfPax != null && (
              <p className="text-xs text-gray-500 dark:text-gray-400">{deleteModal.rsvp.noOfPax > 0 ? `Pax: ${deleteModal.rsvp.noOfPax}` : "Declined"}</p>
            )}
          </div>
        )}
      </DeleteConfirmationModal>

      <ImportRsvpsModal
        isOpen={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        eventId={eventId!}
        eventTitle={event?.title ?? "event"}
        formFields={formFields}
        formFieldsLoading={formFieldsLoading}
        existingRsvps={rsvps}
        actor={actor}
        onImportComplete={() => qc.invalidateQueries({ queryKey: ["rsvps", eventId] })}
      />
    </>
  );
}
