// src/components/molecules/questions/questionDraftStore.ts
//
// Keeps the question editor's unsaved input OUTSIDE the component tree, so a
// layout change that remounts the panel (a phone rotated or a window resized
// across the md breakpoint, a drawer closed and reopened) does not throw away
// what the host typed. The owner (the designer page) creates one store per
// editor and clears it only when the host explicitly discards the draft.
import type { FormFieldConfig, QuestionPayload } from "../../../api/hooks/useFormFieldsApi";
import type { QuestionDraft } from "../../../utils/questionForm";

export type NewPrefill = Partial<QuestionDraft> & { hint?: string };
export type QuestionEditorTarget =
  | { mode: "new"; prefill?: NewPrefill }
  | { mode: "edit"; question: FormFieldConfig };

export type WriteKind = "save" | "hide" | "replace" | "check";
export interface StepResult { ok: boolean; msg: string }

/**
 * A save or replacement that was sent but whose answer was lost, and whose
 * result could not be read back yet. Until a check settles it, the form offers
 * "Check again" and no second Save, so it cannot create a second copy.
 */
export interface UnconfirmedWrite {
  kind: "save" | "replace";
  payload: QuestionPayload;
  /** Set for an update: the question that was being changed. */
  questionId?: string;
  /** Ids of the questions known before a create was sent. */
  before: string[];
}

export interface QuestionDraftSnapshot {
  editor: QuestionEditorTarget | null;
  draft: QuestionDraft | null;
  dirty: boolean;
  /**
   * Request identity of the open editor. It changes every time the editor is
   * opened, switched or closed, so a callback that belongs to an earlier editor
   * can tell it is stale and must not touch the current one.
   */
  session: number;
  /** A question write (save, hide-old, create-replacement) is in flight. The one lock. */
  saving: boolean;
  /** Which write holds the lock. */
  writing: WriteKind | null;
  /** Why the last save of this editor did not land (null = no failure to show). */
  saveError: string | null;
  saveRefused: boolean;
  /** Results of the two follow-up steps after a refusal. */
  steps: { hide: StepResult | null; replace: StepResult | null };
  /** A sent write whose result is still unknown (see UnconfirmedWrite). */
  unconfirmed: UnconfirmedWrite | null;
}

export interface WriteResult {
  error?: string;
  refused?: boolean;
  step?: StepResult;
  /** Still unknown after this write or check (null or absent: settled). */
  unconfirmed?: UnconfirmedWrite | null;
}

export interface QuestionDraftStore {
  get: () => QuestionDraftSnapshot;
  /** Opens or switches the editor. Refused (false) while a write is in flight or unconfirmed. */
  setEditor: (editor: QuestionEditorTarget | null) => boolean;
  setDraft: (draft: QuestionDraft, dirty: boolean) => void;
  /** Closes the editor. Refused (false) while a write is in flight. */
  clear: () => boolean;
  /**
   * Takes the lock for the editor `session`. False if locked already, if the
   * session is stale, or if a write is unconfirmed and `kind` is not "check":
   * only a check of that write may run until it is settled.
   */
  beginWrite: (session: number, kind?: WriteKind) => boolean;
  /** Releases the lock and records the outcome. Only the holder's session may end it. */
  endWrite: (session: number, result?: WriteResult) => void;
  /** Forget the shown save error (the host edited the form). No notification. */
  dismissError: () => void;
  /** Called after every change. Returns the unsubscribe. */
  subscribe: (fn: () => void) => () => void;
}

export function createQuestionDraftStore(): QuestionDraftStore {
  const empty = {
    saving: false,
    writing: null as WriteKind | null,
    saveError: null as string | null,
    saveRefused: false,
    steps: { hide: null, replace: null } as QuestionDraftSnapshot["steps"],
    unconfirmed: null as UnconfirmedWrite | null,
  };
  let snap: QuestionDraftSnapshot = { editor: null, draft: null, dirty: false, session: 0, ...empty };
  const listeners = new Set<() => void>();
  const notify = () => { [...listeners].forEach((fn) => fn()); };
  const reset = (editor: QuestionEditorTarget | null) => {
    snap = { editor, draft: null, dirty: false, session: snap.session + 1, ...empty };
    notify();
    return true;
  };
  return {
    get: () => snap,
    // A different editor target starts a new draft (and a new session).
    setEditor: (editor) => (snap.saving || snap.unconfirmed ? false : reset(editor)),
    setDraft: (draft, dirty) => { snap = { ...snap, draft, dirty }; },
    clear: () => (snap.saving ? false : reset(null)),
    beginWrite: (session, kind = "save") => {
      if (snap.saving || session !== snap.session) return false;
      if (snap.unconfirmed && kind !== "check") return false;
      // A check settles an earlier write: it keeps the step results on screen.
      const steps = kind === "save" ? empty.steps : kind === "check" ? snap.steps : { ...snap.steps, [kind]: null };
      snap = { ...snap, saving: true, writing: kind, saveError: null, saveRefused: kind === "save" ? false : snap.saveRefused, steps };
      notify();
      return true;
    },
    endWrite: (session, result) => {
      if (!snap.saving || session !== snap.session) return;
      // A check reports into the step of the write it settles.
      const kind = snap.writing === "check" ? snap.unconfirmed?.kind ?? null : snap.writing;
      const steps = result?.step && (kind === "hide" || kind === "replace") ? { ...snap.steps, [kind]: result.step } : snap.steps;
      snap = {
        ...snap,
        saving: false,
        writing: null,
        saveError: result?.error ?? null,
        saveRefused: !!result?.refused || (snap.saveRefused && kind !== "save"),
        steps,
        unconfirmed: result?.unconfirmed ?? null,
      };
      notify();
    },
    dismissError: () => { snap = { ...snap, saveError: null }; },
    subscribe: (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
  };
}
