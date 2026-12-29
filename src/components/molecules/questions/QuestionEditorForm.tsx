// src/components/molecules/questions/QuestionEditorForm.tsx
//
// The one question form. The Questions page, the planner page and (later) the
// designer panel all render this, so there is a single validator, a single
// type/option mapping and a single API path.
//
// ── Contract facts (verified in MyBigDays_Mono) ──
// - Update is a FULL REPLACE, and it is REFUSED once any guest has answered the
//   question: HTTP 200 with an envelope `{isSuccess:false, statusCode:422}`. That
//   includes order-only changes. There is no `hasExistingAnswers` to predict it,
//   so this form neither pre-disables nor assumes: it reacts to the refusal.
// - A refusal keeps the typed input and offers two SEPARATE steps, "Hide old
//   question" and "Create replacement". Each reports its own result; there is no
//   claim they happen together. We never delete-and-recreate to get around it.
// - The public form reads questions live, so saving here reaches guests at once.
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, TrashIcon } from "@heroicons/react/solid";

import {
  useFormFields,
  useCreateFormField,
  useUpdateFormField,
  useDeactivateFormField,
  QuestionOfflineError,
  isWriteOutcomeUnknown,
  checkQuestionWrite,
  type FormFieldConfig,
  type QuestionPayload,
} from "../../../api/hooks/useFormFieldsApi";
import { Button } from "../../atoms/Button";
import { createQuestionDraftStore, type QuestionDraftStore, type StepResult, type UnconfirmedWrite } from "./questionDraftStore";
import { envelopeError } from "../../../utils/apiEnvelope";
import {
  TYPE_LABELS,
  TYPE_NUMBER_MAP,
  TYPE_ORDER,
  draftFromField,
  hasErrors,
  isChoiceType,
  nextOrder,
  padOptions,
  payloadFromDraft,
  questionMatchesPayload,
  validateQuestion,
  fieldKey,
  type QuestionDraft,
  type TypeKey,
} from "../../../utils/questionForm";
import { TYPE_KEY_MAP } from "../../../utils/eventUtils";

export interface QuestionEditorFormProps {
  eventGuid: string;
  /** Present when editing an existing question. */
  question?: FormFieldConfig;
  /** Present when starting from a suggestion or a copy. Nothing is saved until Save. */
  prefill?: Partial<QuestionDraft> & { hint?: string };
  /** Called with the question id after a successful create or update. */
  onSaved?: (questionId: string) => void;
  /** Close the form (Cancel, or after a successful save). */
  onClose: () => void;
  /** Tighter spacing for the designer side panel. */
  compact?: boolean;
  /** Draft to restore (the same form remounted), instead of the seed. */
  restoreDraft?: QuestionDraft | null;
  /** Reports every change of the draft and whether it differs from where it started. */
  onDraftChange?: (draft: QuestionDraft, dirty: boolean) => void;
  /**
   * The shared write lock. Remembers that a write is in flight, so a remount of the
   * form (breakpoint change) comes back locked instead of offering a second Save.
   * Without one the form keeps a private store (it then only guards itself).
   */
  draftStore?: QuestionDraftStore;
  /** Request identity of this editor (see QuestionDraftSnapshot.session). */
  sessionId?: number;
}

const inputCls =
  "w-full rounded-lg border border-primary/20 bg-white px-3 py-2 text-sm text-text " +
  "placeholder-text/35 focus:border-primary/50 focus:outline-none focus:ring-2 focus:ring-primary/20";
const iconBtn =
  "rounded-lg p-1.5 text-text/55 transition-colors hover:bg-primary/10 hover:text-text " +
  "disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent";

