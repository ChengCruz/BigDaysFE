// src/utils/questionForm.ts
//
// Pure helpers shared by every place that edits a question (the Questions page,
// the planner page, and the designer panel later). One validator, one type map,
// one options mapping, so the three surfaces cannot drift apart.
//
// Facts this file is built around (verified in MyBigDays_Mono):
// - `options` is an opaque varchar(600) string. Comma separation is only an FE
//   convention, so an option that itself contains a comma cannot be stored
//   without being silently split. The validator refuses it instead.
// - Update is a full replace, so a payload built from an existing question must
//   carry every field, and fields the form did not touch go back unchanged.
// - Order is a plain int. There is no reorder endpoint, so a move is a swap of
//   two order values through Update.
import type { FormFieldConfig, QuestionPayload } from "../api/hooks/useFormFieldsApi";
import { TYPE_KEY_MAP } from "./eventUtils";

export type TypeKey = NonNullable<FormFieldConfig["typeKey"]>;

/** typeKey -> numeric API enum, derived from the one shared map (never re-typed). */
export const TYPE_NUMBER_MAP: Record<TypeKey, number> = Object.fromEntries(
  Object.entries(TYPE_KEY_MAP).map(([n, k]) => [k as string, Number(n)])
) as Record<TypeKey, number>;

/** The labels a host sees. Same words in planner and couple mode. */
export const TYPE_LABELS: Record<TypeKey, string> = {
  text: "Short answer",
  textarea: "Long answer",
  select: "Dropdown",
  radio: "Choose one",
  checkbox: "Choose multiple",
  email: "Email",
  number: "Number",
  date: "Date",
};

export const TYPE_ORDER: TypeKey[] = [
  "text", "textarea", "select", "radio", "checkbox", "email", "number", "date",
];

export const CHOICE_TYPES: readonly TypeKey[] = ["select", "radio", "checkbox"];

export function isChoiceType(k: TypeKey | undefined): boolean {
  return !!k && CHOICE_TYPES.includes(k);
}

/** Label for any numeric type, including ones this build does not know. */
export function typeLabelOf(f: Pick<FormFieldConfig, "type" | "typeKey">): string {
  const key = (typeof f.type === "number" ? TYPE_KEY_MAP[f.type] : f.typeKey) as TypeKey | undefined;
  return (key && TYPE_LABELS[key]) || "Other format";
}

/** Longest options string the database column stores. */
export const OPTIONS_MAX_LENGTH = 600;
export const QUESTION_TEXT_MAX_LENGTH = 300;

// ─── Options mapping ────────────────────────────────────────────────────────

/**
 * Read stored options into a list. Accepts an array, a comma string, or a legacy
 * JSON-array string. Blanks are dropped and values trimmed.
 */
export function parseOptionList(raw: string | string[] | null | undefined): string[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === "string") {
    const t = raw.trim();
    if (t.startsWith("[") && t.endsWith("]")) {
      try {
        const parsed = JSON.parse(t);
        list = Array.isArray(parsed) ? parsed : t.split(",");
      } catch {
        list = t.split(",");
      }
    } else {
      list = t.split(",");
    }
  }
  return list.map((s) => String(s).trim()).filter((s) => s.length > 0);
}

/** The single storage format: trimmed, comma joined. */
export function serializeOptions(list: readonly string[]): string {
  return list.map((s) => s.trim()).filter(Boolean).join(",");
}

/** Options exactly as they should be written back when the form did not touch them. */
export function rawOptionsOf(f: Pick<FormFieldConfig, "options">): string {
  if (Array.isArray(f.options)) return f.options.join(",");
  return typeof f.options === "string" ? f.options : "";
}

// ─── Draft + validation ─────────────────────────────────────────────────────

export interface QuestionDraft {
  text: string;
  /** Unknown ids stay as the raw number so they are never rewritten to text. */
  type: number;
  options: string[];
  isRequired: boolean;
}

export interface QuestionErrors {
  text?: string;
  /** Whole-list problem ("at least 2"), shown under the editor. */
  options?: string;
  /** Per-row problem, by index. */
  optionRows: Record<number, string>;
}

