// src/utils/rsvpForm.ts
// Pure logic for the public guest RSVP form (no React, no network), so the guest
// page, the token page and any preview all resolve the same questions, validate
// the same way and build the same request body.
//
// One reply covers a whole party (family reply "A"): one RSVP row, one pax
// number that includes the person replying, one shared answer per question.
import type { RsvpBlock } from "../types/rsvpDesign";
import type { FormFieldConfig } from "../api/hooks/useFormFieldsApi";
import type { RsvpSubmitPayload } from "../api/hooks/usePublicRsvpApi";

// ── Constants ───────────────────────────────────────────────────────────────

/** Current front-end bounds for a party attending. The backend has no range check. */
export const PAX_MIN = 1;
export const PAX_MAX = 99;

// Deliberately loose (not RFC 5322): catches obvious garbage ("asdf") in a
// question typed as Email without rejecting real addresses.
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ── Types ───────────────────────────────────────────────────────────────────

/** What the guest chose. Kept apart from the pax text and from a confirmed submit. */
export type AttendanceIntent = "unset" | "attending" | "declined";

export type AnswerMap = Record<string, string | string[]>;

/** Which built-in fields the design's guestDetails block shows. */
export interface ShowFields {
  name: boolean;
  phone: boolean;
  pax: boolean;
  remarks: boolean;
}

/** A question a guest can actually see: active, de-duplicated, with options parsed. */
export interface VisibleQuestion {
  id: string;
  label: string;
  required: boolean;
  typeKey: NonNullable<FormFieldConfig["typeKey"]>;
  options: string[];
  placeholder?: string;
  hint?: string;
  /** Set for a legacy standalone `formField` block, which renders in its own position. */
  blockId?: string;
}

/** The facts about a confirmed (or simulated) reply, fixed at submit time. */
export interface RsvpSnapshot {
  name: string;
  status: "attending" | "declined";
  pax: number;
}

export interface RsvpFormState {
  intent: AttendanceIntent;
  name: string;
  countryCode: string;
  phone: string;
  /** Raw text of the pax field, exactly as typed. */
  paxInput: string;
  remarks: string;
  consent: boolean;
  answers: AnswerMap;
}

export type PaxParse =
  | { ok: true; value: number }
  | { ok: false; reason: "empty" | "format" | "range" };

// ── Questions ───────────────────────────────────────────────────────────────

/** The id a question is keyed by everywhere (answers map, DOM ids, payload). */
export function questionKey(q: FormFieldConfig): string {
  return String(q.questionId ?? q.id ?? "");
}

/** Hidden (deactivated) questions are never asked. Missing flag means active. */
export function isQuestionActive(q: FormFieldConfig): boolean {
  return q.isActive !== false;
}

/** Options arrive as an array or a comma separated string; blanks are dropped. */
export function parseOptions(raw: string | string[] | null | undefined): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(",") : [];
  return list.map((s) => String(s).trim()).filter((s) => s.length > 0);
}

function toVisible(
  q: FormFieldConfig,
  extra: Partial<VisibleQuestion> = {},
): VisibleQuestion {
  return {
    id: questionKey(q),
    label: q.label || q.text || "Question",
    required: q.isRequired ?? false,
    typeKey: q.typeKey ?? "text",
    options: parseOptions(q.options),
    ...extra,
  };
}

export function toVisibleQuestion(q: FormFieldConfig): VisibleQuestion {
  return toVisible(q);
}

/**
 * The questions the first guestDetails block asks (the Questions page is the
 * source of truth): active, not already owned by a legacy standalone formField
 * block, de-duplicated by id, ordered by `order` with the original position as
 * the tie-break so the order is stable.
 */
export function resolveVisibleQuestions(
  blocks: readonly RsvpBlock[],
  questions: readonly FormFieldConfig[],
): FormFieldConfig[] {
  const owned = new Set<string>();
  for (const b of blocks) {
    if (b.type === "formField" && b.questionId) owned.add(b.questionId);
  }
  const seen = new Set<string>();
  const kept: Array<{ q: FormFieldConfig; i: number }> = [];
  questions.forEach((q, i) => {
    const id = questionKey(q);
    if (!id || !isQuestionActive(q) || owned.has(id) || seen.has(id)) return;
    seen.add(id);
    kept.push({ q, i });
  });
  return kept
    .sort((a, b) => (a.q.order ?? 0) - (b.q.order ?? 0) || a.i - b.i)
    .map((x) => x.q);
}

