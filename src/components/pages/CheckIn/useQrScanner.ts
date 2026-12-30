import { useEffect, useRef, useState } from "react";

/** How long a code must be out of view before the same code counts as a new scan. */
export const SAME_CODE_HOLD_MS = 3000;

// The library finds its video box by element id, so a camera that is still shutting down could clear
// the next one's preview. Each start waits for the previous camera to be released.
let cameraReleased: Promise<unknown> = Promise.resolve();

/**
 * Runs the rear camera on #qr-reader while `active`. `onCode` is called once per presentation of a
 * code; it returns false when the page is busy, and the code is then offered again on a later frame.
 */
export function useQrScanner(active: boolean, onCode: (code: string) => boolean) {
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<"blocked" | "failed" | null>(null);
  // When each code was last in view. Per code, so two QR codes side by side do not take turns forever.
  const lastSeen = useRef(new Map<string, number>());
  const onCodeRef = useRef(onCode);
  useEffect(() => { onCodeRef.current = onCode; });

  // A failed camera stays down until clearError, which starts it again.
  const live = active && !error;

  useEffect(() => {
    if (!live) return;
    let cancelled = false;
    let stop: (() => Promise<unknown>) | null = null;

    const read = (code: string) => {
      if (cancelled) return;
      const now = Date.now();
      const stillInView = now - (lastSeen.current.get(code) ?? -Infinity) < SAME_CODE_HOLD_MS;
      if (stillInView || onCodeRef.current(code)) lastSeen.current.set(code, now);
    };

    const started = cameraReleased.then(async () => {
      const { Html5Qrcode } = await import("html5-qrcode");
      // The session may have ended while loading: the camera must then not be started at all.
      if (cancelled) return;
      const instance = new Html5Qrcode("qr-reader");
      await instance.start({ facingMode: "environment" }, { fps: 10 }, read, () => {});
      stop = () => instance.stop();
      if (!cancelled) setRunning(true);
    }).catch((err: unknown) => {
      if (cancelled) return;
      const text = `${(err as { name?: string })?.name ?? ""} ${(err as { message?: string })?.message ?? String(err)}`;
      setError(/permission|notallowed/i.test(text) ? "blocked" : "failed");
    });

    return () => {
      cancelled = true;
      setRunning(false);
      cameraReleased = started.then(() => stop?.()).catch(() => {});
    };
  }, [live]);

  return {
    running,
    error,
    clearError: () => setError(null),
    /** Lets the code in view be read again (the crew asked to retry). */
    forget: () => { lastSeen.current.clear(); },
  };
}
