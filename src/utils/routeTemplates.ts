// src/utils/routeTemplates.ts
//
// Turns concrete page paths and API URLs into route templates that are safe to
// send to analytics and the error tracker, plus the small W3C trace-context
// helpers that go with an API call.
//
// Kept pure on purpose — no import.meta.env, no window/document at import time,
// no imports from the rest of the app — because a Playwright spec imports this
// file directly in Node to assert that what leaves the browser is scrubbed. The
// one runtime dependency, globalThis.crypto, is only touched when a trace id is
// actually generated.

const GUID_SEGMENT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INT_SEGMENT = /^\d+$/;

/**
 * Replaces identifier segments with ":id" so we report the route template rather
 * than the row it pointed at — `/app/events/8f3a…/edit` becomes
 * `/app/events/:id/edit`. Authenticated paths embed event and guest GUIDs, and
 * those are our users' data, not ours to hand to Google.
 */
export function normalizePath(pathname: string): string {
  return pathname
    .split("/")
    .map((segment) =>
      GUID_SEGMENT.test(segment) || INT_SEGMENT.test(segment) ? ":id" : segment,
    )
    .join("/");
}

/** "https://host:port" (or "//host") at the start of a URL. */
const ORIGIN_PREFIX = /^(?:[a-z][a-z0-9+.-]*:)?\/\/[^/?#]*/i;

/** Drops scheme+host, then everything from the first "?" or "#". */
function bareRelativePath(url: string): string {
  return url.trim().replace(ORIGIN_PREFIX, "").split(/[?#]/, 1)[0] ?? "";
}

/**
 * Page path safe to send anywhere.
 *
 * Guest invite links put a credential in the path itself — `/rsvp/submit/:token`
 * and `/rsvp/share/:token` are bearer links, and `/rsvp/:slug` names the couple —
 * so those are templated whatever the segment looks like (a token is not
 * necessarily a GUID, so normalizePath alone would let it through). Anything
 * after the template is dropped rather than guessed at. `/qr/lookup/:eventId` is
 * templated for the same reason. The query string and hash are always dropped:
 * `/reset-password?email=&token=` and `/rsvp/submit/x?event=…` carry the
 * secret there instead.
 *
 * React Router matches case-insensitively, so `/RSVP/Submit/x` is the same page
 * and is matched the same way here.
 */
export function scrubPagePath(pathname: string): string {
  const path = bareRelativePath(pathname);
  const segments = path.split("/");
  const first = segments[1]?.toLowerCase();
  const second = segments[2]?.toLowerCase();

  if (first === "rsvp" && segments[2]) {
    if ((second === "submit" || second === "share") && segments[3]) {
      return `/rsvp/${second}/:token`;
    }
    return "/rsvp/:slug";
  }
  if (first === "qr" && second === "lookup" && segments[3]) {
    return "/qr/lookup/:id";
  }
  return normalizePath(path);
}

/**
 * Pages a wedding guest reaches from an invite: no account, and the address
 * itself is the credential. Matched on the route template (scrubPagePath
 * output). Analytics never identifies anyone on these pages.
 */
export function isGuestPage(routeTemplate: string): boolean {
  const path = routeTemplate.toLowerCase();
  return path.startsWith("/rsvp/") || path.startsWith("/qr/lookup/");
}

// ─── Analytics event parameters ─────────────────────────────────────────────

/** Parameter names that would describe a person or a row, whatever the value looks like. */
const PERSONAL_PARAM = /(?:^|_)(?:id|ids|guid|email|name|token|phone|jwt|password)$/i;
const PARAM_NAME = /^[a-z][a-z0-9_]{0,39}$/i;
const GUID_ANYWHERE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const EMAIL_ANYWHERE = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const JWT_ANYWHERE = /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/;
const ABSOLUTE_URL = /^https?:\/\//i;
const MAX_PARAM_LENGTH = 100;

function scrubParamString(value: string): string | undefined {
  if (EMAIL_ANYWHERE.test(value) || JWT_ANYWHERE.test(value)) return undefined;
  let text = value;
  if (ABSOLUTE_URL.test(text)) {
    try {
      const url = new URL(text);
      text = `${url.origin}${scrubPagePath(url.pathname)}`;
    } catch {
      return undefined;
    }
  } else if (text.startsWith("/")) {
    text = scrubPagePath(text);
  }
  return text.replace(GUID_ANYWHERE, ":id").slice(0, MAX_PARAM_LENGTH);
}

/**
 * Event parameters made safe for an analytics sink: flat string, number and
 * boolean values only, under plain snake_case names.
 *
 * - Names that describe a person or a row (`*_id`, `*_name`, `email`, `token`,
 *   …) are dropped whatever their value.
 * - A string holding an email address or a JWT is dropped.
 * - Paths and URLs become route templates (query string and hash dropped), and
 *   any GUID left in a string becomes ":id".
 * - Objects, arrays, null, undefined and non-finite numbers are dropped, and
 *   strings are cut to 100 characters.
 *
 * The app's own events only ever carry enums, counts and route templates; this
 * is what stops a future call site from sending more.
 */
export function scrubEventParams(params: Record<string, unknown>): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(params)) {
    if (!PARAM_NAME.test(key) || PERSONAL_PARAM.test(key)) continue;
    if (typeof value === "boolean") out[key] = value;
    else if (typeof value === "number") {
      if (Number.isFinite(value)) out[key] = value;
    } else if (typeof value === "string") {
      const scrubbed = scrubParamString(value);
      if (scrubbed !== undefined) out[key] = scrubbed;
    }
  }
  return out;
}

/** Path segments that are always followed by an opaque value (token or slug). */
const OPAQUE_PARAMETER_MARKERS = new Set(["share", "revoke", "slug"]);
const ROUTE_WORD = /^[A-Za-z][A-Za-z-]*$/;
const API_VERSION_PREFIX = /^\/api\/v\d+(?=\/|$)/i;

/**
 * API route template from an axios `config.url` or a full URL.
 *
 * Inverted compared with normalizePath: instead of recognising identifiers, a
 * segment is kept only if it looks like a route word (letters and hyphens), and
 * everything else becomes ":id". API paths carry GUIDs, tokens, slugs and file
 * names in many shapes, and a recogniser that misses one leaks it; a word that
 * gets templated by mistake just makes a report slightly less specific.
 * Segments right after "share", "revoke" or "slug" are templated even when they
 * are all letters, because there the value is the secret.
 */
export function apiRouteTemplate(url: string | undefined): string {
  if (!url || !url.trim()) return "(unknown)";

  let path = bareRelativePath(url);
  if (!path.startsWith("/")) path = `/${path}`;
  path = path.replace(API_VERSION_PREFIX, "");

  const segments = path.split("/").filter((segment) => segment !== "");
  const templated = segments.map((segment, index) => {
    const previous = segments[index - 1]?.toLowerCase();
    if (previous && OPAQUE_PARAMETER_MARKERS.has(previous)) return ":id";
    return ROUTE_WORD.test(segment) ? segment : ":id";
  });
  return `/${templated.join("/")}`;
}

function randomHex(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** W3C treats an all-zero trace id or span id as invalid. */
function randomNonZeroHex(byteCount: number): string {
  let value = randomHex(byteCount);
  while (/^0+$/.test(value)) value = randomHex(byteCount);
  return value;
}

/**
 * A fresh W3C `traceparent` value (version 00, sampled flag set) and the trace
 * id inside it. Each API call is its own trace: the point is a reference the
 * backend logs and the user can quote, not distributed tracing.
 */
export function newTraceParent(): { header: string; traceId: string } {
  const traceId = randomNonZeroHex(16);
  const spanId = randomNonZeroHex(8);
  return { header: `00-${traceId}-${spanId}-01`, traceId };
}

const TRACEPARENT = /^[0-9a-f]{2}-([0-9a-f]{32})-[0-9a-f]{16}-[0-9a-f]{2}$/i;

/** Extracts the 32-hex trace id from a traceparent header value; undefined if absent/malformed. */
export function traceIdFromHeader(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const traceId = TRACEPARENT.exec(value.trim())?.[1]?.toLowerCase();
  if (!traceId || /^0+$/.test(traceId)) return undefined;
  return traceId;
}

/** First 8 characters — the reference shown to users and typed into support tools. */
export function shortRef(traceId: string): string {
  return traceId.slice(0, 8);
}