/**
 * Legacy standalone `formField` blocks: each renders in its designed position.
 * A block whose question is hidden or deleted drops out (so it can never demand
 * an answer nobody can see), and a question placed twice renders once.
 */
export function resolveStandaloneQuestions(
  blocks: readonly RsvpBlock[],
  questions: readonly FormFieldConfig[],
): VisibleQuestion[] {
  const seen = new Set<string>();
  const out: VisibleQuestion[] = [];
  for (const b of blocks) {
    if (b.type !== "formField" || !b.questionId) continue;
    const cfg = questions.find((f) => questionKey(f) === b.questionId);
    if (!cfg || !isQuestionActive(cfg) || seen.has(b.questionId)) continue;
    seen.add(b.questionId);
    out.push(
      toVisible(cfg, {
        label: b.label || cfg.label || cfg.text || "Custom field",
        required: b.required ?? cfg.isRequired ?? false,
        placeholder: b.placeholder,
        hint: b.hint,
        blockId: b.id,
      }),
    );
  }
  return out;
}

/**
 * Every question the guest can see, in page order: standalone blocks where they
 * sit, and the asked questions at the first guestDetails block. This is the
 * only list validation and the request body are allowed to use.
 */
export function resolveFormQuestions(
  blocks: readonly RsvpBlock[],
  questions: readonly FormFieldConfig[],
): VisibleQuestion[] {
  const standalone = new Map(
    resolveStandaloneQuestions(blocks, questions).map((q) => [q.blockId, q]),
  );
  const asked = resolveVisibleQuestions(blocks, questions).map(toVisibleQuestion);
  const out: VisibleQuestion[] = [];
  let askedPlaced = false;
  for (const b of blocks) {
    if (b.type === "formField") {
      const q = standalone.get(b.id);
      if (q) out.push(q);
    } else if (b.type === "guestDetails" && !askedPlaced) {
      askedPlaced = true;
      out.push(...asked);
    }
  }
  if (!askedPlaced) out.push(...asked);
  return out;
}

/** Built-in field visibility, read from the first guestDetails block. */
export function resolveShowFields(blocks: readonly RsvpBlock[]): ShowFields {
  const g = blocks.find((b) => b.type === "guestDetails");
  const sf = g?.type === "guestDetails" ? g.showFields : undefined;
  return {
    name: sf?.name !== false,
    phone: sf?.phone !== false,
    pax: sf?.pax !== false,
    remarks: sf?.remarks !== false,
  };
}

// ── Pax ─────────────────────────────────────────────────────────────────────

/**
 * Whole-string check. Nothing is trimmed, stripped or salvaged: "", " ", "0",
 * "-1", "1.5", "1e1", "100" and "2a3" are all rejected, never turned into a
 * different number (and never read as a decline).
 */
export function parsePaxInput(
  raw: string,
  { min = PAX_MIN, max = PAX_MAX }: { min?: number; max?: number } = {},
): PaxParse {
  if (raw === "") return { ok: false, reason: "empty" };
  if (!/^\d+$/.test(raw)) return { ok: false, reason: "format" };
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min || value > max) {
    return { ok: false, reason: "range" };
  }
  return { ok: true, value };
}

export function paxErrorMessage(min = PAX_MIN, max = PAX_MAX): string {
  return `Enter ${min}-${max} guests`;
}

/** Shown when "attending" was chosen with a count of 0: never read as a decline, never turned into 1. */
export const PAX_ZERO_WHILE_ATTENDING = "You chose attending, so enter at least 1 guest";

/** The message for an invalid pax text while attending. */
export function paxInputError(raw: string): string {
  return /^\d+$/.test(raw) && Number(raw) === 0 ? PAX_ZERO_WHILE_ATTENDING : paxErrorMessage();
}

