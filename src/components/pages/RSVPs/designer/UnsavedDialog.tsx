import { useEffect, useRef } from "react";

export interface UnsavedAction {
  label: string;
  onClick: () => void;
  variant?: "primary" | "default" | "danger";
  disabled?: boolean;
}

interface Props {
  testId: string;
  title: string;
  message: string;
  actions: UnsavedAction[];
  /** Escape / backdrop behaves like this action (the safe one: Stay). */
  onDismiss: () => void;
  busy?: boolean;
}

const VARIANT: Record<NonNullable<UnsavedAction["variant"]>, string> = {
  primary: "bg-primary text-white hover:bg-primary/90",
  default: "border border-gray-300 text-gray-800 hover:bg-gray-50",
  danger: "border border-red-200 text-red-600 hover:bg-red-50",
};

/** Small modal asking what to do with unsaved edits. The first action is focused. */
export function UnsavedDialog({ testId, title, message, actions, onDismiss, busy }: Props) {
  const firstRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    firstRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onDismiss(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onDismiss, busy]);

  return (
    <div className="absolute inset-0 z-[90] flex items-center justify-center bg-black/40 px-4">
      <div role="alertdialog" aria-modal="true" aria-labelledby={`${testId}-title`} data-testid={testId}
        className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
        <h2 id={`${testId}-title`} className="text-base font-semibold text-gray-900">{title}</h2>
        <p className="mt-1 text-sm text-gray-600">{message}</p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          {actions.map((a, i) => (
            <button key={a.label} ref={i === 0 ? firstRef : undefined} type="button" onClick={a.onClick}
              disabled={busy || a.disabled}
              className={`rounded-md px-4 py-2 text-sm font-semibold disabled:opacity-50 ${VARIANT[a.variant ?? "default"]}`}>
              {a.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
