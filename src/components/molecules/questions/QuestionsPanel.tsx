// src/components/molecules/questions/QuestionsPanel.tsx
//
// The self-contained question manager: list, hidden group, built-in fields,
// suggestions and the editor. CoupleQuestionsPage and FormFieldsPage render this
// directly; the designer's Questions panel mounts it with `compact`.
//
// Every write goes through here and every result envelope is checked, because
// the question endpoints report refusals inside HTTP 200 (utils/apiEnvelope).
import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { PlusIcon } from "@heroicons/react/solid";

import {
  useFormFields,
  useUpdateFormField,
  useActivateFormField,
  useDeactivateFormField,
  useDeleteFormField,
  useQuestionsLiveSync,
  QuestionOfflineError,
  isWriteOutcomeUnknown,
  checkQuestionWrite,
  type FormFieldConfig,
} from "../../../api/hooks/useFormFieldsApi";
import { Button } from "../../atoms/Button";
import { Modal } from "../Modal";
import { DeleteConfirmationModal } from "../DeleteConfirmationModal";
import { envelopeError } from "../../../utils/apiEnvelope";
import {
  BUILT_IN_LIST,
  fieldKey,
  findSameText,
  payloadFromField,
  planMove,
  sortQuestions,
  TYPE_NUMBER_MAP,
} from "../../../utils/questionForm";
import { QuestionEditorForm } from "./QuestionEditorForm";
import { createQuestionDraftStore, type QuestionDraftStore, type QuestionEditorTarget, type NewPrefill } from "./questionDraftStore";
import { QuestionList } from "./QuestionList";
import { useRsvpsApi } from "../../../api/hooks/useRsvpsApi";
import { QUESTION_SUGGESTIONS, type QuestionSuggestion } from "./questionSuggestions";

export interface QuestionsPanelProps {
  eventGuid: string;
  /** Called with the question id after a question is created or updated. */
  onSaved?: (questionId: string) => void;
  /** Designer side panel: editor shows inline instead of in a modal, tighter spacing. */
  compact?: boolean;
  /** Demo: show the list but offer nothing that writes. */
  readOnly?: boolean;
  /** Called instead of opening the editor when readOnly (e.g. to show a sign-up gate). */
  onBlockedAction?: () => void;
  /**
   * Designer only. Keeps the editor and its unsaved input alive across a remount
   * of this panel, and turns on the unsaved-question guard: opening another
   * question (a suggestion, Edit, Add) while this one has unsaved input asks first.
   */
  draftStore?: QuestionDraftStore;
  /** Reports whether the open editor holds input that is not saved. */
  onDirtyChange?: (dirty: boolean) => void;
}

type Editor = QuestionEditorTarget;

type Notice = { kind: "ok" | "error"; msg: string };

