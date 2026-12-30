// src/components/pages/Checklist/ChecklistPage.tsx
import { useState } from "react";
import toast from "react-hot-toast";

import { PageLoader } from "../../atoms/PageLoader";
import { DeleteConfirmationModal } from "../../molecules/DeleteConfirmationModal";
import { NoEventsState } from "../../molecules/NoEventsState";
import { StudioButton, StudioDialog, StudioEmpty, StudioPage } from "../../studio/Studio";
import { useEventContext } from "../../../context/EventContext";
import {
  useChecklistApi,
  useDeleteChecklistItem,
  useSeedChecklist,
  CHECKLIST_CATEGORIES,
  type ChecklistItem,
} from "../../../api/hooks/useChecklistApi";
import { ChecklistItemFormModal } from "./ChecklistItemFormModal";
import { TaskRow } from "./TaskRow";
import { splitTasks, useToggleTask } from "./checklistTasks";

type Dialog =
  | { type: "add" }
  | { type: "menu" | "edit" | "delete"; item: ChecklistItem }
  | null;

export default function ChecklistPage() {
  const { eventId, eventsLoading } = useEventContext()!;
  const { data: items = [], isLoading, isError } = useChecklistApi(eventId);
  const { toggle, busy } = useToggleTask(eventId);
  const deleteItem = useDeleteChecklistItem(eventId);
  const seedChecklist = useSeedChecklist(eventId);

  const [dialog, setDialog] = useState<Dialog>(null);
  const [category, setCategory] = useState("");

  if (eventsLoading) return <PageLoader message="Loading..." />;
  if (!eventId) return <NoEventsState title="No Events" message="Create your first event to use the checklist." />;
  if (isLoading) return <PageLoader message="Loading checklist..." />;
  if (isError) return <div className="text-red-500 p-4">Failed to load checklist.</div>;

  const total = items.length;
  const completed = items.filter((i) => i.isCompleted).length;
  const categories = CHECKLIST_CATEGORIES.filter((c) => items.some((i) => i.category === c));
  // The last task of the chosen category may have been deleted or moved.
  const active = categories.some((c) => c === category) ? category : "";
  const { outstanding, done } = splitTasks(active ? items.filter((i) => i.category === active) : items);

  const close = () => setDialog(null);

  const handleDelete = async () => {
    if (dialog?.type !== "delete") return;
    try {
      await deleteItem.mutateAsync(dialog.item.id);
      toast.success("Task deleted.");
      close();
    } catch {
      toast.error("Failed to delete task.");
    }
  };

  const handleSeed = async () => {
    try {
      await seedChecklist.mutateAsync();
      toast.success("Starter checklist loaded!");
    } catch {
      toast.error("Could not load starter checklist.");
    }
  };

  const row = (item: ChecklistItem) => (
    <TaskRow
      key={item.id}
      item={item}
      busy={busy.has(item.id)}
      onToggle={() => void toggle(item)}
      onMenu={() => setDialog({ type: "menu", item })}
    />
  );

  return (
    <>
      <StudioPage
        title="Checklist"
        actions={
          <span data-tour="checklist-actions">
            <StudioButton tone="primary" onClick={() => setDialog({ type: "add" })}>
              + Add task
            </StudioButton>
          </span>
        }
      >
        {total === 0 ? (
          <StudioEmpty title="Plan your first steps" text="Create a task above or start with a suggested list.">
            <StudioButton tone="soft" onClick={handleSeed} disabled={seedChecklist.isPending}>
              {seedChecklist.isPending ? "Loading…" : "Use starter checklist"}
            </StudioButton>
          </StudioEmpty>
        ) : (
          <>
            <div className="st-between">
              <div data-tour="checklist-stats" className="st-grow">
                <b>
                  {completed} of {total} done
                </b>{" "}
                · {total - completed} left
                <progress
                  aria-label="Tasks done"
                  className="mt-1.5 block h-2.5 w-full appearance-none overflow-hidden rounded-full [&::-moz-progress-bar]:bg-[var(--st-green)] [&::-webkit-progress-bar]:bg-[var(--st-line)] [&::-webkit-progress-value]:bg-[var(--st-green)]"
                  value={completed}
                  max={total}
                />
              </div>
              {categories.length > 0 && (
                <select
                  data-tour="checklist-filters"
                  aria-label="Filter by category"
                  className="st-input !w-auto max-w-full"
                  value={active}
                  onChange={(e) => setCategory(e.target.value)}
                >
                  <option value="">All categories</option>
                  {categories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div data-tour="checklist-list" className="st-stack">
              <h2 className="st-h2">Outstanding ({outstanding.length})</h2>
              {outstanding.length > 0 ? (
                <ul aria-label="Outstanding tasks" className="st-panel overflow-hidden">
                  {outstanding.map(row)}
                </ul>
              ) : (
                <StudioEmpty
                  title="All caught up"
                  text={active ? "No outstanding tasks in this category." : "All tasks completed."}
                />
              )}
              <details className="st-panel st-details overflow-hidden">
                <summary className="px-3.5">Done ({done.length})</summary>
                <ul aria-label="Done tasks">{done.map(row)}</ul>
              </details>
            </div>
          </>
        )}
      </StudioPage>

      {(dialog?.type === "add" || dialog?.type === "edit") && (
        <ChecklistItemFormModal
          onClose={close}
          eventGuid={eventId}
          initialData={dialog.type === "edit" ? dialog.item : undefined}
        />
      )}

      {dialog?.type === "menu" && (
        <StudioDialog key="menu" backdropCloses title={dialog.item.title} onClose={close}>
          <div className="st-stack">
            <StudioButton onClick={() => setDialog({ type: "edit", item: dialog.item })}>Edit task</StudioButton>
            <StudioButton tone="danger" onClick={() => setDialog({ type: "delete", item: dialog.item })}>
              Delete task
            </StudioButton>
          </div>
        </StudioDialog>
      )}

      <DeleteConfirmationModal
        isOpen={dialog?.type === "delete"}
        isDeleting={deleteItem.isPending}
        title="Delete task?"
        description="This task will be permanently removed."
        confirmLabel="Delete"
        onConfirm={handleDelete}
        onCancel={close}
      >
        <p className="text-sm text-gray-700 dark:text-gray-300">
          Delete <strong>{dialog?.type === "delete" ? dialog.item.title : ""}</strong>?
        </p>
      </DeleteConfirmationModal>
    </>
  );
}
