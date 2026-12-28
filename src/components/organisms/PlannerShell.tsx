// src/components/organisms/PlannerShell.tsx
//
// The planner-facing chrome: every tool in a grouped sidebar, under the same
// WorkspaceHeader the couple shell uses. This is the default for every role
// except Member, and the only shell crew ever see.

import React from "react";
import type { ReactNode } from "react";
import { Navbar } from "./Navbar";
import { Sidebar } from "./Sidebar";

export function PlannerShell({ children }: { children: ReactNode }) {
  const [sidebarOpen, setSidebarOpen] = React.useState(false);

  return (
    <div className="flex h-screen bg-background dark:bg-slate-950 text-text">
      <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <div className="flex flex-col flex-1 min-w-0">
        <Navbar onMenuToggle={() => setSidebarOpen((o) => !o)} />
        {/* Extra room at the bottom on phones, so the last row scrolls clear of the help bubble. */}
        <main className="flex-1 overflow-auto p-4 pb-24 md:p-6">{children}</main>
      </div>
    </div>
  );
}
