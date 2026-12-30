// src/components/pages/Checklist/ChecklistItemFormModal.tsx
import { useState } from "react";
import { StudioButton, StudioDialog } from "../../studio/Studio";
import {
  useCreateChecklistItem,
  useUpdateChecklistItem,
  CHECKLIST_CATEGORIES,
  type ChecklistItem,
} from "../../../api/hooks/useChecklistApi";
import toast from "react-hot-toast";

interface ChecklistItemFormModalProps {
  onClose: () => void;
  eventGuid: string;
  initialData?: ChecklistItem;
}

/** Render it only while open: the fields start from initialData on mount. */
export function ChecklistItemFormModal({ onClose, eventGuid, initialData }: ChecklistItemFormModalProps) {
  const isEdit = !!initialData;
  const createItem = useCreateChecklistItem(eventGuid);
  const updateItem = useUpdateChecklistItem(eventGuid);

  const [title, setTitle] = useState(initialData?.title ?? "");
  const [category, setCategory] = useState(initialData?.category ?? "");
  const [dueDate, setDueDate] = useState(initialData?.dueDate?.split("T")[0] ?? "");
  const [notes, setNotes] = useState(initialData?.notes ?? "");
  const [error, setError] = useState<string | null>(null);
  const isPending = createItem.isPending || updateItem.isPending;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isPending) return;
    setError(null);

    if (!title.trim()) {
      setError("Title is required.");
      return;
    }

    const fields = {
      title: title.trim(),
      category: category || null,
      dueDate: dueDate || null,
      notes: notes.trim() || null,
    };
    try {
      if (initialData) {
        await updateItem.mutateAsync({ id: initialData.id, isCompleted: initialData.isCompleted, ...fields });
        toast.success("Task updated.");
      } else {
        await createItem.mutateAsync({ eventGuid, sortOrder: 0, ...fields });
        toast.success("Task added.");
      }
      onClose();
    } catch {
      setError("Something went wrong. Please try again.");
    }
  };

  return (
    <StudioDialog title={isEdit ? "Edit task" : "Add task"} onClose={onClose} busy={isPending}>
      <form onSubmit={handleSubmit} className="st-stack">
        <label className="st-field">
          Task
          <input
            className="st-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Book the venue"
            required
          />
        </label>
        <label className="st-field">
          Category
          <select className="st-input" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">No category</option>
            {CHECKLIST_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label className="st-field">
          Due date
          <input type="date" className="st-input" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </label>
        <label className="st-field">
          Notes
          <textarea
            className="st-input resize-none"
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Optional details…"
          />
        </label>

        {error && (
          <p role="alert" className="text-[#902f20]">
            {error}
          </p>
        )}

        <StudioButton type="submit" tone="primary" disabled={isPending}>
          {isPending ? "Saving…" : "Save task"}
        </StudioButton>
      </form>
    </StudioDialog>
  );
}
