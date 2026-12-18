// src/utils/umami.ts
//
// Umami, a self-hosted and cookie-free analytics tool, as the second analytics
// sink behind analytics.ts. Nothing else should import this file: call
// trackEvent / trackPageView / setAnalyticsUser there, and both sinks are fed.
//
// Off unless VITE_UMAMI_HOST and VITE_UMAMI_WEBSITE_ID are both set (or the
// test-mode flags in e2e.ts). Off means no script, no request and no state.
//
// Why no tracker script: Umami's tracker reads the page address, title and
// referrer itself, and it has no way to clear an identity once set. Posting to
// the collector's /api/send endpoint directly means every field that leaves the
// browser is one written below:
//
//   { type: "event" | "identify",
//     payload: { website, hostname, language, screen, url, name?, data?, id?, referrer? } }
//
// - `url` is always a route template (scrubPagePath), never the real address.
//   Guest invite links carry a bearer token and an event id in the address.
// - No `title`: on guest pages the document title names the couple.
// - `referrer` is sent once, on the first page view of a load, and only as the
//   ORIGIN of an external site ("https://www.google.com"); same-site referrers
//   and every path or query string are dropped.
// - `id` (the distinct id) is the signed-in user's GUID, and nothing on a guest
//   page ever carries it. `data` has been through scrubEventParams by the caller.
//
// Umami runs for every visitor regardless of the cookie banner: it sets no
// cookies and stores nothing in the browser. The only state is in memory.

import { e2eFlag } from "./e2e";
import { isGuestPage, scrubPagePath } from "./routeTemplates";

export type UmamiData = Record<string, string | number | boolean>;

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Collector base URL without a trailing slash, or undefined when unset or malformed. */
function readHost(): string | undefined {
  const raw = import.meta.env.VITE_UMAMI_HOST?.trim() || e2eFlag("umamiHost")?.trim();
  if (!raw) return undefined;
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return undefined;
  }
}

function readWebsiteId(): string | undefined {
  const raw = import.meta.env.VITE_UMAMI_WEBSITE_ID?.trim() || e2eFlag("umamiWebsiteId")?.trim();
  // The collector rejects anything that is not a UUID, so do not even try.
  return raw && GUID.test(raw) ? raw.toLowerCase() : undefined;
}

const host = readHost();
const websiteId = readWebsiteId();

/** True when both the collector host and the website id are configured. */
export const umamiEnabled: boolean = Boolean(host && websiteId);

const endpoint = `${host ?? ""}/api/send`;

// ─── Visitor state ──────────────────────────────────────────────────────────

let userId: string | null = null;
let userRole: number | null = null;
const context: { ui_mode?: string; is_demo?: boolean } = {};

/** What the last identify call said, so it is re-sent only when something changed. */
let identifiedAs: string | null = null;

/**
 * Session token the collector hands back (the response's `cache`), returned on
 * later requests so it can skip its session lookup. Belongs to one visitor: it
 * is dropped whenever the signed-in user changes, and never sent from a guest page.
 */
let sessionToken: string | undefined;
/** Bumped on every identity change so a late response cannot restore an old token. */
let generation = 0;

/** Set when the collector answers `disabled: true`; nothing is sent after that. */
let disabled = false;

/** External referrer origin, used by the first page view and then forgotten. */
let pendingReferrer: string | undefined = externalReferrerOrigin();

function externalReferrerOrigin(): string | undefined {
  try {
    if (!document.referrer) return undefined;
    const url = new URL(document.referrer);
    if (!/^https?:$/.test(url.protocol) || url.origin === window.location.origin) return undefined;
    return url.origin;
  } catch {
    return undefined;
  }
}

/**
 * The signed-in user's GUID (null on sign-out) and numeric role. A change of
 * user starts over: the session token is dropped, and the next send identifies
 * the new user, or nobody.
 */
export function umamiSetUser(nextUserId: string | null, role: number | null): void {
  if (!umamiEnabled) return;
  const next = nextUserId || null;
  if (next !== userId) {
    userId = next;
    identifiedAs = null;
    sessionToken = undefined;
    generation += 1;
  }
  userRole = next && typeof role === "number" ? role : null;
  schedule();
}

