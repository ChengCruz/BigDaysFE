// src/utils/seatingSummary.ts
//
// One place that turns "tables + guests" into seat numbers, so couple Home and
// the planner overview cannot disagree about the same event.
//
// Units (CLAUDE.md, "Counting guests: rows vs people"):
//   *Pax / seats / capacity  -> people, a sum of pax
//   *Parties                 -> Guest rows
//
// `pax || noOfPax || 1` is the convention the tables grid and couple seating
// already use, so these figures match both of those pages.

import type { Guest } from "../api/hooks/useGuestsApi";
import type { TableBase } from "../api/hooks/useTablesApi";
import type { QrToken } from "../types/qr";

export const seatPax = (g: Pick<Guest, "pax" | "noOfPax">): number => g.pax || g.noOfPax || 1;

export interface TableLoad {
  id: string;
  name: string;
  capacity: number;
  /** People seated here (pax sum). */
  taken: number;
  over: boolean;
}

export interface SeatingSummary {
  tables: TableLoad[];
  overCapacity: TableLoad[];
  capacity: number;
  seatedPax: number;
  waitingPax: number;
  unseatedParties: number;
  totalParties: number;
}

export function summarizeSeating(tables: TableBase[], guests: Guest[]): SeatingSummary {
  const active = guests.filter((g) => !g.isDeleted);
  const byTable = new Map<string, number>();
  let seatedPax = 0;
  let waitingPax = 0;
  let unseatedParties = 0;

  for (const g of active) {
    const pax = seatPax(g);
    if (g.tableId) {
      seatedPax += pax;
      byTable.set(g.tableId, (byTable.get(g.tableId) ?? 0) + pax);
    } else {
      waitingPax += pax;
      unseatedParties += 1;
    }
  }

  const loads = tables.map((t) => {
    const taken = byTable.get(t.id) ?? 0;
    return { id: t.id, name: t.name, capacity: t.capacity, taken, over: taken > t.capacity };
  });

  return {
    tables: loads,
    overCapacity: loads.filter((t) => t.over),
    capacity: tables.reduce((sum, t) => sum + t.capacity, 0),
    seatedPax,
    waitingPax,
    unseatedParties,
    totalParties: active.length,
  };
}

/** Guest ids that have arrived. Same rule as CheckInPage: a token with checkedInAt set. */
export function arrivedGuestIds(tokens: QrToken[]): Set<string> {
  return new Set(tokens.filter((t) => t.checkedInAt !== null).map((t) => t.guestId));
}
