import type { ChecklistItem } from "../../../api/hooks/useChecklistApi";
import { formatEventDate } from "../../../utils/eventUtils";
import { StudioButton, StudioTag } from "../../studio/Studio";
import { isOverdue } from "./checklistTasks";

interface TaskRowProps {
  item: ChecklistItem;
  busy: boolean;
  onToggle: () => void;
  /** Opens the task's actions. Omit for the compact row, which only ticks. */
  onMenu?: () => void;
}

export function TaskRow({ item, busy, onToggle, onMenu }: TaskRowProps) {
  const overdue = isOverdue(item);
  const full = !!onMenu;
  const meta = [full && item.category, item.dueDate && `Due ${formatEventDate(item.dueDate)}`]
    .filter(Boolean)
    .join(" · ");

  return (
    <li
      className={`st-line flex items-center gap-2.5 ${full ? "p-3.5" : "relative px-2 py-1.5"} ${
        overdue ? "bg-[#fff8ee] shadow-[inset_4px_0_0_#b94e2b]" : ""
      }`}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={item.isCompleted}
        aria-label={item.title}
        disabled={busy}
        onClick={onToggle}
        // The compact row has no other action, so all of it ticks.
        className={`grid h-11 w-11 flex-shrink-0 cursor-pointer place-items-center rounded-full disabled:cursor-wait disabled:opacity-50 ${
          full ? "" : "after:absolute after:inset-0"
        }`}
      >
        <span
          aria-hidden="true"
          className={`grid place-items-center rounded-full border ${full ? "h-11 w-11 text-xl" : "h-6 w-6 text-sm"} ${
            item.isCompleted
              ? "border-[var(--st-green)] bg-[var(--st-green)] text-white"
              : "border-[#ae9987] bg-white"
          }`}
        >
          {item.isCompleted && "✓"}
        </span>
      </button>
      <div className="st-grow">
        {overdue && (
          <span className="mr-1.5">
            <StudioTag tone="warn">Overdue</StudioTag>
          </span>
        )}
        <b className={`${full ? "text-[15px]" : "text-[13.5px] font-semibold"} ${item.isCompleted ? "line-through" : ""}`}>
          {item.title}
        </b>
        {meta && <span className="st-small">{meta}</span>}
        {full && item.notes && <span className="st-small whitespace-pre-line">{item.notes}</span>}
      </div>
      {onMenu && (
        <StudioButton className="st-btn-icon" aria-label={`Actions for ${item.title}`} onClick={onMenu}>
          •••
        </StudioButton>
      )}
    </li>
  );
}
