// src/components/molecules/ViewSwitch.tsx
//
// Couple | Planner. The one control that changes UI mode, in the same spot of
// the shared header in both shells and at every width. It changes only the
// chrome and page bodies: the route, the active event and the Rose/Slate
// palette all stay as they were.
//
// Not rendered for crew (confined to check-in by AppLayout) or in the demo
// (which forces couple mode, see UiModeContext).

import { useAuth } from "../../api/hooks/useAuth";
import { useUiMode, type UiMode } from "../../context/UiModeContext";
import { isDemoActive } from "../../demo";

const VIEWS: { mode: UiMode; label: string; title: string }[] = [
  { mode: "couple", label: "Couple", title: "Couple view: five simple sections" },
  { mode: "planner", label: "Planner", title: "Planner view: every tool" },
];

export function ViewSwitch() {
  const { mode, setMode } = useUiMode();
  const { userRole } = useAuth();

  if (userRole === 6 || isDemoActive()) return null;

  return (
    <div
      role="group"
      aria-label="Workspace view"
      className="flex flex-shrink-0 rounded-xl border border-primary/15 bg-background p-[3px]"
    >
      {VIEWS.map((v) => {
        const active = mode === v.mode;
        return (
          <button
            key={v.mode}
            type="button"
            title={v.title}
            aria-pressed={active}
            onClick={() => setMode(v.mode)}
            className={`rounded-[9px] px-2 py-1.5 text-xs font-semibold outline-none
                        focus-visible:ring-2 focus-visible:ring-button/50 sm:px-3 sm:text-[13px] ${
                          active ? "bg-button text-white" : "text-text/70 hover:text-text"
                        }`}
          >
            {v.label}
          </button>
        );
      })}
    </div>
  );
}