export function QuestionsPanel({ eventGuid, onSaved, compact, readOnly, onBlockedAction, draftStore, onDirtyChange }: QuestionsPanelProps) {
  useQuestionsLiveSync(eventGuid);
  const { data: raw, isLoading, isError, refetch } = useFormFields(eventGuid);
  const updateField = useUpdateFormField(eventGuid);
  const activateField = useActivateFormField(eventGuid);
  const deactivateField = useDeactivateFormField(eventGuid);
  const deleteField = useDeleteFormField(eventGuid);
  const qc = useQueryClient();

  // The write lock and the editor's request identity live in a store, so they survive a
  // remount. Without a host-owned store the panel keeps a private one (no draft restore).
  const [ownStore] = useState(() => (draftStore ? null : createQuestionDraftStore()));
  const store = (draftStore ?? ownStore) as QuestionDraftStore;
  const [editor, setEditorState] = useState<Editor | null>(() => draftStore?.get().editor ?? null);
  // A question write is in flight: nothing may open, switch or close the editor.
  // Also locked while a write is unconfirmed: opening another editor would drop
  // the "check first" state and allow a second copy (A2).
  const [locked, setLocked] = useState(() => store.get().saving || !!store.get().unconfirmed);
  // An unsaved question is open and the host asked for another one.
  const [switchPrompt, setSwitchPrompt] = useState<null | { run: () => void }>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const busyRef = useRef(new Set<string>());
  const [moving, setMoving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<FormFieldConfig | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [duplicate, setDuplicate] = useState<{ suggestion: QuestionSuggestion; existing: FormFieldConfig } | null>(null);

  const fields = useMemo(
    () => sortQuestions((Array.isArray(raw) ? raw : []).filter((f) => !f.isDeleted)),
    [raw]
  );
  const active = useMemo(() => fields.filter((f) => f.isActive !== false), [fields]);
  const hidden = useMemo(() => fields.filter((f) => f.isActive === false), [fields]);

  function lockKeys(keys: string[]): boolean {
    if (keys.some((k) => busyRef.current.has(k))) return false;
    keys.forEach((k) => busyRef.current.add(k));
    setBusy(new Set(busyRef.current));
    return true;
  }
  function unlockKeys(keys: string[]) {
    keys.forEach((k) => busyRef.current.delete(k));
    setBusy(new Set(busyRef.current));
  }

  // A form closed by an earlier copy of this panel (a save started before a
  // remount finished) clears the store: close this copy's editor too.
  useEffect(() => {
    return store.subscribe(() => {
      setLocked(store.get().saving || !!store.get().unconfirmed);
      if (draftStore && draftStore.get().editor === null) setEditorState((cur) => (cur ? null : cur));
    });
  }, [store, draftStore]);

  // Every change of the open editor goes through here, so the store (if any) and
  // the parent's dirty flag never disagree with what is on screen.
  // Returns false (and changes nothing) while a question write is in flight.
  function setEditor(next: Editor | null): boolean {
    if (!(next ? store.setEditor(next) : store.clear())) return false;
    setEditorState(next);
    setSwitchPrompt(null);
    onDirtyChange?.(false);
    return true;
  }
  // Every entry that opens or switches the editor passes here first, dirty or not.
  function blockedByWrite(): boolean {
    const s = store.get();
    if (s.unconfirmed && !s.saving) {
      setNotice({ kind: "error", msg: "Please use Check again on the open question first, so it isn’t added twice." });
      return true;
    }
    if (!s.saving) return false;
    setNotice({ kind: "error", msg: "Please wait, your question is still being saved." });
    return true;
  }
  // With a store, replacing an editor that holds unsaved input asks first.
  function guardSwitch(run: () => void) {
    if (blockedByWrite()) return;
    if (draftStore && editor && draftStore.get().dirty) setSwitchPrompt({ run });
    else run();
  }

  function openNew(prefill?: NewPrefill) {
    if (readOnly) return onBlockedAction?.();
    guardSwitch(() => {
      if (!setEditor({ mode: "new", prefill })) return;
      setNotice(null);
      setDuplicate(null);
    });
  }
  function openEdit(q: FormFieldConfig) {
    if (readOnly) return onBlockedAction?.();
    guardSwitch(() => {
      if (!setEditor({ mode: "edit", question: q })) return;
      setNotice(null);
      setDuplicate(null);
    });
  }

  function pickSuggestion(s: QuestionSuggestion) {
    if (readOnly) return onBlockedAction?.();
    const same = findSameText(fields, s.text);
    if (same) {
      guardSwitch(() => {
        if (!setEditor(null)) return;
        setDuplicate({ suggestion: s, existing: same });
      });
      return;
    }
    openNew({ text: s.text, type: TYPE_NUMBER_MAP[s.type], options: s.options ?? [], hint: s.hint });
  }

  // ─── Hide / restore ──────────────────────────────────────────────────────
  async function toggle(f: FormFieldConfig) {
    const key = fieldKey(f);
    if (!key || !lockKeys([key])) return;
    const hiding = f.isActive !== false;
    const name = f.text || f.label || "The question";
    setNotice(null);
    try {
      const res = hiding
        ? await deactivateField.mutateAsync({ questionId: key, eventId: eventGuid })
        : await activateField.mutateAsync({ questionId: key, eventId: eventGuid });
      const err = envelopeError(res);
      setNotice(
        err
          ? { kind: "error", msg: err }
          : {
              kind: "ok",
              msg: hiding
                ? `“${name}” is hidden. Guests no longer see it and their answers are kept. You can restore it below.`
                : `“${name}” is back on your invite.`,
            }
      );
    } catch (e) {
      if (isWriteOutcomeUnknown(e)) {
        // Sent, answer lost: read the list back instead of guessing.
        const r = await checkQuestionWrite(qc, eventGuid, (list) => ({
          applied: list.some((x) => fieldKey(x) === key && (hiding ? x.isActive === false : x.isActive !== false)),
        }));
        setNotice(
          r.state === "applied"
            ? {
                kind: "ok",
                msg: hiding
                  ? `“${name}” is hidden. Guests no longer see it and their answers are kept. You can restore it below.`
                  : `“${name}” is back on your invite.`,
              }
            : r.state === "absent"
            ? { kind: "error", msg: `The connection dropped before the server answered. “${name}” doesn’t look ${hiding ? "hidden" : "restored"}: the list, checked just now, shows its current state. You can try again.` }
            : { kind: "error", msg: `The connection dropped before the server answered, so we can’t tell whether “${name}” was ${hiding ? "hidden" : "restored"}. Refresh the list to check before trying again.` }
        );
      } else {
        setNotice({
          kind: "error",
          msg: e instanceof QuestionOfflineError
            ? `You are offline, so that question was not ${hiding ? "hidden" : "restored"}. Reconnect, then try again.`
            : `We couldn’t ${hiding ? "hide" : "restore"} that question. Please try again.`,
        });
      }
    } finally {
      unlockKeys([key]);
    }
  }

  // ─── Reorder: sequential Update writes, every envelope checked ───────────
  async function move(f: FormFieldConfig, dir: -1 | 1) {
    if (moving) return;
    const writes = planMove(active, fieldKey(f), dir);
    if (writes.length === 0) return;
    const keys = writes.map((w) => fieldKey(w.field));
    if (!lockKeys(keys)) return;
    setMoving(true);
    setNotice(null);
    let failed: { name: string; msg: string; refused: boolean } | null = null;
    try {
      for (const w of writes) {
        try {
          const res = await updateField.mutateAsync({
            ...payloadFromField(w.field, eventGuid, { order: w.order }),
            questionId: fieldKey(w.field),
          });
          const err = envelopeError(res);
          if (err) {
            failed = {
              name: w.field.text || w.field.label || "A question",
              msg: err,
              refused: (res as { statusCode?: unknown })?.statusCode === 422,
            };
            break;
          }
        } catch {
          failed = { name: w.field.text || w.field.label || "A question", msg: "The request failed.", refused: false };
          break;
        }
      }
    } finally {
      unlockKeys(keys);
      setMoving(false);
    }
    if (failed) {
      // No fake rollback: show whatever the server really holds now.
      await refetch();
      setNotice({
        kind: "error",
        msg: failed.refused
          ? `“${failed.name}” can’t move. Answered questions can’t be reordered. The list shows the current order.`
          : `“${failed.name}” couldn’t be moved: ${failed.msg} The list shows the current order.`,
      });
    }
  }

  async function confirmDelete() {
    const target = deleteTarget;
    const key = target ? fieldKey(target) : "";
    if (!target || !key || !lockKeys([key])) return;
    setDeleting(true);
    setNotice(null);
    try {
      const res = await deleteField.mutateAsync({ questionId: key, eventId: eventGuid });
      const err = envelopeError(res);
      setNotice(err ? { kind: "error", msg: err } : { kind: "ok", msg: "The question was deleted." });
    } catch (e) {
      if (isWriteOutcomeUnknown(e)) {
        // Sent, answer lost: a deleted question is gone from the server's list.
        const r = await checkQuestionWrite(qc, eventGuid, (list) => ({
          applied: !list.some((x) => fieldKey(x) === key && x.isDeleted !== true),
        }));
        setNotice(
          r.state === "applied"
            ? { kind: "ok", msg: "The question was deleted." }
            : r.state === "absent"
            ? { kind: "error", msg: "The connection dropped before the server answered. The question is still on your list, checked just now, so it doesn’t look deleted. You can try again." }
            : { kind: "error", msg: "The connection dropped before the server answered, so we can’t tell whether the question was deleted. Refresh the list to check before trying again." }
        );
      } else {
        setNotice({
          kind: "error",
          msg: e instanceof QuestionOfflineError
            ? "You are offline, so the question was not deleted. Reconnect, then try again."
            : "We couldn’t delete that question. Please try again.",
        });
      }
    } finally {
      unlockKeys([key]);
      setDeleting(false);
      setDeleteTarget(null);
    }
  }

  // Request identity of the open editor: only a write that started here may close it.
  const sessionId = store.get().session;
  const editorNode =
    editor && (
      <QuestionEditorForm
        // A fresh form per target; never reseeded by a background refetch.
        key={`${sessionId}-${editor.mode === "edit" ? `edit-${fieldKey(editor.question)}` : `new-${editor.prefill?.text ?? ""}`}`}
        sessionId={sessionId}
        eventGuid={eventGuid}
        question={editor.mode === "edit" ? editor.question : undefined}
        prefill={editor.mode === "new" ? editor.prefill : undefined}
        compact={compact}
        restoreDraft={draftStore && draftStore.get().editor === editor ? draftStore.get().draft : null}
        onDraftChange={draftStore ? (d, dirty) => { draftStore.setDraft(d, dirty); onDirtyChange?.(dirty); } : undefined}
        draftStore={store}
        onSaved={(id) => {
          setNotice({ kind: "ok", msg: "Question saved. It is live on your RSVP now." });
          onSaved?.(id);
        }}
        onClose={() => {
          // A stale callback (an editor that is no longer the open one) changes nothing.
          if (store.get().session === sessionId) setEditor(null);
        }}
      />
    );

  // Designer: the host came here for their own questions, so they come first.
  const tight = !!compact;
  const showBuiltIn = new URLSearchParams(window.location.search).get("show") === "built-in";
  // The server refuses edits and moves once a guest has answered; replies say which those are.
  const { data: replies = [] } = useRsvpsApi(tight ? eventGuid : "");
  const answered = new Set(replies.flatMap((r) => (r.answers ?? []).map((a) => String(a.questionId))));

  return (
    <div className={`flex flex-col ${compact ? "gap-3" : "gap-5"}`}>
      {tight && (
        <div className="rounded-xl border border-primary/15 bg-primary/5 px-3 py-2.5 text-[12.5px] leading-snug text-text/80">
          <p><b className="font-semibold text-text">Changes go live right away.</b> Undo, Save draft and Publish only affect the design. Ask each question once per party.</p>
        </div>
      )}
      {!tight && <div className="rounded-xl border border-primary/15 bg-primary/5 px-4 py-3 text-[13px] text-text/80">
        <p className="font-semibold text-text">One reply covers the whole party.</p>
        <p className="mt-0.5">
          Ask each question once per household, for example “How many vegetarian meals does your party need?”
          Changes affect your live RSVP immediately.
        </p>
        {compact && (
          <p data-testid="questions-save-separately" className="mt-1 text-[12px] text-text/65">
            Questions save on their own. Save draft and Publish only change the page design, not these questions.
          </p>
        )}
      </div>}

      {notice && (
        <div
          role={notice.kind === "error" ? "alert" : "status"}
          className={`rounded-xl border px-4 py-3 text-sm ${
            notice.kind === "error"
              ? "border-amber-300 bg-amber-50 text-amber-900"
              : "border-green-300 bg-green-50 text-green-900"
          }`}
        >
          {notice.msg}
        </div>
      )}

      {/* ─── Built-in fields: asked on every RSVP, never created as questions ─── */}
      {tight && (
        <details open={showBuiltIn} className="rounded-xl border border-primary/10 bg-white px-3 py-2.5 text-[12.5px]">
          <summary className="cursor-pointer font-semibold text-text">Guest details: 4 built-in fields</summary>
          <ul className="mt-2 flex flex-col gap-1.5">{BUILT_IN_LIST.map((b) => <li key={b.label} className="flex justify-between gap-3"><span className="shrink-0 font-semibold text-text">{b.label}</span><span className="text-right text-text/60">{b.hint}</span></li>)}</ul>
          <p className="mt-2 border-t border-primary/10 pt-2 text-text/60">Choose which of these show on the form in the Guest details block.</p>
        </details>
      )}
      {!tight && <section aria-labelledby="builtin-h" className="flex flex-col gap-2">
        <h3 id="builtin-h" className="text-[12px] font-extrabold uppercase tracking-widest text-text/45">
          Always asked (built in)
        </h3>
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {BUILT_IN_LIST.map((b) => (
            <li
              key={b.label}
              className="flex items-center justify-between gap-2 rounded-xl border border-primary/10 bg-white/60 px-3 py-2 text-[13px]"
            >
              <span className="font-semibold text-text">{b.label}</span>
              <span className="text-text/55">Built-in · {b.hint}</span>
            </li>
          ))}
        </ul>
      </section>}

      {/* ─── Add + suggestions ─── */}
      <section data-tour="formfields-actions" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[12px] font-extrabold uppercase tracking-widest text-text/45">Your questions</h3>
          <Button onClick={() => openNew()} disabled={locked} className="whitespace-nowrap">
            <PlusIcon className="mr-1 h-4 w-4" />
            Add question
          </Button>
        </div>
        <details open={!tight || fields.length === 0} className={tight ? "text-[12.5px]" : "contents"}>
        <summary className={tight ? "mb-2 w-fit cursor-pointer font-semibold text-primary" : "hidden"}>Need ideas?</summary>
        <div className="flex flex-wrap items-center gap-2" aria-label="Question ideas">
          {!tight && <span className="text-[12px] text-text/55">Ideas:</span>}
          {QUESTION_SUGGESTIONS.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => pickSuggestion(s)}
              disabled={locked}
              className="rounded-full disabled:cursor-not-allowed disabled:opacity-50 border border-primary/20 bg-white px-3 py-1 text-[12.5px] font-semibold text-text/75 transition-colors hover:border-primary/50 hover:text-text"
            >
              + {s.label}
            </button>
          ))}
        </div>
        </details>
      </section>

      {duplicate && (
        <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p>
            You already have “{duplicate.existing.text || duplicate.existing.label}”
            {duplicate.existing.isActive === false ? " (hidden)" : ""}.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button variant="secondary" disabled={locked} onClick={() => openEdit(duplicate.existing)}>
              Edit it
            </Button>
            {duplicate.existing.isActive === false && (
              <Button
                onClick={() => {
                  const q = duplicate.existing;
                  setDuplicate(null);
                  void toggle(q);
                }}
              >
                Restore it
              </Button>
            )}
            <Button variant="secondary" onClick={() => setDuplicate(null)}>
              Dismiss
            </Button>
          </div>
        </div>
      )}

      {switchPrompt && (
        <div role="alert" data-testid="question-switch-prompt" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-semibold">You have an unsaved question.</p>
          <p className="mt-1">Opening another question now would lose what you typed. Nothing has been sent to your guests.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setSwitchPrompt(null)}>
              Keep editing
            </Button>
            <Button
              disabled={locked}
              onClick={() => {
                if (blockedByWrite()) return;
                const go = switchPrompt.run;
                setSwitchPrompt(null);
                go();
              }}
            >
              Discard and continue
            </Button>
          </div>
        </div>
      )}

      {compact && editorNode && (
        <div className="rounded-xl border border-primary/20 bg-white p-4">
          <h3 className="mb-3 text-[15px] font-semibold text-text">
            {editor?.mode === "edit" ? "Edit question" : "New question"}
          </h3>
          {editorNode}
        </div>
      )}

      {/* ─── The questions ─── */}
      <div data-tour="formfields-list" className="flex flex-col gap-4">
        {isLoading ? (
          <p className="text-sm text-text/55">Loading questions…</p>
        ) : isError ? (
          <div role="alert" className="rounded-xl border border-red-300 bg-white px-4 py-3 text-sm text-red-600">
            Couldn’t load your questions.{" "}
            <button type="button" onClick={() => void refetch()} className="font-semibold underline">
              Retry
            </button>
          </div>
        ) : fields.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-primary/25 bg-white px-6 py-8 text-center">
            <p className="text-[15px] font-semibold text-text">Basic RSVP only</p>
            <p className="max-w-sm text-sm text-text/60">
              Guests are asked their name, contact, party size and an optional message. Add a question for
              anything else. You can still preview and publish your invite without any.
            </p>
          </div>
        ) : (
          <>
            {active.length > 0 && (
              <QuestionList
                stacked={tight} answered={tight ? answered : undefined}
                items={active}
                busyKeys={busy}
                moving={moving}
                readOnly={readOnly}
                onEdit={openEdit}
                onToggle={(f) => void toggle(f)}
                onMove={(f, d) => void move(f, d)}
                onDelete={setDeleteTarget}
              />
            )}
            {hidden.length > 0 && (
              <section aria-labelledby="hidden-h" className="flex flex-col gap-2">
                <h3 id="hidden-h" className="text-[12px] font-extrabold uppercase tracking-widest text-text/45">
                  Hidden ({hidden.length})
                </h3>
                <p className="text-[12px] text-text/55">
                  Hidden questions stay off your invite but keep every answer guests already gave.
                </p>
                <QuestionList
                  stacked={tight} answered={tight ? answered : undefined}
                  items={hidden}
                  hidden
                  busyKeys={busy}
                  moving={moving}
                  readOnly={readOnly}
                  onEdit={openEdit}
                  onToggle={(f) => void toggle(f)}
                  onMove={() => undefined}
                  onDelete={setDeleteTarget}
                />
              </section>
            )}
          </>
        )}
      </div>

      {!compact && editorNode && (
        <Modal
          isOpen
          onClose={() => { setEditor(null); }}
          title={editor?.mode === "edit" ? "Edit question" : "New question"}
          showCloseButton
        >
          {editorNode}
        </Modal>
      )}

      <DeleteConfirmationModal
        isOpen={!!deleteTarget}
        isDeleting={deleting}
        title="Delete this question for good?"
        description="This cannot be undone. If you only want it off your invite for now, hide it instead."
        confirmLabel="Delete for good"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void confirmDelete()}
      >
        <p className="text-sm text-text/70">
          “{deleteTarget?.text || deleteTarget?.label}” will be removed permanently.
        </p>
        {deleteTarget?.isActive !== false && (
          <button
            type="button"
            className="mt-3 text-sm font-semibold text-primary underline"
            onClick={() => {
              const t = deleteTarget;
              setDeleteTarget(null);
              if (t) void toggle(t);
            }}
          >
            Hide it instead
          </button>
        )}
      </DeleteConfirmationModal>
    </div>
  );
}
