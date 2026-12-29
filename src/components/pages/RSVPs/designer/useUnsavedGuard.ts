import { useCallback, useEffect, useRef, type MutableRefObject } from "react";

/**
 * Protects unsaved designer edits from being lost by leaving the page.
 *
 *  - Tab close / reload / typed URL: the browser's own beforeunload prompt.
 *  - Browser Back / Forward: the app uses <BrowserRouter> (no data router), so
 *    react-router's useBlocker is not available. Instead a sentinel history
 *    entry is pushed while there are unsaved edits; Back then lands on the same
 *    page and `onAttempt` decides: `stay()` re-arms, `leave()` really goes back.
 *  - In-app links (Share panel "Go to replies"): the page routes them through
 *    the same dialog and, on leave, calls `disarm()` then navigates with
 *    `replace` when it returned true, so the sentinel never lingers in history.
 *
 * The popstate listener is permanent (not tied to `active`): the Back that
 * removes a sentinel after a save fires while the guard is already inactive,
 * and a flag left unconsumed would swallow the NEXT real Back.
 */
export function useUnsavedGuard(
  active: boolean,
  onAttempt: (choices: { stay: () => void; leave: () => void }) => void,
  /** Set true right before the app closes the tab itself, so the browser does not ask twice. */
  bypassUnloadRef?: MutableRefObject<boolean>
): { beginLeave: () => boolean; abortLeave: () => void } {
  const onAttemptRef = useRef(onAttempt);
  const activeRef = useRef(active);
  useEffect(() => { onAttemptRef.current = onAttempt; activeRef.current = active; });

  useEffect(() => {
    if (!active) return;
    const handler = (e: BeforeUnloadEvent) => {
      if (bypassUnloadRef?.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [active, bypassUnloadRef]);

  const armedRef = useRef(false);
  /** The page is about to navigate away itself: the sentinel is left for `replace` to consume. */
  const leavingRef = useRef(false);
  const hadSentinelRef = useRef(false);
  /** Number of programmatic history.back() calls whose popstate has not arrived yet. */
  const pendingBackRef = useRef(0);

  const arm = useCallback(() => {
    if (armedRef.current) return;
    window.history.pushState({ ...(window.history.state ?? {}), designerGuard: true }, "");
    armedRef.current = true;
  }, []);

  useEffect(() => {
    const onPop = () => {
      if (pendingBackRef.current > 0) {
        pendingBackRef.current -= 1;
        // The sentinel removal finished; edits may have resumed meanwhile.
        if (pendingBackRef.current === 0 && activeRef.current) arm();
        return;
      }
      if (!armedRef.current) return;
      onAttemptRef.current({
        stay: () => {
          window.history.pushState({ ...(window.history.state ?? {}), designerGuard: true }, "");
        },
        leave: () => {
          armedRef.current = false;
          window.history.back();
        },
      });
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [arm]);

  useEffect(() => {
    if (active) {
      // A sentinel removal is still in flight: arm when its popstate arrives.
      if (pendingBackRef.current === 0) arm();
      return;
    }
    // Edits were saved or discarded: drop the sentinel so Back is a single step again.
    if (!armedRef.current || leavingRef.current) return;
    armedRef.current = false;
    if (window.history.state?.designerGuard) {
      pendingBackRef.current += 1;
      window.history.back();
    }
  }, [active, arm]);

  /**
   * Call right before the page navigates in-app (Link, navigate()). Returns true
   * when a sentinel entry is on top of the history: navigate with `replace` then,
   * so the sentinel is overwritten instead of left behind. Idempotent.
   */
  const beginLeave = useCallback(() => {
    if (!leavingRef.current) {
      leavingRef.current = true;
      hadSentinelRef.current = armedRef.current && !!window.history.state?.designerGuard;
      armedRef.current = false;
    }
    return hadSentinelRef.current;
  }, []);
  /** The leave did not happen (a save failed): the guard keeps protecting the edits. */
  const abortLeave = useCallback(() => {
    if (!leavingRef.current) return;
    leavingRef.current = false;
    armedRef.current = hadSentinelRef.current;
    if (activeRef.current) arm();
  }, [arm]);

  return { beginLeave, abortLeave };
}
