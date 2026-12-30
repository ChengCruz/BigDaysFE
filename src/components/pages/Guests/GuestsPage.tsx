// src/components/pages/Guests/GuestsPage.tsx
import { PageLoader } from "../../atoms/PageLoader";
import { ErrorState } from "../../atoms/ErrorState";
import { useState, useMemo, useCallback, useDeferredValue } from "react";
import { Link, useNavigate } from "react-router";
import { LightBulbIcon } from "@heroicons/react/solid";
import { useAuth } from "../../../api/hooks/useAuth";
import {
  useGuestsApi,
  useAssignGuestToTable,
  useUnassignGuestFromTable,
  type Guest,
} from "../../../api/hooks/useGuestsApi";
import { useTablesApi } from "../../../api/hooks/useTablesApi";
import { useQrListApi, useGenerateQrApi, useRevokeQrApi } from "../../../api/hooks/useQrApi";
import { useBudgetsApi } from "../../../api/hooks/useBudgetApi";
import { useTransactionsApi } from "../../../api/hooks/useTransactionApi";
import { Button } from "../../atoms/Button";
import { useEventContext } from "../../../context/EventContext";
import toast from "react-hot-toast";
import { GuestFormModal } from "./GuestFormModal";
import { GiftFormModal } from "./GiftFormModal";
import { NoEventsState } from "../../molecules/NoEventsState";
import { DeleteConfirmationModal } from "../../molecules/DeleteConfirmationModal";
import { Modal } from "../../molecules/Modal";
import { guestPax } from "../../../utils/guestSummary";
import { GuestHelpModal } from "../../molecules/GuestHelpModal";
import QrImageModal from "../../molecules/QrImageModal";
import type { QrToken, QrStatus } from "../../../types/qr";
import { CURRENCY_CONFIG } from "../../../types/budget";
import type { Currency } from "../../../types/budget";
import { buildGuestRows } from "../../../utils/guestExport";
import { downloadCsv, downloadXlsx } from "../../../utils/exportUtils";
import { StudioButton, StudioDialog, StudioEmpty, StudioMetrics, StudioPage, stBtn } from "../../studio/Studio";
import { useMediaQuery } from "../RSVPs/designer/useIsNarrow";
import { GuestList, type GuestActions, type GuestRowData } from "./GuestList";
import { displayName, formatPhone } from "./guestLabels";
import { AssignTableChoices } from "./GuestDialogs";

function getQrStatus(token: QrToken | undefined): QrStatus {
  if (!token) return "None";
  if (token.checkedInAt) return "CheckedIn";
  if (token.isRevoked) return "Revoked";
  return "Generated";
}

function buildWaMessage(guestName: string, eventTitle: string): string {
  return `Hi ${guestName}! You're warmly invited to celebrate ${eventTitle} with us. Looking forward to seeing you! 🎉`;
}