export function umamiSetContext(next: { ui_mode?: string; is_demo?: boolean }): void {
  if (!umamiEnabled) return;
  context.ui_mode = next.ui_mode;
  context.is_demo = next.is_demo;
  schedule();
}

// ─── Sending ────────────────────────────────────────────────────────────────
//
// Sends are queued and flushed on a microtask. The first page view of a load
// is tracked from a component effect, which React runs before the providers'
// effects that report the user and the UI mode; flushing after the current
// task lets those land first, so the first page view is already identified.

interface Pending {
  name?: string;
  url: string;
  data: UmamiData;
  referrer?: string;
}

const queue: Pending[] = [];
let scheduled = false;

function schedule(): void {
  if (scheduled) return;
  scheduled = true;
  queueMicrotask(flush);
}

/** A custom event (name set) or a page view (no name). `url` must already be a route template. */
export function umamiTrack(name: string | undefined, url: string, data: UmamiData): void {
  if (!umamiEnabled || disabled) return;
  const item: Pending = { url, data };
  if (name) item.name = name;
  if (!name && pendingReferrer) {
    item.referrer = pendingReferrer;
    pendingReferrer = undefined;
  }
  queue.push(item);
  schedule();
}

function flush(): void {
  scheduled = false;
  if (disabled) {
    queue.length = 0;
    return;
  }
  try {
    maybeIdentify();
    for (const item of queue.splice(0)) {
      const anonymous = isGuestPage(item.url);
      const payload: Record<string, unknown> = basePayload(item.url, anonymous);
      if (item.name) payload.name = item.name;
      if (item.referrer) payload.referrer = item.referrer;
      // The first page view of a load is tracked before UiModeProvider has
      // reported; by the flush it has, so fill in what the caller lacked.
      const data: UmamiData = { ...contextData(), ...item.data };
      if (Object.keys(data).length > 0) payload.data = data;
      post("event", payload, anonymous);
    }
  } catch {
    // Analytics must never break the page.
    queue.length = 0;
  }
}

function contextData(): UmamiData {
  const data: UmamiData = {};
  if (context.ui_mode !== undefined) data.ui_mode = context.ui_mode;
  if (context.is_demo !== undefined) data.is_demo = context.is_demo;
  return data;
}

/** Ties the session to the user GUID, with role, ui_mode and is_demo as session data. Never on a guest page. */
function maybeIdentify(): void {
  if (!userId) return;
  const url = scrubPagePath(window.location.pathname);
  if (isGuestPage(url)) return;

  const data: UmamiData = {};
  if (userRole !== null) data.role = userRole;
  Object.assign(data, contextData());

  const key = JSON.stringify([userId, data]);
  if (key === identifiedAs) return;
  identifiedAs = key;
  post("identify", { ...basePayload(url, false), data }, false);
}

function basePayload(url: string, anonymous: boolean): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    website: websiteId,
    hostname: window.location.hostname,
    language: navigator.language,
    screen: `${window.screen.width}x${window.screen.height}`,
    url,
  };
  if (!anonymous && userId) payload.id = userId;
  return payload;
}

function post(type: "event" | "identify", payload: Record<string, unknown>, anonymous: boolean): void {
  const sentInGeneration = generation;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (!anonymous && sessionToken) headers["x-umami-cache"] = sessionToken;

  // keepalive so an event sent while the tab closes (form_abandoned) still arrives.
  fetch(endpoint, {
    method: "POST",
    keepalive: true,
    credentials: "omit",
    headers,
    body: JSON.stringify({ type, payload }),
  })
    .then((res) => res.json())
    .then((body: unknown) => {
      if (!body || typeof body !== "object") return;
      const { cache, disabled: off } = body as { cache?: unknown; disabled?: unknown };
      if (off === true) disabled = true;
      // A guest page's anonymous session is not the signed-in visitor's.
      if (!anonymous && sentInGeneration === generation && typeof cache === "string") {
        sessionToken = cache;
      }
    })
    .catch(() => {
      // Blocked by an ad blocker, offline, or the collector is down: drop it.
    });
}