// ── Phone ───────────────────────────────────────────────────────────────────

/**
 * Keep digits only. A pasted number that already carries the selected country
 * code with a leading "+" ("+60123456789" under +60) loses that prefix, so the
 * code is never sent twice.
 */
export function sanitizePhoneInput(countryCode: string, raw: string): string {
  const digits = raw.replace(/\D/g, "");
  const code = countryCode.replace(/\D/g, "");
  if (raw.trim().startsWith("+") && code && digits.startsWith(code)) {
    return digits.slice(code.length);
  }
  return digits;
}

/** Country-code option used when a stored number carries a code the picker does not list. */
export const OTHER_COUNTRY_CODE = "+";

/**
 * Split a STORED phone number (digits, written by buildPhoneNo with the code
 * included; older rows may carry a "+" or be a bare local number) into the
 * picker's country code and national part, without ever adding a code twice.
 *   "+60123456789" / "60123456789" -> +60 / 123456789
 *   "0123456789"                   -> +60 / 0123456789 (legacy local number, 0 kept)
 *   "6512345678"                   -> +65 / 12345678   (any listed code works)
 *   "+33123456789" (unlisted)      -> "+" / 33123456789 (full number kept as typed)
 * `codes` are picker values such as "+60".
 */
export function parseStoredPhone(
  stored: string,
  codes: readonly string[],
  defaultCode = "+60",
): { countryCode: string; phone: string } {
  const raw = (stored ?? "").trim();
  if (!raw) return { countryCode: defaultCode, phone: "" };
  const hasPlus = raw.startsWith("+");
  const digits = raw.replace(/\D/g, "");
  const byLength = [...codes].sort((a, b) => b.length - a.length);
  const match = (minRest: number) =>
    byLength.find((c) => {
      const d = c.replace(/\D/g, "");
      return digits.startsWith(d) && digits.length - d.length >= minRest;
    });
  if (hasPlus) {
    const c = match(1);
    return c
      ? { countryCode: c, phone: digits.slice(c.replace(/\D/g, "").length) }
      : { countryCode: OTHER_COUNTRY_CODE, phone: digits };
  }
  if (digits.startsWith("0")) return { countryCode: defaultCode, phone: digits };
  const c = match(6);
  if (c) return { countryCode: c, phone: digits.slice(c.replace(/\D/g, "").length) };
  return { countryCode: defaultCode, phone: digits };
}

/** Digits only, no "+", the format the admin RSVP and Guest modals write. */
export function buildPhoneNo(countryCode: string, phone: string): string {
  const national = phone.replace(/\D/g, "");
  // The "Other" option has no code of its own: the number was typed in full.
  return national ? `${countryCode === OTHER_COUNTRY_CODE ? "" : countryCode.replace(/\D/g, "")}${national}` : "";
}

// ── Validation ──────────────────────────────────────────────────────────────

function isEmptyAnswer(val: string | string[] | undefined): boolean {
  return Array.isArray(val) ? val.length === 0 : !(val ?? "").trim();
}

/**
 * Errors keyed by field: "attendance", "guestName", "phoneNo", "noOfPax",
 * "consentSensitiveData", or a question id. Only what the guest can currently
 * see is checked: a hidden pax field, a declined branch or a deactivated
 * question never blocks a submit.
 */
export function validateRsvpForm(
  state: RsvpFormState,
  questions: readonly VisibleQuestion[],
  show: ShowFields,
): Record<string, string> {
  const errs: Record<string, string> = {};

  if (state.intent === "unset") errs.attendance = "Please choose whether you can attend";

  if (show.name && !state.name.trim()) errs.guestName = "Name is required";
  if (show.phone && !state.phone.trim()) errs.phoneNo = "Phone number is required";

  if (state.intent === "attending") {
    if (show.pax && !parsePaxInput(state.paxInput).ok) errs.noOfPax = paxInputError(state.paxInput);

    for (const q of questions) {
      const val = state.answers[q.id];
      const empty = isEmptyAnswer(val);
      if (q.required && empty) {
        errs[q.id] = `${q.label} is required`;
        continue;
      }
      // Email format is checked even when optional: an answer a guest chose to
      // give should still look like an email.
      if (!empty && q.typeKey === "email" && !EMAIL_PATTERN.test(String(val).trim())) {
        errs[q.id] = `${q.label} must be a valid email address`;
      }
    }
  }

  // Consent is only demanded when there is something to consent to.
  if (show.remarks && state.remarks.trim() && !state.consent) {
    errs.consentSensitiveData =
      "Please confirm you consent to this being processed, or clear the field";
  }

  return errs;
}

