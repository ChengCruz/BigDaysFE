// src/utils/e2e.ts
//
// Lets a Playwright spec switch on behaviour that is otherwise configured at
// build time (an error-tracker DSN, the traceparent header) without a separate
// build: the spec writes localStorage["e2e.<key>"] in an init script and the app
// reads it here.
//
// Only honoured when Vite runs with `--mode test`, which is how
// playwright.config.ts starts the dev server. In every other build MODE is a
// different constant, so Vite folds the check to `false` and the localStorage
// read is dead code — a visitor cannot turn these on from the console.

/** Test-only override: localStorage["e2e.<key>"] in test mode, null everywhere else. Never throws. */
export function e2eFlag(key: string): string | null {
  try {
    // Inside the try because outside Vite (a module imported by a Node-side
    // Playwright spec) import.meta.env is undefined and this line would throw.
    if (import.meta.env.MODE !== "test") return null;
    if (typeof localStorage === "undefined") return null;
    return localStorage.getItem(`e2e.${key}`);
  } catch {
    // Storage disabled or blocked: behave as if the flag were not set.
    return null;
  }
}
