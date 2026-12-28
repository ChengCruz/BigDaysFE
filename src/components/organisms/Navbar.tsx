// src/components/organisms/Navbar.tsx
import MenuIcon from "@heroicons/react/outline/MenuIcon";
import { WorkspaceHeader } from "./WorkspaceHeader";

/** Planner top bar: the shared workspace header plus the mobile menu button. */
export function Navbar({ onMenuToggle }: { onMenuToggle?: () => void }) {
  return (
    <WorkspaceHeader
      leading={
        onMenuToggle && (
          <button
            type="button"
            className="-ml-1 flex-shrink-0 rounded-lg p-2 text-text/70 transition hover:bg-primary/5 md:hidden"
            onClick={onMenuToggle}
            aria-label="Toggle sidebar"
          >
            <MenuIcon className="h-5 w-5" />
          </button>
        )
      }
    />
  );
}
