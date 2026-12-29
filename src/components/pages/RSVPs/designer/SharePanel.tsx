import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Link } from "react-router";

interface Props {
  /** The public guest URL, or null when the event has no slug. */
  url: string | null;
  /** Version the server confirmed as live, if known. */
  liveVersion: number | null;
  /** live: a version is published. never: the server confirmed nothing is published
   *  (the link shows no invitation yet). unknown: an older API that does not say. */
  publishState?: "live" | "never" | "unknown";
  /** Publishes the current design (used when nothing is published yet). */
  onPublish?: () => void;
  isPublishing?: boolean;
  /** Just published in this session (changes the heading only). */
  justPublished: boolean;
  /** Where the host can fix a missing link name. */
  eventSettingsPath: string | null;
  /** Re-reads the event (slug may have been added in settings). Never publishes. */
  onRetryLink: () => void;
  isRetryingLink: boolean;
  onClose: () => void;
  /**
   * In-app navigation (Go to replies). When given, the link does not navigate by
   * itself: the page decides, so unsaved edits are never dropped silently.
   */
  onNavigate?: (to: string) => void;
}

/**
 * Publish & Share panel. Only ever offers the event's public slug URL: the
 * /rsvp/submit/:token and share-token routes are not usable by anonymous guests,
 * so they are never shown here. Nothing is sent from this panel; the host copies
 * or opens the link themselves.
 */
export function SharePanel({ url, liveVersion, publishState = "unknown", onPublish, isPublishing = false, justPublished, eventSettingsPath, onRetryLink, isRetryingLink, onClose, onNavigate }: Props) {
  const neverPublished = publishState === "never";
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const resetRef = useRef<number | null>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (resetRef.current) window.clearTimeout(resetRef.current);
    };
  }, [onClose]);

  // On a clipboard failure the URL is already on screen; select it so Ctrl+C works.
  useEffect(() => {
    if (copyFailed) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [copyFailed]);

  const guarded = (to: string) => (e: MouseEvent) => {
    if (!onNavigate || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onNavigate(to);
  };

  const copy = async () => {
    if (!url) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("no clipboard");
      await navigator.clipboard.writeText(url);
      setCopyFailed(false);
      setCopied(true);
      if (resetRef.current) window.clearTimeout(resetRef.current);
      resetRef.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      setCopyFailed(true);
    }
  };

  return (
    <div className="absolute inset-0 z-[90] flex items-center justify-center bg-black/40 px-4"
      onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="share-panel-title" data-testid="share-panel"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="share-panel-title" className="text-base font-semibold text-gray-900">
              {justPublished && liveVersion != null ? `Published v${liveVersion}` : neverPublished ? "Not published yet" : "Share your invitation"}
            </h2>
            <p className="mt-0.5 text-xs text-gray-500">
              {liveVersion != null
                ? `Guests see version ${liveVersion} at this link.`
                : neverPublished
                  ? "Guests can't open your invitation until you publish it. Your drafts stay private."
                  : "Guests see the design you last published. If you have never published, publish first: until then the link shows no invitation."}
            </p>
          </div>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Close share panel"
            className="rounded-md px-2 py-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600">✕</button>
        </div>

        {url && neverPublished ? (
          <div data-testid="share-not-published" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-4">
            <p className="text-sm font-semibold text-rose-900">Publish before you share</p>
            <p className="mt-1 text-xs text-rose-800">
              The guest link is ready, but it will not show your invitation until you publish. We keep the link hidden so it is not sent too early.
            </p>
            {onPublish && (
              <button type="button" onClick={onPublish} disabled={isPublishing}
                className="mt-3 min-h-[40px] rounded-md bg-primary px-4 py-2 text-xs font-semibold text-white hover:bg-primary/90 disabled:opacity-50">
                {isPublishing ? "Publishing..." : "Publish now"}
              </button>
            )}
          </div>
        ) : url ? (
          <>
            <p className="mt-4 text-[11px] font-semibold uppercase tracking-wide text-gray-400">Guest link</p>
            <div className="mt-1 flex gap-1.5">
              <input ref={inputRef} readOnly value={url} aria-label="Guest link" data-testid="share-url"
                onFocus={(e) => e.currentTarget.select()}
                className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 font-mono text-[11px] text-gray-600 focus:outline-none" />
              <button type="button" onClick={() => void copy()}
                className={`shrink-0 rounded-lg px-3 py-2 text-[11px] font-semibold transition ${copied ? "border border-emerald-200 bg-emerald-50 text-emerald-600" : "bg-primary text-white hover:bg-primary/90"}`}>
                {copied ? "Copied" : "Copy link"}
              </button>
            </div>
            {copyFailed && (
              <p role="status" data-testid="copy-failed" className="mt-1.5 text-xs text-amber-700">
                Could not copy automatically. The link is selected above: press Ctrl+C (or long-press on a phone) to copy it.
              </p>
            )}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <a href={url} target="_blank" rel="noopener noreferrer"
                className="rounded-md border border-gray-300 px-3 py-2 text-xs font-semibold text-gray-800 hover:bg-gray-50">
                Open live invitation
              </a>
              <Link to="/app/guests" onClick={guarded("/app/guests")}
                className="rounded-md border border-gray-300 px-3 py-2 text-xs font-semibold text-gray-800 hover:bg-gray-50">
                Go to replies
              </Link>
            </div>
            <p className="mt-3 text-[11px] text-gray-400">
              This opens the real guest page. A reply sent from it is a real reply. Nothing is sent to guests for you.
            </p>
          </>
        ) : (
          <div data-testid="share-no-link" className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4">
            <p className="text-sm font-semibold text-amber-900">The guest link is not available yet</p>
            <p className="mt-1 text-xs text-amber-800">
              This event has no public link name, so there is nothing to share. Your design is saved and published as normal.
              Add a link name in event settings, then retry.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {eventSettingsPath && (
                <Link to={eventSettingsPath} target="_blank" rel="noopener noreferrer"
                  className="rounded-md border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100">
                  Open event settings
                </Link>
              )}
              <button type="button" onClick={onRetryLink} disabled={isRetryingLink}
                className="rounded-md bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50">
                {isRetryingLink ? "Retrying..." : "Retry"}
              </button>
              <Link to="/app/guests" onClick={guarded("/app/guests")}
                className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-800 hover:bg-gray-50">
                Go to replies
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