export default function GuestsPage() {
  // ─── All hooks first (React Rules of Hooks) ─────────────────────────────────────────
  const navigate = useNavigate();
  const { userRole } = useAuth();
  const isReadOnly = userRole === 6;
  const { eventId, eventsLoading, event } = useEventContext()!;
  const { data: guests = [], isLoading: guestsLoading, isError: guestsError, refetch: refetchGuests } = useGuestsApi(eventId!);
  const { data: tables = [], isLoading: tablesLoading } = useTablesApi(eventId!);
  const assignGuestToTable = useAssignGuestToTable(eventId!);
  const unassignGuestFromTable = useUnassignGuestFromTable(eventId!);
  const { data: qrTokens = [] } = useQrListApi(eventId!);
  const { data: budget } = useBudgetsApi(eventId!);
  const { data: transactions = [] } = useTransactionsApi(budget?.walletGuid ?? "", eventId!);
  const generateQr = useGenerateQrApi();
  const revokeQr = useRevokeQrApi();

  const [guestTypeFilter, setGuestTypeFilter] = useState<string>("All");
  const [assignFilter, setAssignFilter] = useState<"all" | "assigned" | "unassigned">("all");
  const [searchTerm, setSearchTerm] = useState<string>("");
  // Filtering a long list follows the typing instead of blocking it.
  const deferredSearch = useDeferredValue(searchTerm);
  const narrow = useMediaQuery("(max-width: 1150px)");
  // One dialog stays mounted while it moves between steps, so focus returns to the row that opened it.
  const [sheet, setSheet] = useState<{ kind: "menu" | "assign" | "unassign"; guestId: string } | { kind: "export" } | null>(null);
  const [editing, setEditing] = useState<Guest | null>(null);
  const [qrModal, setQrModal] = useState<{ open: boolean; guest?: Guest; token?: string }>({ open: false });
  const [revokeConfirm, setRevokeConfirm] = useState<{ guest: Guest; token: string } | null>(null);
  const [giftModal, setGiftModal] = useState<{ open: boolean; guest?: Guest; currentAmount: number | null }>({
    open: false,
    currentAmount: null,
  });
  const [waModal, setWaModal] = useState<{ open: boolean; guest?: Guest; message: string }>({
    open: false,
    message: "",
  });
  const [helpModalOpen, setHelpModalOpen] = useState(false);

  // Gift map: guestCode → amount (joined from budget transactions)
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

  const stats = useMemo(() => {
    const seated = guests.filter((g) => g.tableId);
    const unseated = guests.filter((g) => !g.tableId);
    const pax = (list: Guest[]) => `${list.reduce((n, g) => n + guestPax(g), 0)} pax`;
    return [
      { label: "Total parties", value: guests.length, unit: pax(guests) },
      { label: "Assigned parties", value: seated.length, unit: pax(seated) },
      { label: "Unassigned parties", value: unseated.length, unit: pax(unseated) },
    ];
  }, [guests]);

  // Create table lookup map
  const tableMap = useMemo(() => {
    const map = new Map<string, string>();
    tables.forEach(table => {
      map.set(table.id, table.name);
    });
    return map;
  }, [tables]);

  // Compute assigned pax count per table from guests list
  const tableOccupancy = useMemo(() => {
    const map = new Map<string, number>();
    guests.forEach(g => {
      if (g.tableId) {
        map.set(g.tableId, (map.get(g.tableId) ?? 0) + guestPax(g));
      }
    });
    return map;
  }, [guests]);

  // QR token lookup map keyed by guestId
  const qrMap = useMemo(() => {
    const map = new Map<string, QrToken>();
    qrTokens.forEach(t => map.set(t.guestId, t));
    return map;
  }, [qrTokens]);

  // Filter guests
  const filteredGuests = useMemo(() => {
    return guests.filter((g) => {
      const okType = guestTypeFilter === "All" || g.guestType === guestTypeFilter;
      const okAssign =
        assignFilter === "all" ||
        (assignFilter === "assigned" && !!g.tableId) ||
        (assignFilter === "unassigned" && !g.tableId);
      const okSearch = displayName(g).toLowerCase().includes(deferredSearch.trim().toLowerCase());
      return okType && okAssign && okSearch;
    });
  }, [guests, guestTypeFilter, assignFilter, deferredSearch]);

  const rows = useMemo<GuestRowData[]>(() => {
    return filteredGuests.map((guest) => {
      const table = tables.find((t) => t.id === guest.tableId);
      const gift = giftMap.get(guest.guestCode ?? "");
      return {
        guest,
        tableName: guest.tableId ? tableMap.get(guest.tableId) || "Unknown Table" : undefined,
        overCapacity: !!table && (tableOccupancy.get(table.id) ?? 0) > table.capacity,
        qr: getQrStatus(qrMap.get(guest.guestId ?? guest.id)),
        gift: gift == null ? undefined : `${currencySymbol} ${gift.toLocaleString("en-MY", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`,
      };
    });
  }, [filteredGuests, tables, tableMap, tableOccupancy, qrMap, giftMap, currencySymbol]);

  const eventTitle = event?.title;
  const resetAssign = assignGuestToTable.reset;
  const actions = useMemo<GuestActions>(() => ({
    seat: (guest) => {
      resetAssign();
      setSheet({ kind: "assign", guestId: guest.id });
    },
    more: (guest) => setSheet({ kind: "menu", guestId: guest.id }),
    whatsApp: (guest) =>
      setWaModal({ open: true, guest, message: buildWaMessage(displayName(guest) || "Guest", eventTitle ?? "our event") }),
  }), [eventTitle, resetAssign]);

  const closeSheet = useCallback(() => setSheet(null), []);

  // ─── Early returns after hooks ─────────────────────────────────────────

  if (eventsLoading) return <PageLoader message="Loading..." />;
  if (!eventId) return <NoEventsState title="No Events for Guest Management" message="Create your first event to start adding and managing your guest list." />;

  if (guestsLoading || tablesLoading) return <PageLoader message="Loading guests..." />;
  if (guestsError) return <ErrorState message="Failed to load guests." onRetry={() => void refetchGuests()} />;

  const handleGenerateQr = () => {
    generateQr.mutate(eventId!, {
      onSuccess: (result) => {
        toast.success(`Generated ${result.generated} QR code${result.generated !== 1 ? "s" : ""}. ${result.skipped} skipped.`);
      },
      onError: () => {
        toast.error("Failed to generate QR codes");
      },
    });
  };

  // Exports every guest, not the filtered view: this is a backup, and a
  // partial one is worse than useless.
  const exportRows = () => buildGuestRows({ guests, tables, giftMap, currencySymbol });

  const handleExportXlsx = () => downloadXlsx(exportRows(), `guests-event-${eventId}.xlsx`, "Guests");
  const handleExportCsv = () => downloadCsv(exportRows(), `guests-event-${eventId}.csv`);

  const confirmRevoke = () => {
    if (!revokeConfirm) return;
    revokeQr.mutate({ token: revokeConfirm.token, eventId: eventId! }, {
      onSuccess: () => {
        toast.success(`QR code revoked for ${revokeConfirm.guest.guestName || revokeConfirm.guest.name}`);
        setRevokeConfirm(null);
      },
      onError: () => {
        toast.error("Failed to revoke QR code");
      },
    });
  };

  // Note: Guest deletion is not available in this module.
  // Guests can only be deleted through the RSVP module, as they are managed as part of RSVP records.

  // Handle assign table
  const handleAssignTable = (guest: Guest, tableId: string) => {
    const table = tables.find(t => t.id === tableId);
    const currentOccupancy = tableOccupancy.get(tableId) ?? 0;
    const partyPax = guestPax(guest);
    const willExceed = table && (currentOccupancy + partyPax) > table.capacity;

    assignGuestToTable.mutate({
      guestId: guest.guestId ?? guest.id,
      tableId: tableId,
    }, {
      onSuccess: () => {
        if (willExceed && table) {
          toast(`⚠️ ${table.name} is over capacity (${currentOccupancy + partyPax}/${table.capacity}). Guest assigned anyway.`, {
            duration: 4000,
            style: { background: "#fef3c7", color: "#92400e" },
          });
        } else {
          toast.success(`${displayName(guest)} assigned to table successfully`);
        }
        setSheet(null);
      },
      onError: () => {
        toast.error("Failed to assign guest to table");
      },
    });
  };

  const confirmUnassignTable = (guest: Guest) => {
    unassignGuestFromTable.mutate(guest.guestId ?? guest.id, {
      onSuccess: () => {
        toast.success(`${displayName(guest)} unassigned from table successfully`);
        setSheet(null);
      },
      onError: () => {
        toast.error("Failed to unassign guest from table");
      },
    });
  };

  const askUnassign = (guest: Guest) => {
    unassignGuestFromTable.reset();
    setSheet({ kind: "unassign", guestId: guest.id });
  };

  const sheetGuest = sheet && "guestId" in sheet ? guests.find((g) => g.id === sheet.guestId) : undefined;
  const sheetBusy = assignGuestToTable.isPending || unassignGuestFromTable.isPending;
  const sheetToken = sheetGuest ? qrMap.get(sheetGuest.guestId ?? sheetGuest.id) : undefined;
  const sheetQr = getQrStatus(sheetToken);
  const sheetGift = sheetGuest ? giftMap.get(sheetGuest.guestCode ?? "") ?? null : null;
  const fromMenu = (open: () => void) => () => {
    setSheet(null);
    open();
  };
  const clearFilters = () => {
    setSearchTerm("");
    setGuestTypeFilter("All");
    setAssignFilter("all");
  };

  return (
    <>
      <div data-tour="guests-header">
        <StudioPage
          title="Guests"
          actions={
            <StudioButton tone="plain" onClick={() => setHelpModalOpen(true)} aria-label="Open page tips">
              <LightBulbIcon className="h-4 w-4" />
              Tips
            </StudioButton>
          }
          sub={
            <>
              Guests appear here when an RSVP is coming.
              {/* Read-only crew have no RSVPs page to add one on. */}
              {!isReadOnly && (
                <>
                  {" "}Missing someone? <Link to="/app/rsvps" className={stBtn("link")}>Add an RSVP</Link>
                </>
              )}
            </>
          }
        >
          {guests.length === 0 ? (
            <StudioEmpty title="No guests yet" text="Everyone who is coming appears here once they reply.">
              {!isReadOnly && <Link to="/app/rsvps" className={stBtn()}>View RSVPs</Link>}
            </StudioEmpty>
          ) : (
            <>
              <div data-tour="guests-stats">
                <StudioMetrics items={stats} />
              </div>

              <div className="st-between">
                <Link to="/app/checkin" className={stBtn()}>Check-in</Link>
                <div className="st-tools">
                  {!isReadOnly && (
                    <StudioButton data-tour="guests-generate-qr" onClick={handleGenerateQr} disabled={generateQr.isPending}>
                      {generateQr.isPending ? "Generating..." : "Generate QR"}
                    </StudioButton>
                  )}
                  {/* Export stays available to crew: reading and printing the list is
                      exactly what they need at the door. */}
                  <StudioButton aria-haspopup="dialog" onClick={() => setSheet({ kind: "export" })}>Export</StudioButton>
                </div>
              </div>

              <div data-tour="guests-filters" className="grid grid-cols-2 gap-2">
                <input
                  type="search"
                  className="st-input col-span-2"
                  aria-label="Search by name"
                  placeholder="Search by name"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
                <select className="st-input" aria-label="Category" value={guestTypeFilter} onChange={(e) => setGuestTypeFilter(e.target.value)}>
                  <option value="All">All categories</option>
                  {["Family", "VIP", "Friend", "Other"].map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
                <select className="st-input" aria-label="Seating" value={assignFilter} onChange={(e) => setAssignFilter(e.target.value as typeof assignFilter)}>
                  <option value="all">All seating</option>
                  <option value="assigned">Assigned</option>
                  <option value="unassigned">No table yet</option>
                </select>
              </div>

              {rows.length === 0 ? (
                <StudioEmpty title="No matches" text="Try a different name or filter.">
                  <StudioButton onClick={clearFilters}>Clear filters</StudioButton>
                </StudioEmpty>
              ) : (
                <GuestList rows={rows} narrow={narrow} canEdit={!isReadOnly} actions={actions} />
              )}
            </>
          )}
        </StudioPage>
      </div>

      {sheet && (sheet.kind === "export" || sheetGuest) && (
        <StudioDialog
          backdropCloses
          title={
            sheet.kind === "export" ? "Export guest list"
              : sheet.kind === "assign" ? "Assign table"
              : sheet.kind === "unassign" ? "Remove from table?"
              : displayName(sheetGuest!)
          }
          busy={sheetBusy}
          onClose={closeSheet}
        >
          {sheet.kind === "export" && (
            <div className="grid gap-2">
              <StudioButton onClick={fromMenu(handleExportXlsx)}>Export as XLSX</StudioButton>
              <StudioButton onClick={fromMenu(handleExportCsv)}>Export as CSV</StudioButton>
              <StudioButton onClick={() => navigate("/app/guests/print")}>Print check-in sheet</StudioButton>
            </div>
          )}

          {sheet.kind === "menu" && sheetGuest && (
            <div className="grid gap-2">
              <StudioButton onClick={fromMenu(() => setEditing(sheetGuest))}>Edit guest</StudioButton>
              {sheetGuest.tableId && <StudioButton onClick={() => askUnassign(sheetGuest)}>Remove from table</StudioButton>}
              {budget && (
                <StudioButton onClick={fromMenu(() => setGiftModal({ open: true, guest: sheetGuest, currentAmount: sheetGift }))}>
                  {sheetGift != null ? "Edit gift" : "Record gift"}
                </StudioButton>
              )}
              {(sheetQr === "Generated" || sheetQr === "CheckedIn") && (
                <StudioButton onClick={fromMenu(() => setQrModal({ open: true, guest: sheetGuest, token: sheetToken!.token }))}>View QR</StudioButton>
              )}
              {sheetQr === "Generated" && (
                <StudioButton tone="danger" onClick={fromMenu(() => setRevokeConfirm({ guest: sheetGuest, token: sheetToken!.token }))}>Revoke QR</StudioButton>
              )}
              <Link to="/app/checkin" className={stBtn()}>Check-in</Link>
            </div>
          )}

          {sheet.kind === "assign" && sheetGuest && (
            <>
              <AssignTableChoices
                guest={sheetGuest}
                tables={tables}
                occupancy={tableOccupancy}
                busy={sheetBusy}
                onPick={(tableId) => handleAssignTable(sheetGuest, tableId)}
                onRemove={() => askUnassign(sheetGuest)}
              />
              {assignGuestToTable.isError && <p role="alert" className="mt-3 text-[#902f20]">Failed to assign guest to table. Please try again.</p>}
            </>
          )}

          {sheet.kind === "unassign" && sheetGuest && (
            <div className="grid gap-3">
              <p>
                Remove <strong>{displayName(sheetGuest)}</strong> from <strong>{tableMap.get(sheetGuest.tableId ?? "")}</strong>?
              </p>
              {unassignGuestFromTable.isError && <p role="alert" className="text-[#902f20]">Failed to unassign guest from table. Please try again.</p>}
              <div className="st-tools justify-end">
                <StudioButton disabled={sheetBusy} onClick={closeSheet}>Cancel</StudioButton>
                <StudioButton tone="primary" disabled={sheetBusy} onClick={() => confirmUnassignTable(sheetGuest)}>
                  {unassignGuestFromTable.isPending ? "Removing..." : "Remove from table"}
                </StudioButton>
              </div>
            </div>
          )}
        </StudioDialog>
      )}

      {/* QR Image Modal */}
      <QrImageModal
        isOpen={qrModal.open}
        guestName={qrModal.guest?.guestName ?? qrModal.guest?.name ?? ""}
        token={qrModal.token ?? ""}
        onClose={() => setQrModal({ open: false })}
      />

      {/* Revoke QR Confirmation Modal */}
      <DeleteConfirmationModal
        isOpen={!!revokeConfirm}
        isDeleting={revokeQr.isPending}
        title="Revoke QR Code"
        description="This will invalidate the guest's QR code. They will no longer be able to check in with it."
        onConfirm={confirmRevoke}
        onCancel={() => setRevokeConfirm(null)}
      >
        <p className="text-sm text-gray-700 dark:text-gray-300">
          Revoke QR code for <strong>{revokeConfirm?.guest.guestName || revokeConfirm?.guest.name}</strong>?
        </p>
      </DeleteConfirmationModal>

      {editing && <GuestFormModal guest={editing} eventId={eventId!} onClose={() => setEditing(null)} />}

      {/* Gift Recording Modal */}
      <GiftFormModal
        isOpen={giftModal.open}
        onClose={() => setGiftModal({ open: false, currentAmount: null })}
        guest={giftModal.guest ?? null}
        currentAmount={giftModal.currentAmount}
        eventGuid={eventId!}
        eventId={eventId!}
        currencySymbol={currencySymbol}
      />

      {/* WhatsApp Invite Modal */}
      <Modal
        isOpen={waModal.open}
        title="Send WhatsApp Invite"
        onClose={() => setWaModal({ open: false, message: "" })}
      >
        <div className="p-6 flex flex-col gap-4">
          <div className="text-sm text-gray-500 dark:text-gray-400">
            <span className="font-medium text-text">{waModal.guest?.guestName ?? waModal.guest?.name}</span>
            {waModal.guest?.phoneNo && (
              <span className="ml-2 font-mono">
                {formatPhone(waModal.guest.phoneNo)}
              </span>
            )}
          </div>

          <textarea
            value={waModal.message}
            onChange={(e) => setWaModal((prev) => ({ ...prev, message: e.target.value }))}
            rows={5}
            className="w-full border border-gray-200 dark:border-white/10 rounded-xl px-3 py-2 text-sm bg-white dark:bg-accent focus:outline-none focus:ring-2 focus:ring-primary/20 resize-none"
          />

          <div className="flex items-center justify-between gap-2">
            <button
              onClick={() => {
                navigator.clipboard.writeText(waModal.message).catch(() => {});
                toast.success("Message copied to clipboard");
              }}
              className="text-sm text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 transition underline underline-offset-2"
            >
              Copy text
            </button>

            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setWaModal({ open: false, message: "" })}>
                Cancel
              </Button>
              <button
                onClick={() => {
                  const phone = (waModal.guest?.phoneNo ?? "").replace(/\D/g, "");
                  const url = `https://wa.me/${phone}?text=${encodeURIComponent(waModal.message)}`;
                  window.open(url, "_blank");
                  setWaModal({ open: false, message: "" });
                }}
                className="px-4 py-2 rounded-lg bg-green-600 text-white text-sm font-medium hover:bg-green-700 transition-colors"
              >
                Open WhatsApp
              </button>
            </div>
          </div>
        </div>
      </Modal>

      <GuestHelpModal isOpen={helpModalOpen} onClose={() => setHelpModalOpen(false)} />
    </>
  );
}
