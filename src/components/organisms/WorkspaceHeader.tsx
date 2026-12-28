// src/components/organisms/WorkspaceHeader.tsx
//
// The top bar both shells share: view switch, then the active event, then
// appearance. Keeping one component is what makes switching views feel like the
// same workspace: nothing in this row moves except what a shell adds at its ends.

import type { ReactNode } from "react";
import { Palette } from "@phosphor-icons/react";
import { EventSwitcher } from "../molecules/EventSwitcher";
import { ViewSwitch } from "../molecules/ViewSwitch";
import { useTheme } from "../../context/ThemeContext";
import { isDemoActive } from "../../demo";

interface WorkspaceHeaderProps {
  /** Before the view switch (planner: the mobile menu button). */
  leading?: ReactNode;
  /** After the palette toggle (couple: the account menu). */
  trailing?: ReactNode;
}

export function WorkspaceHeader({ leading, trailing }: WorkspaceHeaderProps) {
  const { palette, toggle } = useTheme();
  const current = palette === "rose" ? "Rose" : "Slate";
  const next = palette === "rose" ? "Slate" : "Rose";

  return (
    <header
      className="sticky top-0 z-40 flex items-center gap-2 border-b border-primary/10 bg-white/90
                 px-3 py-2.5 backdrop-blur-md sm:gap-3 md:px-6"
    >
      {leading}
      <ViewSwitch />
      <div className="min-w-0" data-tour="event-switcher">
        <EventSwitcher />
      </div>

      <div className="flex-1" />

      {/* Hidden in the demo (visitors see the look we chose) and below md, where
          the couple account menu and the planner drawer carry it instead. */}
      {!isDemoActive() && (
        <button
          type="button"
          onClick={toggle}
          aria-label={`Switch to ${next} colours`}
          title={`Switch to ${next}`}
          className="hidden flex-shrink-0 items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] font-semibold
                     text-button transition hover:bg-primary/5 md:inline-flex"
        >
          <Palette className="h-5 w-5" weight={palette === "slate" ? "fill" : "regular"} />
          <span className="hidden lg:inline">{current}</span>
        </button>
      )}
      {trailing}
    </header>
  );
}