export function QuestionEditorForm({
  eventGuid,
  question,
  prefill,
  onSaved,
  onClose,
  compact,
  restoreDraft,
  onDraftChange,
  draftStore,
  sessionId,
}: QuestionEditorFormProps) {
  const qc = useQueryClient();
  const { data: existing } = useFormFields(eventGuid);
  const createField = useCreateFormField(eventGuid);
  const updateField = useUpdateFormField(eventGuid);
  const deactivateField = useDeactivateFormField(eventGuid);

  // Local state is seeded once. A background refetch never touches it.
  const [seed] = useState<QuestionDraft>(() => {
    if (question) return draftFromField(question);
    const type = prefill?.type ?? 0;
    return {
      text: prefill?.text ?? "",
      type,
      options: isChoiceType(TYPE_KEY_MAP[type]) ? padOptions(prefill?.options ?? []) : [],
      isRequired: prefill?.isRequired ?? false,
    };
  });
  const [draft, setDraft] = useState<QuestionDraft>(() => restoreDraft ?? seed);
  const seedJson = useRef(JSON.stringify(seed));
  const reportRef = useRef(onDraftChange);
  useEffect(() => { reportRef.current = onDraftChange; });
  useEffect(() => {
    reportRef.current?.(draft, JSON.stringify(draft) !== seedJson.current);
  }, [draft]);
  const [attempted, setAttempted] = useState(false);
  // The write lock lives in the store, so it outlives a remount of this form.
  const [ownStore] = useState(() => {
    if (draftStore) return null;
    const st = createQuestionDraftStore();
    st.setEditor({ mode: "new" });
    return st;
  });
  const store = (draftStore ?? ownStore) as QuestionDraftStore;
  const [session] = useState(() => sessionId ?? store.get().session);
  const initial = store.get();
  const [writing, setWriting] = useState(initial.writing);
  const lock = useRef(initial.saving);
  const [serverError, setServerError] = useState<string | null>(initial.saveError);
  const [refused, setRefused] = useState(initial.saveRefused);
  const [hideResult, setHideResult] = useState<StepResult | null>(initial.steps.hide);
  const [replaceResult, setReplaceResult] = useState<StepResult | null>(initial.steps.replace);
  const [unconfirmed, setUnconfirmed] = useState<UnconfirmedWrite | null>(initial.unconfirmed);
  // Follow a write started by an earlier copy of this form (before a remount).
  useEffect(() => {
    return store.subscribe(() => {
      const s = store.get();
      lock.current = s.saving;
      setWriting(s.writing);
      setUnconfirmed(s.unconfirmed);
      if (s.saving) return;
      if (s.saveError) { setServerError(s.saveError); setRefused(s.saveRefused); }
      setRefused(s.saveRefused);
      setHideResult(s.steps.hide);
      setReplaceResult(s.steps.replace);
    });
  }, [store]);
  const [pendingType, setPendingType] = useState<TypeKey | null>(null);
  const textRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    textRef.current?.focus();
  }, []);

  const typeKey = TYPE_KEY_MAP[draft.type] as TypeKey | undefined;
  const choice = isChoiceType(typeKey);
  const errors = validateQuestion(draft);
  const show = attempted ? errors : { optionRows: {} as Record<number, string> };
  const busy = writing !== null;
  const saving = writing === "save";
  const checking = writing === "check";

  const patch = (p: Partial<QuestionDraft>) => {
    setDraft((d) => ({ ...d, ...p }));
    setServerError(null);
    store.dismissError();
  };

  // ─── Answer format ───────────────────────────────────────────────────────
  function applyType(k: TypeKey) {
    const type = TYPE_NUMBER_MAP[k];
    setDraft((d) => ({
      ...d,
      type,
      options: isChoiceType(k) ? padOptions(d.options) : [],
    }));
    setPendingType(null);
    setServerError(null);
    store.dismissError();
  }

  function onTypeChange(k: TypeKey) {
    const dropping = choice && !isChoiceType(k) && draft.options.some((o) => o.trim());
    if (dropping) setPendingType(k);
    else applyType(k);
  }

  // ─── Options ─────────────────────────────────────────────────────────────
  const setOption = (i: number, v: string) =>
    patch({ options: draft.options.map((o, idx) => (idx === i ? v : o)) });
  const addOption = () => patch({ options: [...draft.options, ""] });
  const removeOption = (i: number) => patch({ options: draft.options.filter((_, idx) => idx !== i) });
  const moveOption = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= draft.options.length) return;
    const next = [...draft.options];
    [next[i], next[j]] = [next[j], next[i]];
    patch({ options: next });
  };

  // ─── A write whose answer was lost ───────────────────────────────────────
  // Ids of every question known before a create is sent. A create only counts as
  // landed when the server's list shows a NEW id with the same content.
  const knownIds = (): string[] => {
    const ids = new Set((existing ?? []).map(fieldKey));
    for (const q of qc.getQueryData<FormFieldConfig[]>(["formFields", eventGuid]) ?? []) ids.add(fieldKey(q));
    return [...ids];
  };

  const UNKNOWN_UNREADABLE =
    "The connection dropped before the server answered, and we couldn’t check your question list, so this may " +
    "already be saved. Use Check again before saving, so it isn’t added twice. Your text is kept.";
  const UNKNOWN_ABSENT_SAVE =
    "The connection dropped before the server answered. Your question list, checked just now, doesn’t show this " +
    "change, so it looks like it wasn’t saved. Your text is kept: you can save again.";
  const UNKNOWN_ABSENT_REPLACE =
    "The connection dropped before the server answered. Your question list, checked just now, doesn’t show a " +
    "replacement, so it looks like it wasn’t created. You can try again.";

  /** Reads the server's list once and says whether `w` landed. Never re-sends it. */
  async function settle(w: UnconfirmedWrite) {
    return checkQuestionWrite(qc, eventGuid, (list) => {
      if (w.questionId) {
        const q = list.find((x) => fieldKey(x) === w.questionId);
        return { applied: !!q && questionMatchesPayload(q, w.payload), id: w.questionId };
      }
      const before = new Set(w.before);
      const q = list.find((x) => !before.has(fieldKey(x)) && questionMatchesPayload(x, w.payload));
      return { applied: !!q, id: q ? fieldKey(q) : undefined };
    });
  }

  /** Check again: settles an unconfirmed save or replacement without sending it. */
  async function checkAgain() {
    const w = unconfirmed;
    if (!w || lock.current) return;
    if (!store.beginWrite(session, "check")) return;
    const r = await settle(w);
    if (r.state === "applied") {
      if (w.kind === "replace") {
        const step = { ok: true, msg: "The replacement question was created." };
        setReplaceResult(step);
        store.endWrite(session, { step });
      } else {
        store.endWrite(session);
      }
      onSaved?.(r.id ?? "");
      onClose();
      return;
    }
    if (r.state === "absent") {
      if (w.kind === "replace") {
        const step = { ok: false, msg: UNKNOWN_ABSENT_REPLACE };
        setReplaceResult(step);
        store.endWrite(session, { step });
      } else {
        setServerError(UNKNOWN_ABSENT_SAVE);
        store.endWrite(session, { error: UNKNOWN_ABSENT_SAVE });
      }
      return;
    }
    store.endWrite(session, w.kind === "save" ? { error: UNKNOWN_UNREADABLE, unconfirmed: w } : { step: { ok: false, msg: UNKNOWN_UNREADABLE }, unconfirmed: w });
  }

  // ─── Writes ──────────────────────────────────────────────────────────────
  // Save, Hide old and Create replacement all take the one store lock. Only the
  // editor that started a write (its session) may close itself when it lands.
  async function save() {
    if (lock.current || unconfirmed) return;
    setAttempted(true);
    setServerError(null);
    setRefused(false);
    if (hasErrors(errors)) return;
    if (!store.beginWrite(session, "save")) return;
    let failure: { error: string; refused?: boolean; unconfirmed?: UnconfirmedWrite } | null = null;
    const payload: QuestionPayload = payloadFromDraft(draft, eventGuid, question, nextOrder(existing ?? []));
    const before = question ? [] : knownIds();
    try {
      let id: string;
      if (question) {
        id = fieldKey(question);
        const res = await updateField.mutateAsync({ ...payload, questionId: id });
        const err = envelopeError(res);
        if (err) {
          // The BE's own refusal for an answered question. Anything else (a stale
          // version, a validation message) only shows its message.
          const wasRefused = (res as { statusCode?: unknown })?.statusCode === 422;
          failure = { error: err, refused: wasRefused };
          return;
        }
      } else {
        const res = await createField.mutateAsync(payload);
        const err = envelopeError(res);
        if (err) {
          failure = { error: err };
          return;
        }
        id = String((res as { data?: unknown })?.data ?? "");
      }
      // Release the shared lock first, so a remounted copy of this form unlocks
      // before the editor is closed for it as well.
      store.endWrite(session);
      onSaved?.(id);
      onClose();
    } catch (e) {
      if (isWriteOutcomeUnknown(e)) {
        // Sent, but the answer was lost: find out from the server before saying anything.
        const w: UnconfirmedWrite = { kind: "save", payload, questionId: question ? fieldKey(question) : undefined, before };
        const r = await settle(w);
        if (r.state === "applied") {
          store.endWrite(session);
          onSaved?.(r.id ?? "");
          onClose();
          return;
        }
        failure = r.state === "absent" ? { error: UNKNOWN_ABSENT_SAVE } : { error: UNKNOWN_UNREADABLE, unconfirmed: w };
      } else {
        failure = { error: e instanceof QuestionOfflineError ? e.message : "We couldn’t save that question. Please try again." };
      }
    } finally {
      // Failure: unlock, keep the draft, show the message (also in a remounted copy).
      if (failure) {
        setServerError(failure.error);
        setRefused(!!failure.refused);
        store.endWrite(session, failure);
      }
    }
  }

  // ─── Refusal follow-ups: two separate steps ──────────────────────────────
  async function hideOld() {
    // While a replacement is unconfirmed, only Check again may run (A2).
    if (!question || lock.current || unconfirmed) return;
    if (!store.beginWrite(session, "hide")) return;
    setHideResult(null);
    let step: StepResult;
    try {
      const res = await deactivateField.mutateAsync({ questionId: fieldKey(question), eventId: eventGuid });
      const err = envelopeError(res);
      step = err
        ? { ok: false, msg: `The old question was not hidden. ${err}` }
        : { ok: true, msg: "The old question is hidden. Guests no longer see it, and their answers are kept." };
    } catch (e) {
      if (isWriteOutcomeUnknown(e)) {
        // Hiding is safe to repeat, but the host must still know what happened.
        const id = fieldKey(question);
        const r = await checkQuestionWrite(qc, eventGuid, (list) => ({ applied: list.some((x) => fieldKey(x) === id && x.isActive === false) }));
        step = r.state === "applied"
          ? { ok: true, msg: "The old question is hidden. Guests no longer see it, and their answers are kept." }
          : r.state === "absent"
          ? { ok: false, msg: "The connection dropped before the server answered, and the old question is still visible. Please try again." }
          : { ok: false, msg: "The connection dropped before the server answered, so we can’t tell whether the old question was hidden. Check your question list before trying again." };
      } else {
        step = { ok: false, msg: e instanceof QuestionOfflineError ? "You are offline, so the old question was not hidden. Reconnect, then try again." : "The old question was not hidden. Please try again." };
      }
    }
    setHideResult(step);
    store.endWrite(session, { step });
  }

  async function createReplacement() {
    if (!question || lock.current || unconfirmed) return;
    setAttempted(true);
    if (hasErrors(errors)) return;
    if (!store.beginWrite(session, "replace")) return;
    setReplaceResult(null);
    let step: StepResult;
    let createdId: string | null = null;
    let still: UnconfirmedWrite | null = null;
    // A brand new question (no id, no version), placed where the old one sits.
    const payload = payloadFromDraft(draft, eventGuid, undefined, question.order ?? nextOrder(existing ?? []));
    const before = knownIds();
    try {
      const res = await createField.mutateAsync(payload);
      const err = envelopeError(res);
      if (err) {
        step = { ok: false, msg: `The replacement was not created. ${err}` };
      } else {
        step = { ok: true, msg: "The replacement question was created." };
        createdId = String((res as { data?: unknown })?.data ?? "");
      }
    } catch (e) {
      if (isWriteOutcomeUnknown(e)) {
        const w: UnconfirmedWrite = { kind: "replace", payload, before };
        const r = await settle(w);
        if (r.state === "applied") {
          step = { ok: true, msg: "The replacement question was created." };
          createdId = r.id ?? "";
        } else if (r.state === "absent") {
          step = { ok: false, msg: UNKNOWN_ABSENT_REPLACE };
        } else {
          step = { ok: false, msg: UNKNOWN_UNREADABLE };
          still = w;
        }
      } else {
        step = { ok: false, msg: e instanceof QuestionOfflineError ? "You are offline, so the replacement was not created. Reconnect, then try again." : "The replacement was not created. Please try again." };
      }
    }
    setReplaceResult(step);
    store.endWrite(session, { step, unconfirmed: still });
    if (createdId !== null) {
      onSaved?.(createdId);
      onClose();
    }
  }

  const gap = compact ? "gap-3" : "gap-4";

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      className={`flex flex-col ${gap}`}
      noValidate
    >
      {/* While a save or a follow-up step is in flight the whole form is locked, so
          nothing typed now can be lost when the request completes and closes it. */}
      <fieldset disabled={busy} data-testid="question-form-fields" className={`m-0 flex min-w-0 flex-col border-0 p-0 ${gap}`}>
      {serverError && (
        <div
          role="alert"
          className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
        >
          {serverError}
        </div>
      )}

      {/* While a write is unconfirmed the content is paused too: what is on screen
          stays exactly what was sent, so settling the check can never drop new input. */}
      <fieldset disabled={!!unconfirmed} data-testid="question-content-fields" className={`m-0 flex min-w-0 flex-col border-0 p-0 ${gap}`}>
      <div className="flex flex-col gap-1">
        <label htmlFor="q-text" className="text-[13px] font-semibold text-text">
          Question text
        </label>
        <input
          id="q-text"
          ref={textRef}
          type="text"
          value={draft.text}
          maxLength={400}
          onChange={(e) => patch({ text: e.target.value })}
          placeholder="e.g. Do you have any dietary requirements?"
          aria-invalid={!!show.text}
          aria-describedby={show.text ? "q-text-err" : prefill?.hint ? "q-text-hint" : undefined}
          className={inputCls}
        />
        {prefill?.hint && !show.text && (
          <p id="q-text-hint" className="text-[12px] text-text/55">
            {prefill.hint}
          </p>
        )}
        {show.text && (
          <p id="q-text-err" role="alert" className="text-[12px] font-medium text-red-600">
            {show.text}
          </p>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor="q-type" className="text-[13px] font-semibold text-text">
          Answer format
        </label>
        <select
          id="q-type"
          value={typeKey ?? ""}
          onChange={(e) => onTypeChange(e.target.value as TypeKey)}
          className={inputCls}
        >
          {/* A type this build does not know stays selectable as-is, never rewritten. */}
          {!typeKey && <option value="">Other format</option>}
          {TYPE_ORDER.map((k) => (
            <option key={k} value={k}>
              {TYPE_LABELS[k]}
            </option>
          ))}
        </select>
        {pendingType && (
          <div role="alert" className="mt-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
            <p>
              Switching to “{TYPE_LABELS[pendingType]}” removes the options you entered. Cancel keeps them.
            </p>
            <div className="mt-2 flex gap-2">
              <Button type="button" onClick={() => applyType(pendingType)}>
                Switch and drop options
              </Button>
              <Button type="button" variant="secondary" onClick={() => setPendingType(null)}>
                Cancel
              </Button>
            </div>
          </div>
        )}
      </div>

      {choice && (
        <fieldset className="flex flex-col gap-2" aria-describedby="q-options-err">
          <legend className="text-[13px] font-semibold text-text">Options</legend>
          <ul className="flex flex-col gap-2">
            {draft.options.map((opt, i) => (
              <li key={i} className="flex flex-col gap-1">
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    value={opt}
                    onChange={(e) => setOption(i, e.target.value)}
                    aria-label={`Option ${i + 1}`}
                    aria-invalid={!!show.optionRows[i]}
                    placeholder={`Option ${i + 1}`}
                    className={inputCls}
                  />
                  <button type="button" className={iconBtn} aria-label={`Move option ${i + 1} up`}
                    disabled={i === 0} onClick={() => moveOption(i, -1)}>
                    <ArrowUpIcon className="h-4 w-4" />
                  </button>
                  <button type="button" className={iconBtn} aria-label={`Move option ${i + 1} down`}
                    disabled={i === draft.options.length - 1} onClick={() => moveOption(i, 1)}>
                    <ArrowDownIcon className="h-4 w-4" />
                  </button>
                  <button type="button" className={iconBtn} aria-label={`Remove option ${i + 1}`}
                    onClick={() => removeOption(i)}>
                    <TrashIcon className="h-4 w-4" />
                  </button>
                </div>
                {show.optionRows[i] && (
                  <p role="alert" className="text-[12px] font-medium text-red-600">
                    {show.optionRows[i]}
                  </p>
                )}
              </li>
            ))}
          </ul>
          <div>
            <button
              type="button"
              onClick={addOption}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[13px] font-semibold text-primary hover:bg-primary/10"
            >
              <PlusIcon className="h-4 w-4" />
              Add option
            </button>
          </div>
          {show.options && (
            <p id="q-options-err" role="alert" className="text-[12px] font-medium text-red-600">
              {show.options}
            </p>
          )}
        </fieldset>
      )}

      <label className="flex items-center gap-2 text-sm text-text">
        <input
          type="checkbox"
          checked={draft.isRequired}
          onChange={(e) => patch({ isRequired: e.target.checked })}
          className="h-4 w-4 rounded border-primary/30"
        />
        Required (guests must answer)
      </label>
      </fieldset>

      {refused && question && (
        <div className="flex flex-col gap-2 rounded-lg border border-amber-300 bg-amber-50/60 px-3 py-3 text-[13px] text-text">
          <p className="font-semibold">This question can’t be edited because guests already answered it.</p>
          <p className="text-text/70">
            Your changes are still here. You can hide the old question and create a replacement. These are
            two separate steps: do both, in either order, to swap the question. If you only do one, guests
            may see both questions or neither.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" onClick={() => void hideOld()} disabled={busy || hideResult?.ok || !!unconfirmed}>
              {writing === "hide" ? "Hiding…" : "Hide old question"}
            </Button>
            <Button type="button" onClick={() => void createReplacement()} disabled={busy || !!unconfirmed}>
              {writing === "replace" ? "Creating…" : "Create replacement"}
            </Button>
          </div>
          {hideResult && (
            <p role="status" className={hideResult.ok ? "text-green-700" : "text-red-600"}>
              {hideResult.msg}
            </p>
          )}
          {replaceResult && (
            <p role="status" className={replaceResult.ok ? "text-green-700" : "text-red-600"}>
              {replaceResult.msg}
            </p>
          )}
        </div>
      )}

      {unconfirmed && (
        <div
          data-testid="question-unconfirmed"
          className="flex flex-col gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-3 text-[13px] text-amber-900"
        >
          <p>
            We don’t know yet whether your last {unconfirmed.kind === "replace" ? "replacement" : "save"} reached the
            server. Saving and editing are paused until we can check, so the question isn’t added twice and
            nothing you type is lost when the check finishes.
          </p>
          <div>
            <Button type="button" variant="secondary" onClick={() => void checkAgain()} disabled={busy}>
              {checking ? "Checking…" : "Check again"}
            </Button>
          </div>
        </div>
      )}

      <p className="text-[12px] text-text/55">Changes affect your live RSVP immediately.</p>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy || !!unconfirmed}>
          {saving ? "Saving…" : "Save question"}
        </Button>
      </div>
      </fieldset>
    </form>
  );
}
