// src/components/molecules/questions/QuestionList.tsx
//
// Presentational rows for the question manager. No data fetching here: the
// panel owns state and every write, so this stays trivially reusable.
import { ArrowDownIcon, ArrowUpIcon, EyeIcon, EyeOffIcon, PencilIcon, TrashIcon } from "@heroicons/react/solid";
import type { FormFieldConfig } from "../../../api/hooks/useFormFieldsApi";
import { fieldKey, typeLabelOf } from "../../../utils/questionForm";

export interface QuestionListProps {
  items: FormFieldConfig[];
  /** Hidden rows have no ordering controls. */
  hidden?: boolean;
  /** Narrow panel: the actions sit under the question, not beside it. */
  stacked?: boolean;
  /** Questions guests already answered: only hiding is offered. */
  answered?: ReadonlySet<string>;
  /** Keys with a request in flight: those rows are disabled (no concurrent writes). */
  busyKeys: ReadonlySet<string>;
  /** Disables every ordering control while a move sequence runs. */
  moving?: boolean;
  readOnly?: boolean;
  onEdit: (f: FormFieldConfig) => void;
  onToggle: (f: FormFieldConfig) => void;
  onMove: (f: FormFieldConfig, dir: -1 | 1) => void;
  onDelete: (f: FormFieldConfig) => void;
}

const btn =
  "rounded-lg p-2 text-text/55 transition-colors hover:bg-primary/10 hover:text-text " +
  "disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent";

export function QuestionList({
  items,
  hidden,
  stacked,
  answered,
  busyKeys,
  moving,
  readOnly,
  onEdit,
  onToggle,
  onMove,
  onDelete,
}: QuestionListProps) {
  return (
    <ul className="flex flex-col gap-2">
      {items.map((f, i) => {
        const key = fieldKey(f);
        const name = f.text || f.label || "Untitled question";
        const rowBusy = busyKeys.has(key);
        const locked = !!answered?.has(key);
        const lockedAt = (n: number) => !!items[n] && !!answered?.has(fieldKey(items[n]));
        return (
          <li
            key={key || `${name}-${i}`}
            aria-busy={rowBusy}
            data-question-id={key}
            className={`flex ${stacked ? "flex-col gap-1 px-3 pb-1.5 pt-3" : "items-start justify-between gap-3 px-4 py-3"} rounded-xl border transition-colors ${
              hidden ? "border-primary/10 bg-white/60" : "border-primary/15 bg-white"
            } ${rowBusy ? "opacity-60" : ""}`}
          >
            <div className="min-w-0">
              <p className={`break-words text-[14.5px] font-semibold ${hidden ? "text-text/45" : "text-text"}`}>
                {name}
              </p>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12px] text-text/60">
                <span>{typeLabelOf(f)}</span>
                <span aria-hidden="true">·</span>
                <span>{f.isRequired ? "Required" : "Optional"}</span>
                <span aria-hidden="true">·</span>
                <span className={hidden ? "font-semibold text-text/50" : "font-semibold text-sect-guests"}>
                  {hidden ? "Hidden" : "Active"}
                </span>
              </p>
              {locked && !hidden && <p className="mt-1 text-[12px] text-text/65">Already answered. Hide it to stop asking and keep the replies.</p>}
            </div>

            {!readOnly && (
              <div className={`flex flex-shrink-0 flex-wrap gap-0.5 ${stacked ? "-ml-2" : "justify-end"}`}>
                {!hidden && !locked && (
                  <>
                    <button
                      type="button"
                      className={btn}
                      aria-label={`Move ${name} up`}
                      title="Move up"
                      disabled={rowBusy || moving || i === 0 || lockedAt(i - 1)}
                      onClick={() => onMove(f, -1)}
                    >
                      <ArrowUpIcon className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      className={btn}
                      aria-label={`Move ${name} down`}
                      title="Move down"
                      disabled={rowBusy || moving || i === items.length - 1 || lockedAt(i + 1)}
                      onClick={() => onMove(f, 1)}
                    >
                      <ArrowDownIcon className="h-4 w-4" />
                    </button>
                  </>
                )}
                {!locked && <button
                  type="button"
                  className={btn}
                  aria-label={`Edit ${name}`}
                  title="Edit"
                  disabled={rowBusy}
                  onClick={() => onEdit(f)}
                >
                  <PencilIcon className="h-4 w-4" />
                </button>}
                <button
                  type="button"
                  className={`${btn} ${locked ? "inline-flex items-center gap-1.5" : ""}`}
                  aria-label={hidden ? `Restore ${name}` : `Hide ${name}`}
                  title={hidden ? "Restore to the invite" : "Hide from the invite"}
                  disabled={rowBusy || moving}
                  onClick={() => onToggle(f)}
                >
                  {hidden ? <EyeIcon className="h-4 w-4" /> : <EyeOffIcon className="h-4 w-4" />}
                  {locked && !hidden && <span className="text-[12px] font-semibold">Hide</span>}
                </button>
                {!locked && <button
                  type="button"
                  className={`${btn} hover:!text-secondary`}
                  aria-label={`Delete ${name}`}
                  title="Delete"
                  disabled={rowBusy || moving}
                  onClick={() => onDelete(f)}
                >
                  <TrashIcon className="h-4 w-4" />
                </button>}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
