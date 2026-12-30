// The planner guest list: a table on wide screens, rows that open on narrower ones.
// Rows are memoised because real lists reach several hundred parties.
import { memo, useCallback, useState } from "react";
import type { Guest } from "../../../api/hooks/useGuestsApi";
import type { QrStatus } from "../../../types/qr";
import { guestPax } from "../../../utils/guestSummary";
import { StudioButton, StudioTag } from "../../studio/Studio";
import { displayName, formatPhone } from "./guestLabels";

export interface GuestActions {
  seat: (guest: Guest) => void;
  whatsApp: (guest: Guest) => void;
  more: (guest: Guest) => void;
}

export interface GuestRowData {
  guest: Guest;
  /** Absent when the party has no table yet. */
  tableName?: string;
  overCapacity: boolean;
  qr: QrStatus;
  gift?: string;
}

type RowProps = GuestRowData & { canEdit: boolean; actions: GuestActions };

const QR_LABEL: Record<QrStatus, string> = {
  None: "Not generated",
  Generated: "Ready",
  CheckedIn: "Checked in",
  Revoked: "Revoked",
};

/** A code with a dash is the seat code handed out with a table; the bare number is not shown. */
const seatCode = (g: Guest) => (g.guestCode?.includes("-") ? g.guestCode : "");

function SeatButton({ guest, tableName, overCapacity, canEdit, actions }: RowProps) {
  const current = tableName ?? "No table yet";
  if (!canEdit) return <span>{current}</span>;
  return (
    <StudioButton
      tone={tableName ? "plain" : "soft"}
      className="shrink-0"
      aria-label={`${current}${overCapacity ? ", over capacity" : ""}, assign table for ${displayName(guest)}`}
      onClick={() => actions.seat(guest)}
    >
      {tableName ? `${tableName}${overCapacity ? " · Over capacity" : " ▾"}` : "Assign table"}
    </StudioButton>
  );
}

function RowButtons({ guest, actions }: RowProps) {
  return (
    <div className="st-tools flex-nowrap">
      <StudioButton
        tone="link"
        disabled={!guest.phoneNo}
        title={guest.phoneNo ? "Send WhatsApp invite" : "No phone number"}
        aria-label={`WhatsApp ${displayName(guest)}${guest.phoneNo ? "" : " (no phone number)"}`}
        onClick={() => actions.whatsApp(guest)}
      >
        WhatsApp
      </StudioButton>
      <StudioButton className="st-btn-icon" aria-label={`Actions for ${displayName(guest)}`} aria-haspopup="dialog" onClick={() => actions.more(guest)}>
        •••
      </StudioButton>
    </div>
  );
}

const TableRow = memo(function TableRow(props: RowProps) {
  const { guest, qr, gift, canEdit } = props;
  const contact = [formatPhone(guest.phoneNo), seatCode(guest)].filter(Boolean).join(" · ");
  return (
    <tr data-testid="guest-row">
      <td className="[overflow-wrap:anywhere]">
        <b className="st-name">{displayName(guest)}</b>
        {contact && <span className="st-small">{contact}</span>}
        {gift && <StudioTag tone="quiet">Gift {gift}</StudioTag>}
      </td>
      <td>{guest.guestType || "Other"}</td>
      <td>{guestPax(guest)}</td>
      <td><SeatButton {...props} /></td>
      <td>{QR_LABEL[qr]}</td>
      {canEdit && <td><RowButtons {...props} /></td>}
    </tr>
  );
});

const PhoneRow = memo(function PhoneRow(props: RowProps & { open: boolean; onToggle: (id: string) => void }) {
  const { guest, qr, gift, canEdit, open, onToggle } = props;
  const contact = [seatCode(guest), formatPhone(guest.phoneNo)].filter(Boolean).join(" · ");
  return (
    <li className="st-line" data-testid="guest-row">
      <div className="st-row">
        <button type="button" className="st-grow flex min-h-[44px] items-center gap-2 text-left" aria-expanded={open} onClick={() => onToggle(guest.id)}>
          <span aria-hidden="true" className="w-3 shrink-0">{open ? "−" : "+"}</span>
          <span className="st-grow">
            <span className="block font-semibold">{displayName(guest)}</span>
            <span className="st-small">{guest.guestType || "Other"} · {guestPax(guest)} pax</span>
          </span>
        </button>
        <SeatButton {...props} />
      </div>
      {open && (
        <div className="st-detail grid gap-2 justify-items-start">
          {contact && <span>{contact}</span>}
          <span>QR: {QR_LABEL[qr]}</span>
          {gift && <span>Gift: {gift}</span>}
          {canEdit && <RowButtons {...props} />}
        </div>
      )}
    </li>
  );
});

export function GuestList({ rows, narrow, canEdit, actions }: { rows: GuestRowData[]; narrow: boolean; canEdit: boolean; actions: GuestActions }) {
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const toggle = useCallback((id: string) => {
    setOpened((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);

  if (narrow) {
    return (
      <ul className="st-panel">
        {rows.map((row) => (
          <PhoneRow key={row.guest.id} {...row} canEdit={canEdit} actions={actions} open={opened.has(row.guest.id)} onToggle={toggle} />
        ))}
      </ul>
    );
  }
  return (
    <div className="st-panel">
      <table className="st-table">
        <thead>
          <tr>
            {["Guest", "Category", "Pax", "Table", "QR", ...(canEdit ? ["Actions"] : [])].map((h) => <th key={h} scope="col">{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => <TableRow key={row.guest.id} {...row} canEdit={canEdit} actions={actions} />)}
        </tbody>
      </table>
    </div>
  );
}
