// src/utils/rageClicks.ts
//
// `rage_click`: three or more clicks on the same element within one second,
// the usual sign of something that looks clickable and does nothing, or reacts
// too slowly. One event per burst, with the page's module and the element's tag
// name. Never the element's text, label or id: those can be a guest's name or
// carry a row's GUID.
//
// One passive, capturing listener on the document, installed once and only when
// an analytics sink is configured. It never stops or alters the click.

import { analyticsEnabled, trackEvent } from "./analytics";
import { moduleForRoute } from "./modules";
import { scrubPagePath } from "./routeTemplates";

const BURST_MS = 1000;
const BURST_CLICKS = 3;

/** Clicks on anything inside one of these count as clicks on that element. */
const INTERACTIVE = 'button, a[href], [role="button"], [role="tab"], [role="menuitem"], [role="option"], summary, label';

/** Where rapid clicking is normal: typing, selecting text, number spinners. */
const FORM_CONTROL = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

/** Pagination controls, and an explicit opt-out for anything else that is clicked repeatedly on purpose. */
const EXEMPT_CONTAINER =
  '[data-rage-click-ignore], nav[aria-label*="pagination" i], [role="navigation"][aria-label*="pagination" i], .pagination';

/** Visible text of a stepper, arrow or pager button. */
const STEPPER_TEXT = /^(?:[+\-−–‹›<>«»↑↓←→]|\d{1,3})$/;
const STEPPER_LABEL = /\b(?:increase|decrease|increment|decrement|plus|minus|add one|remove one|next|previous|prev|page|zoom)\b/i;

let installed = false;
let current: Element | null = null;
let clicks: number[] = [];
let reported = false;

/**
 * True for elements where several quick clicks are ordinary use. Reads the
 * element's text and labels locally to decide; none of it is ever sent.
 */
function isExempt(element: Element): boolean {
  if (element.closest(FORM_CONTROL) || element.closest(EXEMPT_CONTAINER)) return true;
  const label = `${element.getAttribute("aria-label") ?? ""} ${element.getAttribute("title") ?? ""}`;
  if (STEPPER_LABEL.test(label)) return true;
  const text = element.textContent?.trim() ?? "";
  return text.length <= 3 && STEPPER_TEXT.test(text);
}

function onClick(event: MouseEvent): void {
  try {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const interactive = target.closest(INTERACTIVE);
    const element = interactive ?? target;
    if (isExempt(element)) return;

    const now = performance.now();
    if (element !== current) {
      current = element;
      clicks = [];
    }
    clicks = clicks.filter((at) => now - at < BURST_MS);
    clicks.push(now);
    // A click after a quiet second starts a new burst, which may be reported again.
    if (clicks.length === 1) reported = false;
    if (clicks.length < BURST_CLICKS || reported) return;

    // Triple-clicking text selects a paragraph; on a non-interactive element
    // with a selection that is what this was.
    const selection = window.getSelection?.();
    if (!interactive && selection && !selection.isCollapsed) return;

    reported = true;
    const params: Record<string, string> = { element: element.tagName.toLowerCase() };
    const module = moduleForRoute(scrubPagePath(window.location.pathname));
    if (module) params.module = module;
    trackEvent("rage_click", params);
  } catch {
    // Analytics must never interfere with a click.
  }
}

/** Installs the listener once. No-op when no analytics sink is configured. */
export function installRageClickTracking(): void {
  if (installed || !analyticsEnabled || typeof document === "undefined") return;
  installed = true;
  document.addEventListener("click", onClick, { capture: true, passive: true });
}
