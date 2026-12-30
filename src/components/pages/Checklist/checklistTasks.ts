// What the Checklist page and the ChecklistPanel share, so the two agree on
// which tasks are overdue, what order they come in and how a tick is saved.
import { useRef, useState } from "react";
import toast from "react-hot-toast";

import { useUpdateChecklistItem, type ChecklistItem } from "../../../api/hooks/useChecklistApi";
import { daysUntilEvent } from "../../../utils/eventUtils";

/** By the user's local calendar day: due today is not overdue, undated never is. */
export function isOverdue(item: ChecklistItem): boolean {
  const left = daysUntilEvent(item.dueDate);
  return !item.isCompleted && left !== null && left < 0;
}

/**
 * Outstanding runs from the oldest date to the newest, which puts overdue on
 * top, then undated tasks. The sort is stable, so ties keep the API's order.
 */
export function splitTasks(items: ChecklistItem[]) {
  const due = (i: ChecklistItem) => i.dueDate?.slice(0, 10) || "9999-99-99";
  return {
    outstanding: items.filter((i) => !i.isCompleted).sort((a, b) => due(a).localeCompare(due(b))),
    done: items.filter((i) => i.isCompleted),
  };
}

/** Ticks or unticks a task. The row changes only once the server has saved it. */
export function useToggleTask(eventId: string | undefined) {
  const { mutateAsync } = useUpdateChecklistItem(eventId);
  // The ref blocks a second click before React has re-rendered the disabled button.
  const inFlight = useRef(new Set<string>());
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());

  const toggle = async (item: ChecklistItem) => {
    if (inFlight.current.has(item.id)) return;
    inFlight.current.add(item.id);
    setBusy(new Set(inFlight.current));
    try {
      await mutateAsync({
        id: item.id,
        title: item.title,
        isCompleted: !item.isCompleted,
        category: item.category,
        dueDate: item.dueDate,
        notes: item.notes,
      });
    } catch {
      toast.error("Couldn’t update that task. Please try again.");
    } finally {
      inFlight.current.delete(item.id);
      setBusy(new Set(inFlight.current));
    }
  };

  return { toggle, busy };
}
