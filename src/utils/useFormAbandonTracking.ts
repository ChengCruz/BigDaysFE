// src/utils/useFormAbandonTracking.ts
//
// `form_abandoned` (module, form): a form that was opened, changed, and closed
// without saving. "Closed" is the `open` flag going false, the component
// unmounting (navigating away), or the tab being closed or hidden for good
// (pagehide) while the form still has unsaved changes.
//
// Only observes. It never blocks a close or changes how a form behaves; each
// form keeps its own dirty logic and passes the result in.

import { useCallback, useEffect, useRef } from "react";
import { trackEvent } from "./analytics";
import type { PageModule } from "./modules";

export interface FormAbandonOptions {
  /** Whether the form is showing. Defaults to true, for a page that is the form. */
  open?: boolean;
  /** Unsaved changes right now. */
  isDirty: boolean;
  /** Optional declarative alternative to markSaved(). */
  saved?: boolean;
}

interface TrackerState {
  open: boolean;
  dirty: boolean;
  saved: boolean;
  reported: boolean;
}

/**
 * Call `markSaved()` when a save succeeds, before closing. A change made after
 * a save (dirty going from false to true again) makes the form unsaved again.
 *
 * `isDirty` is only read while the form is open: a form that clears its fields
 * in the same update that closes it is still judged by what it held before.
 */
export function useFormAbandonTracking(
  module: PageModule,
  form: string,
  { open = true, isDirty, saved = false }: FormAbandonOptions,
): { markSaved: () => void } {
  const state = useRef<TrackerState>({ open: false, dirty: false, saved: false, reported: false });
  const labels = useRef({ module, form });

  useEffect(() => {
    labels.current = { module, form };
  }, [module, form]);

  const report = useCallback(() => {
    const s = state.current;
    if (s.dirty && !s.saved && !s.reported) {
      s.reported = true;
      trackEvent("form_abandoned", { module: labels.current.module, form: labels.current.form });
    }
  }, []);

  useEffect(() => {
    const s = state.current;
    if (open) {
      if (!s.open) {
        // A fresh open starts a fresh attempt.
        s.open = true;
        s.saved = false;
        s.reported = false;
        s.dirty = false;
      }
      if (isDirty && !s.dirty) s.saved = false;
      s.dirty = isDirty;
    } else if (s.open) {
      report();
      s.open = false;
    }
  }, [open, isDirty, report]);

  useEffect(() => {
    if (saved) state.current.saved = true;
  }, [saved]);

  // Unmount while open (navigating away), and the tab being closed.
  useEffect(() => {
    // The same object for the hook's lifetime; only its fields change.
    const s = state.current;
    const onPageHide = () => {
      if (s.open) report();
    };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      if (s.open) report();
      // StrictMode runs effects twice on mount; the re-run must find a clean slate.
      s.open = false;
    };
  }, [report]);

  const markSaved = useCallback(() => {
    state.current.saved = true;
  }, []);

  return { markSaved };
}
