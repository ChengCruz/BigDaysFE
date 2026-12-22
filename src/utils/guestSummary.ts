// src/utils/guestSummary.ts
//
// Pure host-side logic for "who replied and how many people is that".
//
// Data model (see CLAUDE.md, "Counting guests: rows vs people"):
//   Rsvp (1) ---- (0..1) Guest.   Guest.pax is the party size, replier included.
//   A decline (noOfPax 0) has an RSVP but NO Guest row (the backend soft-deletes
//   it). A manual Guest has a Guest row but NO RSVP.
//
// So the three things the host cares about are different populations and must
// never be merged into one "Replies" number:
//   - RSVP rows          -> replies from the invite (attending + declined)
//   - manual Guest rows  -> added by the host, not replies
//   - pax sums           -> people, used for seating

import type { Guest } from "../api/hooks/useGuestsApi";
import type { Rsvp } from "../api/hooks/useRsvpsApi";
import type { AnswerItem } from "../api/hooks/useAnswersApi";
import type { FormFieldConfig } from "../api/hooks/useFormFieldsApi";

export type PartyState = "notComing" | "seated" | "needsSeat" | "awaitingGuest";

export interface Party {
  key: string;
  name: string;
  phoneNo?: string;
  /** Seats this party takes, the replier included. Never a plus-one count. */
  pax: number;
  remarks?: string;
  /** Absent for guests the host added without an RSVP ("added manually"). */
  rsvp?: Rsvp;
  /** The single Guest row. Absent when pax is 0, or not created yet. */
  guest?: Guest;
  /** Resolved table name, when seated. */
  table?: string;
  state: PartyState;
}

/** Party size of a Guest row. Keeps 0; falls back to 1 only when truly absent. */
export function guestPax(g: Pick<Guest, "pax" | "noOfPax">): number {
  return g.pax ?? g.noOfPax ?? 1;
}

export function partyStateOf(pax: number, guest: Guest | undefined): PartyState {
  if (pax <= 0) return "notComing";
  if (!guest) return "awaitingGuest";
  return guest.tableId ? "seated" : "needsSeat";
}

/**
 * Join each RSVP to its single Guest row on rsvpId (the RSVP's Guid; never the
 * int RsvpId). Guest rows with no rsvpId, or whose RSVP no longer resolves,
 * become parties of their own so nobody is silently hidden from the host.
 */
export function buildParties(
  rsvps: Rsvp[],
  guests: Guest[],
  tableName: (tableId: string) => string | undefined = () => undefined
): Party[] {
  const guestByRsvp = new Map<string, Guest>();
  const looseGuests: Guest[] = [];

  for (const g of guests) {
    // Defensive: if the backend ever emits more than one row per RSVP, keep the
    // lowest guestIndex rather than letting later rows silently win.
    if (!g.rsvpId) {
      looseGuests.push(g);
      continue;
    }
    const existing = guestByRsvp.get(g.rsvpId);
    if (!existing || (g.guestIndex ?? 0) < (existing.guestIndex ?? 0)) {
      guestByRsvp.set(g.rsvpId, g);
    }
  }

  const fromRsvps: Party[] = rsvps.map((r) => {
    const rid = r.rsvpGuid ?? r.rsvpId ?? r.id;
    const guest = guestByRsvp.get(rid);
    guestByRsvp.delete(rid);
    // ?? not ||: a decline is a real 0 and must stay 0.
    const pax = r.noOfPax ?? guest?.pax ?? 0;
    return {
      key: `rsvp:${rid}`,
      name: r.guestName || r.name || "Unnamed guest",
      phoneNo: r.phoneNo,
      pax,
      remarks: r.remarks,
      rsvp: r,
      guest,
      table: guest?.tableId ? tableName(guest.tableId) : undefined,
      state: partyStateOf(pax, guest),
    };
  });

  // Guest rows whose RSVP is gone, plus guests added without an RSVP.
  const manual: Party[] = [...guestByRsvp.values(), ...looseGuests].map((g) => {
    const pax = guestPax(g);
    return {
      key: `guest:${g.guestId ?? g.id}`,
      name: g.guestName || g.name || "Unnamed guest",
      phoneNo: g.phoneNo,
      pax,
      remarks: g.remarks,
      guest: g,
      table: g.tableId ? tableName(g.tableId) : undefined,
      state: partyStateOf(pax, g),
    };
  });

  return [...fromRsvps, ...manual];
}