/** Labels the public RSVP form already asks, so a custom question must not clone them. */
const BUILT_IN_FIELDS = [
  { label: "Name", aliases: ["name", "your name", "full name", "guest name"] },
  {
    // The built-in contact field is a phone number only. Email is NOT built in,
    // so an "Email address" question is allowed (use the Email answer type).
    label: "Phone number",
    aliases: ["contact", "phone", "phone number", "contact number", "mobile", "mobile number", "your phone", "your phone number"],
  },
  {
    label: "Party size",
    aliases: ["party size", "number of guests", "number of pax", "pax", "how many are coming", "number of people", "guests"],
  },
  { label: "Message", aliases: ["message", "message to the couple", "your message", "note", "notes"] },
] as const;

export const BUILT_IN_LIST = [
  { label: "Name", hint: "Who is replying" },
  { label: "Phone number", hint: "Their mobile number" },
  { label: "Party size", hint: "How many are coming, yourself included" },
  { label: "Message", hint: "An optional note to you" },
];

export function normalizeText(s: string | undefined | null): string {
  return (s ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

export function builtInMatch(text: string): string | null {
  const t = normalizeText(text).replace(/[?:.!]+$/, "");
  const hit = BUILT_IN_FIELDS.find((f) => (f.aliases as readonly string[]).includes(t));
  return hit ? hit.label : null;
}

export function draftTypeKey(d: Pick<QuestionDraft, "type">): TypeKey | undefined {
  return TYPE_KEY_MAP[d.type];
}

export function validateQuestion(draft: QuestionDraft): QuestionErrors {
  const errors: QuestionErrors = { optionRows: {} };
  const text = draft.text.trim();
  if (!text) errors.text = "Enter the question you want to ask";
  else if (text.length > QUESTION_TEXT_MAX_LENGTH)
    errors.text = `Keep the question under ${QUESTION_TEXT_MAX_LENGTH} characters`;
  else {
    const b = builtInMatch(text);
    if (b) errors.text = `${b} is already asked on every RSVP, so it doesn't need a question`;
  }

  if (isChoiceType(draftTypeKey(draft))) {
    const seen = new Map<string, number>();
    let filled = 0;
    draft.options.forEach((raw, i) => {
      const o = raw.trim();
      if (!o) return;
      filled += 1;
      if (o.includes(",")) {
        errors.optionRows[i] = "Remove the comma. Options are stored as a comma separated list";
        return;
      }
      const key = o.toLowerCase();
      if (seen.has(key)) errors.optionRows[i] = "This option is already in the list";
      else seen.set(key, i);
    });
    if (filled < 2) errors.options = "Add at least 2 options";
    else if (serializeOptions(draft.options).length > OPTIONS_MAX_LENGTH)
      errors.options = "These options are too long. Shorten them or remove some";
  }
  return errors;
}

export function hasErrors(e: QuestionErrors): boolean {
  return !!e.text || !!e.options || Object.keys(e.optionRows).length > 0;
}

/** Draft for an existing question. Choice types get at least two editable rows. */
export function draftFromField(f: FormFieldConfig): QuestionDraft {
  const type = typeof f.type === "number" ? f.type : TYPE_NUMBER_MAP[(f.typeKey as TypeKey) ?? "text"] ?? 0;
  const options = parseOptionList(f.options);
  return {
    text: f.text ?? f.label ?? "",
    type,
    options: isChoiceType(TYPE_KEY_MAP[type]) ? padOptions(options) : [],
    isRequired: f.isRequired ?? false,
  };
}

export function padOptions(list: string[]): string[] {
  const out = [...list];
  while (out.length < 2) out.push("");
  return out;
}

// ─── Payloads ───────────────────────────────────────────────────────────────

/**
 * Full-replace payload from a form draft. When editing, fields the form does not
 * own (order, isDeleted, version) are carried over from the existing question.
 */
/**
 * Whether a question read back from the server holds exactly what a write sent:
 * text, answer format, required and options. Used only after a write whose
 * answer was lost. The id is checked separately by the caller: a match on
 * content alone (two questions with the same text) never counts as proof.
 */
export function questionMatchesPayload(q: FormFieldConfig, p: QuestionPayload): boolean {
  const opts = (o: unknown) => (Array.isArray(o) ? serializeOptions(o as string[]) : String(o ?? ""));
  return (
    String(q.text ?? q.label ?? "").trim() === String(p.text ?? "").trim() &&
    q.type === p.type &&
    !!q.isRequired === !!p.isRequired &&
    opts(q.options) === opts(p.options)
  );
}

export function payloadFromDraft(
  draft: QuestionDraft,
  eventGuid: string,
  existing?: FormFieldConfig,
  fallbackOrder = 1
): QuestionPayload {
  const choice = isChoiceType(TYPE_KEY_MAP[draft.type]);
  const payload: QuestionPayload = {
    text: draft.text.trim(),
    type: draft.type,
    isRequired: draft.isRequired,
    options: choice ? serializeOptions(draft.options) : "",
    order: existing?.order ?? fallbackOrder,
    eventGuid,
  };
  if (existing?.isDeleted !== undefined) payload.isDeleted = existing.isDeleted;
  if (existing?.version !== undefined) payload.version = existing.version;
  return payload;
}

/** Full-replace payload that changes nothing but (optionally) the order. */
export function payloadFromField(
  f: FormFieldConfig,
  eventGuid: string,
  overrides: Partial<QuestionPayload> = {}
): QuestionPayload {
  const payload: QuestionPayload = {
    text: f.text ?? f.label ?? "",
    // Never rewrite an unknown type to 0: send back whatever the server gave us.
    type: typeof f.type === "number" ? f.type : TYPE_NUMBER_MAP[(f.typeKey as TypeKey) ?? "text"] ?? 0,
    isRequired: f.isRequired ?? false,
    options: rawOptionsOf(f),
    order: f.order ?? 0,
    eventGuid,
    ...overrides,
  };
  if (f.isDeleted !== undefined) payload.isDeleted = f.isDeleted;
  if (f.version !== undefined) payload.version = f.version;
  return payload;
}

// ─── Ordering ───────────────────────────────────────────────────────────────

export const fieldKey = (f: FormFieldConfig): string => String(f.questionId ?? f.id ?? "");

/** Sorted by order, ties kept in their original position (stable). */
export function sortQuestions(list: readonly FormFieldConfig[]): FormFieldConfig[] {
  return list
    .map((f, i) => ({ f, i }))
    .sort((a, b) => (a.f.order ?? 0) - (b.f.order ?? 0) || a.i - b.i)
    .map((x) => x.f);
}

export interface MoveWrite {
  field: FormFieldConfig;
  order: number;
}

/**
 * The writes that move `field` one step within `group` (a sorted list of the
 * questions currently shown together). Returns [] at either bound.
 *
 * Two different order values are simply swapped (two writes). When they are
 * equal (legacy data where every order is 0), the whole group is renumbered
 * 1..n in its new sequence and only the rows that change are written.
 */
export function planMove(group: readonly FormFieldConfig[], key: string, dir: -1 | 1): MoveWrite[] {
  const i = group.findIndex((f) => fieldKey(f) === key);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= group.length) return [];
  const a = group[i];
  const b = group[j];
  if ((a.order ?? 0) !== (b.order ?? 0)) {
    return [
      { field: a, order: b.order ?? 0 },
      { field: b, order: a.order ?? 0 },
    ];
  }
  const next = [...group];
  [next[i], next[j]] = [next[j], next[i]];
  const writes: MoveWrite[] = [];
  next.forEach((f, idx) => {
    if ((f.order ?? 0) !== idx + 1) writes.push({ field: f, order: idx + 1 });
  });
  return writes;
}

export function nextOrder(list: readonly FormFieldConfig[]): number {
  return list.reduce((m, f) => Math.max(m, f.order ?? 0), 0) + 1;
}

/** An existing question (active or hidden) asking the same thing, if any. */
export function findSameText(
  list: readonly FormFieldConfig[],
  text: string,
  ignoreKey?: string
): FormFieldConfig | undefined {
  const t = normalizeText(text);
  if (!t) return undefined;
  return list.find((f) => fieldKey(f) !== ignoreKey && normalizeText(f.text ?? f.label) === t);
}
