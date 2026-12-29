// src/components/molecules/ChecklistPanel.tsx
//
// The event's real checklist, tickable in place. Couple Home shows the next few
// open tasks; Big Day's "Get ready" shows all of them. Adding, editing and
// deleting stay on /app/checklist, which this links to.

import { Link } from "react-router";
import toast from "react-hot-toast";
import { ArrowRightIcon } from "@heroicons/react/solid";

import { Button } from "../atoms/Button";
import {
  useChecklistApi,
  useSeedChecklist,
  useUpdateChecklistItem,
  type ChecklistItem,
} from "../../api/hooks/useChecklistApi";
import type { ChecklistStats } from "../../types/dashboard";
import { daysUntilEvent, formatEventDate } from "../../utils/eventUtils";

export interface ChecklistProgress {
  done: number;
  total: number;
}

/**
 * Progress from the live list, falling back to the dashboard's own counts until
 * it loads. The list wins because the dashboard is cached for 60s server-side,
 * so a task ticked here would otherwise not move the bar.
 */
export function checklistProgress(
  items: ChecklistItem[] | undefined,
  stats: ChecklistStats | undefined
): ChecklistProgress | null {
  if (items && items.length > 0)
    return { done: items.filter((i) => i.isCompleted).length, total: items.length };
  if (stats) return { done: stats.completedItems, total: stats.totalItems };
  return items ? { done: 0, total: 0 } : null;
}

export function ProgressBar({ done, total, label }: ChecklistProgress & { label: string }) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      className="h-2 w-full overflow-hidden rounded-full bg-primary/12"
    >
      <div className="h-full rounded-full bg-button transition-all" style={{ width: `${pct}%` }} />
    </div>
  );
}

interface ChecklistPanelProps {
  eventId: string;
  /** Dashboard counts, used until the list itself has loaded. */
  stats?: ChecklistStats;
  /** Most open tasks to list. Omit for all of them, finished ones included. */
  limit?: number;
}

export function ChecklistPanel({ eventId, stats, limit }: ChecklistPanelProps) {
  const { data: items, isLoading, isError, refetch } = useChecklistApi(eventId);
  const update = useUpdateChecklistItem(eventId);
  const seed = useSeedChecklist(eventId);

  const list = Array.isArray(items) ? items : undefined;
  const progress = checklistProgress(list, stats);
  const open = (list ?? []).filter((i) => !i.isCompleted);
  const finished = (list ?? []).filter((i) => i.isCompleted);
  const rows = limit === undefined ? [...open, ...finished] : open.slice(0, limit);
  const remaining = progress ? progress.total - progress.done : 0;

  const toggle = (item: ChecklistItem) =>
    update.mutate(
      {
        id: item.id,
        title: item.title,
        isCompleted: !item.isCompleted,
        category: item.category,
        dueDate: item.dueDate,
        notes: item.notes,
      },
      { onError: () => toast.error("Couldn’t update that task. Please try again.") }
    );

  return (
    <section
      aria-label="Checklist"
      className="rounded-2xl border border-primary/10 bg-white p-4 sm:p-5"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display text-xl text-text">Checklist</h2>
        {progress && progress.total > 0 && (
          <span className="text-sm font-bold tabular-nums text-text" aria-live="polite">
            {progress.done}/{progress.total}
          </span>
        )}
      </div>

      {progress && progress.total > 0 && (
        <>
          <div className="mt-3">
            <ProgressBar {...progress} label="Checklist progress" />
          </div>
          <p className="mt-2 text-[13px] text-text/65">
            {remaining === 0
              ? "Everything on your checklist is done 🤍"
              : `${remaining} ${remaining === 1 ? "thing" : "things"} left before the big day.`}
          </p>
        </>
      )}

      {isLoading && (
        <p className="py-4 text-[13px] text-text/60" role="status">
          Loading your tasks…
        </p>
      )}

      {isError && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px] text-text/70" role="status">
          We couldn’t load your tasks.
          <button
            type="button"
            onClick={() => void refetch()}
            className="rounded-full border border-button/30 px-3 py-1 text-xs font-semibold text-button hover:border-button"
          >
            Reload tasks
          </button>
        </div>
      )}

      {/* Nothing seeds a checklist when an event is created, so an empty one is
          normal: offer a start, not a demoralising 0%. */}
      {!isLoading && !isError && progress?.total === 0 ? (
        <div className="mt-2">
          <p className="text-[15px] font-bold text-text">Start your checklist</p>
          <p className="mt-0.5 text-[13px] text-text/65">
            Keep track of everything you need to do before the big day.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              variant="secondary"
              className="!px-3 !py-2 !text-xs"
              disabled={seed.isPending}
              onClick={() =>
                seed.mutate(undefined, {
                  onSuccess: () => toast.success("Starter checklist loaded!"),
                  onError: () => toast.error("Could not load starter checklist."),
                })
              }
            >
              {seed.isPending ? "Loading…" : "Use our starter list"}
            </Button>
            <Link
              to="/app/checklist"
              className="inline-flex items-center rounded-xl px-3 py-2 text-xs font-semibold text-button hover:bg-primary/5"
            >
              Write my own
            </Link>
          </div>
        </div>
      ) : (
        <>
          {rows.length > 0 && (
            <ul className="mt-2 divide-y divide-primary/10">
              {rows.map((item) => {
                const left = item.isCompleted ? null : daysUntilEvent(item.dueDate);
                return (
                  <li key={item.id}>
                    <label className="flex min-h-11 cursor-pointer items-center gap-3 py-2.5 text-[13.5px]">
                      <input
                        type="checkbox"
                        checked={item.isCompleted}
                        disabled={update.isPending && update.variables?.id === item.id}
                        onChange={() => toggle(item)}
                        className="h-[18px] w-[18px] flex-shrink-0 accent-button"
                      />
                      <span
                        className={`min-w-0 flex-1 break-words ${
                          item.isCompleted ? "text-text/55 line-through" : "text-text"
                        }`}
                      >
                        {item.title}
                      </span>
                      {left !== null && (
                        <span
                          className={`flex-shrink-0 text-[11.5px] ${
                            left < 0 ? "font-semibold text-red-700" : "text-text/60"
                          }`}
                        >
                          {left < 0 ? "Was due" : "Due"} {formatEventDate(item.dueDate)}
                        </span>
                      )}
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
          <Link
            to="/app/checklist"
            className="mt-2 inline-flex items-center gap-2 rounded-lg py-2 text-[13px] font-semibold text-button hover:underline"
          >
            {limit === undefined ? "Add or edit tasks" : "All tasks"}
            <ArrowRightIcon className="h-4 w-4" />
          </Link>
        </>
      )}
    </section>
  );
}