// ── Request body ────────────────────────────────────────────────────────────

/**
 * Builds the body from the confirmed branch only. Declined sends 0 and no
 * answers; attending sends the visible, active, de-duplicated questions that
 * actually have an answer. Call after validateRsvpForm returned no errors.
 * The explicit choice travels as isAttending, so the server can refuse a count
 * that disagrees with it. An invalid count is never repaired into another one.
 */
export function buildRsvpPayload(
  state: RsvpFormState,
  questions: readonly VisibleQuestion[],
  ctx: { eventId: string; show: ShowFields; captchaToken?: string | null },
): RsvpSubmitPayload {
  const attending = state.intent === "attending";

  if (state.intent === "unset") throw new Error("Choose whether you can attend before submitting");
  let noOfPax = 0;
  if (attending) {
    if (ctx.show.pax) {
      const parsed = parsePaxInput(state.paxInput);
      // validateRsvpForm blocks this first; never fall back to a different number.
      if (!parsed.ok) throw new Error(paxInputError(state.paxInput));
      noOfPax = parsed.value;
    } else {
      noOfPax = 1; // legacy design with no pax field: one person, as before
    }
  }

  const answers: AnswerMap = {};
  if (attending) {
    const seen = new Set<string>();
    for (const q of questions) {
      if (seen.has(q.id)) continue;
      seen.add(q.id);
      const val = state.answers[q.id];
      if (Array.isArray(val)) {
        const picked = val.filter((v) => v.trim().length > 0);
        if (picked.length > 0) answers[q.id] = picked;
      } else if (typeof val === "string" && val.trim()) {
        answers[q.id] = val.trim();
      }
    }
  }

  const remarks = ctx.show.remarks ? state.remarks.trim() : "";
  return {
    eventId: ctx.eventId,
    guestName: ctx.show.name ? state.name.trim() : "",
    noOfPax,
    isAttending: attending,
    phoneNo: ctx.show.phone ? buildPhoneNo(state.countryCode, state.phone) : "",
    remarks,
    answers,
    // undefined (not false) when there is no remarks text to consent to.
    consentSensitiveData: remarks ? state.consent : undefined,
    captchaToken: ctx.captchaToken ?? undefined,
  };
}

// ── Result ──────────────────────────────────────────────────────────────────

export function snapshotFromPayload(payload: RsvpSubmitPayload): RsvpSnapshot {
  return {
    name: payload.guestName,
    status: payload.noOfPax > 0 ? "attending" : "declined",
    pax: payload.noOfPax,
  };
}

export function guestCountLabel(pax: number): string {
  return pax === 1 ? "1 guest" : `${pax} guests`;
}

/** The one sentence shown after a confirmed reply. */
export function successMessage(s: RsvpSnapshot): string {
  if (s.status === "declined") return "Thank you for letting us know. We'll miss you.";
  const name = s.name.trim();
  const thanks = name ? `Thank you, ${name}!` : "Thank you!";
  return `${thanks} We've recorded ${guestCountLabel(s.pax)}, including you.`;
}

// ── Session id ──────────────────────────────────────────────────────────────

/**
 * One id per form session, sent as the RSVP's session id so an accidental
 * second insert hits the backend's unique index instead of creating a second
 * reply. Not stored anywhere.
 */
export function newSessionId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") {
    c.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const h = Array.from(bytes, (b) => b.toString(16).padStart(2, "0"));
  return `${h.slice(0, 4).join("")}-${h.slice(4, 6).join("")}-${h.slice(6, 8).join("")}-${h.slice(8, 10).join("")}-${h.slice(10).join("")}`;
}
