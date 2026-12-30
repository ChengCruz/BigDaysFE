import type { Guest } from "../../../api/hooks/useGuestsApi";
import type { useTablesApi } from "../../../api/hooks/useTablesApi";
import { guestPax } from "../../../utils/guestSummary";
import { StudioButton } from "../../studio/Studio";
import { displayName } from "./guestLabels";

type Table = NonNullable<ReturnType<typeof useTablesApi>["data"]>[number];

export function AssignTableChoices({ guest, tables, occupancy, busy, onPick, onRemove }: {
  guest: Guest;
  tables: Table[];
  /** Seated pax per table id, this party included. */
  occupancy: Map<string, number>;
  busy: boolean;
  onPick: (tableId: string) => void;
  onRemove: () => void;
}) {
  const pax = guestPax(guest);
  return (
    <div className="grid gap-2">
      <p>{displayName(guest)} · {pax} pax</p>
      {tables.length === 0 && <p className="st-sub">No tables available. Please create tables first.</p>}
      {tables.map((table) => {
        const current = table.id === guest.tableId;
        const others = (occupancy.get(table.id) ?? 0) - (current ? pax : 0);
        const free = Math.max(0, table.capacity - others);
        const over = (occupancy.get(table.id) ?? 0) > table.capacity;
        const note = over ? "Over capacity" : current ? "" : free === 0 ? "Full" : pax > free ? "Not enough seats" : "";
        return (
          <StudioButton
            key={table.id}
            className={`w-full ${note ? "!border-[#e8c99f] !bg-[#ffefd9] !text-[#803810]" : ""}`}
            aria-current={current ? "true" : undefined}
            disabled={busy || current}
            onClick={() => onPick(table.id)}
          >
            {[table.name, `${free} ${free === 1 ? "seat" : "seats"} free`, current ? "Current" : "", note].filter(Boolean).join(" · ")}
          </StudioButton>
        );
      })}
      {guest.tableId && <StudioButton className="w-full" disabled={busy} onClick={onRemove}>Remove from table</StudioButton>}
    </div>
  );
}