export interface PartySummary {
  /** RSVP rows only: replies that came through the invite (or host-edited RSVPs). */
  replies: number;
  attendingParties: number;
  /** People (pax) attending, from RSVPs only. */
  attendingPax: number;
  declinedParties: number;
  /** Guests added by the host with no RSVP. A row count, not replies. */
  manualParties: number;
  /** People (pax) in those manual entries. */
  manualPax: number;
  /** attendingPax + manualPax: every seat the host has to find. Declines excluded. */
  totalSeatNeed: number;
  /** People (pax) in coming parties that have no table yet, manual ones included. */
  unassignedPax: number;
  /** Coming parties (RSVP or manual) with no table yet. A row count. */
  unassignedParties: number;
}

export function summarizeParties(parties: Party[]): PartySummary {
  const s: PartySummary = {
    replies: 0,
    attendingParties: 0,
    attendingPax: 0,
    declinedParties: 0,
    manualParties: 0,
    manualPax: 0,
    totalSeatNeed: 0,
    unassignedPax: 0,
    unassignedParties: 0,
  };

  for (const p of parties) {
    const pax = Math.max(0, p.pax ?? 0);
    if (p.rsvp) {
      s.replies += 1;
      if (pax > 0) {
        s.attendingParties += 1;
        s.attendingPax += pax;
      } else {
        s.declinedParties += 1;
      }
    } else {
      s.manualParties += 1;
      s.manualPax += pax;
    }
    // Declined parties never enter the seat pool.
    if (pax > 0) {
      s.totalSeatNeed += pax;
      if (!p.guest?.tableId) {
        s.unassignedPax += pax;
        s.unassignedParties += 1;
      }
    }
  }
  return s;
}

// ─── Answers ────────────────────────────────────────────────────────────────

export interface AnswerRow {
  questionId: string;
  label: string;
  text: string;
  /** True when the question is hidden from the invite but its answer is kept. */
  hidden: boolean;
  /** True when the question is not in the management list (deleted or unknown). */
  unknownQuestion: boolean;
  answered: boolean;
}

export const NOT_ANSWERED = "Not answered";

/**
 * Label each stored answer from the FULL management question list (hidden ones
 * included; ids may be numbers or strings). A question that is no longer in the
 * list (deleted) keeps its answer under "Question #ID" instead of vanishing.
 * One row per question; a non-empty answer wins over an empty duplicate.
 */
export function resolveAnswers(
  answers: AnswerItem[] | undefined,
  questions: Pick<FormFieldConfig, "questionId" | "id" | "label" | "text" | "isActive">[]
): AnswerRow[] {
  const byId = new Map<string, (typeof questions)[number]>();
  for (const q of questions) {
    const id = String(q.questionId ?? q.id ?? "");
    if (id) byId.set(id, q);
  }

  const rows = new Map<string, AnswerRow>();
  for (const a of answers ?? []) {
    const qid = String(a.questionId ?? "");
    if (!qid) continue;
    const text = (a.text ?? "").toString();
    const answered = text.trim().length > 0;
    const prev = rows.get(qid);
    if (prev && (prev.answered || !answered)) continue;
    const q = byId.get(qid);
    const base = q ? (q.label || q.text || "").trim() : "";
    const hidden = !!q && q.isActive === false;
    rows.set(qid, {
      questionId: qid,
      label: base || `Question #${qid}`,
      text: answered ? text : NOT_ANSWERED,
      hidden,
      unknownQuestion: !q,
      answered,
    });
  }
  return [...rows.values()];
}
