// src/utils/errorReporting.ts
//
// Error reporting through the open-source Sentry browser SDK, pointed at a
// self-hosted GlitchTip (which speaks the same protocol).
//
// Everything here is a no-op when no DSN is configured — local, test and every
// current deployed build — and in that case the SDK chunk is never even
// downloaded: it is pulled in with a dynamic import only once a DSN exists. That
// is deliberate, as with analytics.ts: nothing should have to guard its own
// reportError call.
//
// Privacy is the other half of this file. The SDK collects URLs, headers and
// console output on its own; the options and the beforeSend/beforeBreadcrumb
// hooks below exist to make sure the only identifier that leaves the browser is
// the user GUID, and the only URLs are route templates. Guest invite links carry
// a bearer token in the path, so a raw page URL is a credential, not a detail.

import type {
  Breadcrumb,
  BrowserOptions,
  ErrorEvent as SentryErrorEvent,
  StackFrame,
} from "@sentry/browser";

import { APP_VERSION } from "./appVersion";
import { e2eFlag } from "./e2e";
import { apiRouteTemplate, scrubPagePath } from "./routeTemplates";

export interface ReportOptions {
  /** Short machine label for where it was caught, e.g. "error_boundary", "api", "checkin_camera". */
  source?: string;
  level?: "error" | "warning";
  tags?: Record<string, string | number | boolean>;
  extra?: Record<string, unknown>;
  fingerprint?: string[];
}

const dsn = import.meta.env.VITE_ERROR_DSN?.trim() || e2eFlag("errorDsn")?.trim() || undefined;

/** True when a DSN is configured (VITE_ERROR_DSN, or e2eFlag("errorDsn") in test mode). */
export const errorReportingEnabled: boolean = Boolean(dsn);

// ─── SDK loading ────────────────────────────────────────────────────────────

/**
 * The import lives in one place. It goes through ./sentrySdk, a static
 * re-export of the three functions we use, rather than straight to
 * "@sentry/browser": Rollup does not tree-shake a dynamically imported package
 * namespace, and doing so shipped replay and feedback (most of the package) in
 * the lazy chunk. See that file.
 */
const loadSdk = () => import("./sentrySdk");

/** The only SDK function needed after init; held so the module namespace does not escape. */
type CaptureException = Awaited<ReturnType<typeof loadSdk>>["captureException"];

let status: "idle" | "loading" | "ready" | "failed" = "idle";
let captureException: CaptureException | undefined;

interface PendingReport {
  error: Error;
  options: ReportOptions;
}

/**
 * Reports made while the SDK chunk is still downloading. Capped so a render
 * loop that throws on every frame cannot grow it without bound; the first
 * errors are the interesting ones anyway.
 */
const MAX_PENDING = 50;
const pending: PendingReport[] = [];

/** Every error object already handled, so the same one is never reported twice. */
const handled = new WeakSet<object>();

// ─── Ambient context ────────────────────────────────────────────────────────
//
// Held here and applied in beforeSend rather than pushed onto the SDK scope, so
// it is correct for reports queued before the SDK loaded and needs no SDK at
// all while reporting is off.

let userGuid: string | null = null;
let userRole: number | null = null;
const context: { ui_mode?: string; is_demo?: boolean } = {};

/**
 * User GUID only — never an email or a name. Pass null on logout so the next
 * person on a shared laptop is not attributed to the previous one. `role` is the
 * numeric backend role when known.
 */
export function setErrorUser(nextUserGuid: string | null, role?: number | null): void {
  userGuid = nextUserGuid || null;
  userRole = nextUserGuid && typeof role === "number" ? role : null;
}

/**
 * Which shell the user is in, and whether this is the sample wedding. Called by
 * UiModeProvider, for the same reasons as setAnalyticsContext in analytics.ts:
 * couple and planner mode render different components on the same routes, and a
 * demo visitor's crash is not a real couple's.
 */
export function setErrorContext(next: { ui_mode: string; is_demo: boolean }): void {
  context.ui_mode = next.ui_mode;
  context.is_demo = next.is_demo;
}

// ─── Early-crash capture ────────────────────────────────────────────────────
//
// Between initErrorReporting() and the SDK chunk arriving, the SDK's own global
// handlers are not installed yet. A crash during first render — the most
// important kind — would otherwise go unseen, so these stand in until then.

function onEarlyError(event: ErrorEvent): void {
  // A null `error` is the browser's opaque "Script error." from a cross-origin
  // script, which says nothing useful; the SDK drops those too.
  if (event.error == null) return;
  enqueue(event.error, { source: "window_error" });
}

function onEarlyRejection(event: PromiseRejectionEvent): void {
  enqueue(event.reason, { source: "unhandled_rejection" });
}

function removeEarlyListeners(): void {
  window.removeEventListener("error", onEarlyError);
  window.removeEventListener("unhandledrejection", onEarlyRejection);
}

/** Call once before React renders. No-op without a DSN (and then the SDK chunk is never fetched). */
export function initErrorReporting(): void {
  if (!dsn || status !== "idle") return;
  status = "loading";

  window.addEventListener("error", onEarlyError);
  window.addEventListener("unhandledrejection", onEarlyRejection);

  loadSdk()
    .then(({ init, captureException: capture, breadcrumbsIntegration }) => {
      init(buildOptions(dsn, breadcrumbsIntegration));
      // init installs the SDK's GlobalHandlers synchronously, so from here on
      // the stand-ins would only double-report.
      removeEarlyListeners();
      captureException = capture;
      status = "ready";
      for (const report of pending.splice(0)) send(report);
    })
    .catch((loadError: unknown) => {
      // Usually an ad blocker refusing the chunk, or a deploy that replaced the
      // hashed file mid-session. The app must carry on exactly as if reporting
      // were off.
      removeEarlyListeners();
      pending.length = 0;
      status = "failed";
      if (import.meta.env.DEV) console.warn("Error reporting could not start:", loadError);
    });
}

// ─── Reporting ──────────────────────────────────────────────────────────────

/**
 * Marks an error object as already handled so a later reportError(sameObject)
 * is skipped. The API layer calls this after recording a failure centrally, so
 * the catch block of the screen that made the call can report unconditionally.
 */
export function markReported(error: unknown): void {
  if (isObject(error)) handled.add(error);
}

/**
 * Safe to call anywhere, any time. No-op without a DSN, except that in dev it
 * also logs to console.error, so replacing a console.error with reportError
 * changes nothing for whoever is debugging locally. The same error object is
 * never reported twice.
 */
export function reportError(error: unknown, options: ReportOptions = {}): void {
  if (import.meta.env.DEV) {
    const label = options.source ? `[${options.source}]` : "[reportError]";
    if (options.extra) console.error(label, error, options.extra);
    else console.error(label, error);
  }
  enqueue(error, options);
}

function enqueue(error: unknown, options: ReportOptions): void {
  if (!dsn || status === "failed") return;
  if (isObject(error)) {
    if (handled.has(error)) return;
    handled.add(error);
  }

  const report: PendingReport = { error: toError(error), options };
  if (status === "ready") send(report);
  else if (pending.length < MAX_PENDING) pending.push(report);
}

function send({ error, options }: PendingReport): void {
  if (!captureException) return;
  const tags: Record<string, string | number | boolean> = { ...options.tags };
  if (options.source) tags.source = options.source;
  captureException(error, {
    level: options.level ?? "error",
    tags,
    extra: options.extra ?? {},
    // An empty fingerprint would group everything into one issue; omitting the
    // key falls back to the server's default grouping.
    ...(options.fingerprint?.length ? { fingerprint: options.fingerprint } : {}),
  });
}

function isObject(value: unknown): value is object {
  return (typeof value === "object" && value !== null) || typeof value === "function";
}

/**
 * The tracker groups and displays by Error, so wrap anything else. Deliberately
 * not JSON.stringify for objects: a rejected value is often an API response or a
 * form model, and those hold guest data.
 */
function toError(value: unknown): Error {
  if (value instanceof Error) return value;
  if (typeof value === "string") return new Error(value);
  if (isObject(value) && "message" in value && typeof value.message === "string") {
    return new Error(value.message);
  }
  const kind = value === null ? "null" : typeof value;
  return new Error(`Non-Error value reported (${kind})`);
}

// ─── SDK options ────────────────────────────────────────────────────────────

/**
 * Default integrations we do not want:
 * - Console: records every console.* call as a breadcrumb, and console output
 *   in this app contains user data (guest records, API envelopes).
 * - BrowserSession: release-health session envelopes, which GlitchTip does not use.
 * - Breadcrumbs: replaced below by an explicitly configured instance.
 */
const DROPPED_INTEGRATIONS = new Set(["Console", "BrowserSession", "Breadcrumbs"]);

function buildOptions(
  dsnValue: string,
  breadcrumbsIntegration: Awaited<ReturnType<typeof loadSdk>>["breadcrumbsIntegration"],
): BrowserOptions {
  return {
    dsn: dsnValue,
    release: APP_VERSION,
    environment: import.meta.env.VITE_APP_ENV ?? import.meta.env.VITE_ENV ?? import.meta.env.MODE,
    // SDK v11 replaced `sendDefaultPii` with per-category switches; every one
    // of these is off. userInfo:false also stops the server inferring the IP.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      stackFrameVariables: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
    },
    // No tracing: tracesSampleRate stays unset and no tracing integration is
    // added, so no spans and no sentry-trace/baggage headers on our API calls
    // (the backend's CORS policy would reject them).
    maxBreadcrumbs: 30,
    // Client reports describe dropped events; not worth an extra request.
    sendClientReports: false,
    // The default rewrites the real error's message ("Failed to fetch
    // (api.host)"), which code matching on it would see. Reporting must not
    // change behaviour.
    enhanceFetchErrorMessages: false,
    integrations: (defaults) => [
      ...defaults.filter((integration) => !DROPPED_INTEGRATIONS.has(integration.name)),
      // No `console` switch exists here in v11 — console breadcrumbs belong to
      // the Console integration dropped above. DOM breadcrumbs record a CSS-like
      // selector, never text content, but they do include aria-label/title/alt
      // values; scrubBreadcrumb strips those.
      breadcrumbsIntegration({ dom: true, fetch: true, xhr: true, history: true, sentry: true }),
    ],
    beforeBreadcrumb: scrubBreadcrumb,
    beforeSend: scrubEvent,
  };
}

// ─── Scrubbing ──────────────────────────────────────────────────────────────

const SCRIPT_ASSET = /\.(?:[cm]?js|jsx|tsx?|css|map)$/i;

/**
 * Any absolute URL, made safe: our own JS/CSS assets keep their path (stack
 * frames need it to resolve source maps), other same-origin URLs are pages and
 * go through scrubPagePath, and cross-origin ones (the API, third parties) go
 * through apiRouteTemplate. The query string and hash never survive.
 *
 * Anything that is not an http(s) URL ("<anonymous>", "native", extension
 * schemes) is returned as is: those are frame labels, not addresses.
 */
function scrubUrl(raw: string): string {
  if (!/^https?:\/\//i.test(raw)) return raw;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return apiRouteTemplate(raw);
  }
  if (SCRIPT_ASSET.test(url.pathname)) return `${url.origin}${url.pathname}`;
  // A same-origin API base ("/api/v1", as in local dev or behind a proxy) is an
  // API call, not a page: scrubPagePath would keep a token that is not a GUID.
  if (url.origin === window.location.origin && !/^\/api\//i.test(url.pathname)) {
    return `${url.origin}${scrubPagePath(url.pathname)}`;
  }
  return `${url.origin}${apiRouteTemplate(url.pathname)}`;
}

const URL_IN_TEXT = /\bhttps?:\/\/[^\s"'<>()]+/gi;

/** Error messages sometimes quote a URL ("Failed to fetch dynamically imported module: …"). */
function scrubText(text: string | undefined): string | undefined {
  return text?.replace(URL_IN_TEXT, (match) => scrubUrl(match));
}

function scrubFrame(frame: StackFrame): StackFrame {
  // An error with no stack gets a synthetic frame whose filename is the page
  // URL, query string and all — that is the case this exists for.
  return {
    ...frame,
    ...(frame.filename ? { filename: scrubUrl(frame.filename) } : {}),
    ...(frame.abs_path ? { abs_path: scrubUrl(frame.abs_path) } : {}),
  };
}

function currentPageUrl(): string {
  return `${window.location.origin}${scrubPagePath(window.location.pathname)}`;
}

function scrubEvent(event: SentryErrorEvent): SentryErrorEvent {
  // Replaces whatever HttpContext attached (full href, Referer). User-Agent is
  // the one header worth having.
  event.request = {
    url: currentPageUrl(),
    headers: { "User-Agent": navigator.userAgent },
  };

  // The GUID and nothing else, whatever any integration put there.
  if (userGuid) event.user = { id: userGuid };
  else delete event.user;

  const tags = { ...event.tags };
  delete tags.url;
  if (context.ui_mode !== undefined) tags.ui_mode = context.ui_mode;
  if (context.is_demo !== undefined) tags.is_demo = context.is_demo;
  if (userRole !== null) tags.role = userRole;
  event.tags = tags;

  // Nothing sets a transaction name without tracing, but if anything ever
  // does, the default is the raw path.
  if (event.transaction) event.transaction = scrubPagePath(event.transaction);

  // When a plain object is thrown or rejected (GlobalHandlers sees those
  // directly, without our toError), the SDK serialises the whole object into
  // extra.__serialized__. Those objects are typically API payloads or form
  // state, i.e. guest data. The key list in the exception value is enough.
  if (event.extra && "__serialized__" in event.extra) {
    const extra = { ...event.extra };
    delete extra.__serialized__;
    event.extra = extra;
  }

  if (event.message) event.message = scrubText(event.message);
  for (const exception of event.exception?.values ?? []) {
    exception.value = scrubText(exception.value);
    const frames = exception.stacktrace?.frames;
    if (frames) exception.stacktrace = { ...exception.stacktrace, frames: frames.map(scrubFrame) };
  }

  return event;
}

/** Attributes the DOM breadcrumb copies verbatim that can hold user data ("Delete Sarah Lee"). */
const LABEL_ATTRIBUTE = /\[(aria-label|title|alt)=".*?"\]/g;

function scrubSelector(selector: string): string {
  const scrubbed = selector.replace(LABEL_ATTRIBUTE, "[$1]");
  // A label containing `"]` would defeat the pattern above; if any value is
  // left, give up on the selector rather than send it.
  if (/(?:aria-label|title|alt)="/.test(scrubbed)) return "<redacted>";
  // Element ids sometimes embed a row's GUID.
  return scrubbed.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ":id");
}

function stringField(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/**
 * Rebuilds each breadcrumb from an allow-list of fields, so anything a future
 * SDK version adds to `data` (request sizes, headers, bodies) is dropped by
 * default. A breadcrumb that cannot be made safe is dropped altogether.
 */
function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  const { category = "", data } = breadcrumb;
  const base: Breadcrumb = {
    type: breadcrumb.type,
    category: breadcrumb.category,
    level: breadcrumb.level,
    timestamp: breadcrumb.timestamp,
    event_id: breadcrumb.event_id,
  };

  if (category === "xhr" || category === "fetch") {
    const statusCode = data?.status_code;
    return {
      ...base,
      data: {
        method: stringField(data?.method),
        url: apiRouteTemplate(stringField(data?.url)),
        ...(typeof statusCode === "number" ? { status_code: statusCode } : {}),
      },
    };
  }

  if (category === "navigation") {
    const to = stringField(data?.to);
    if (!to) return null;
    const from = stringField(data?.from);
    return {
      ...base,
      data: { from: from ? scrubPagePath(from) : undefined, to: scrubPagePath(to) },
    };
  }

  if (category.startsWith("ui.")) {
    const componentName = stringField(data?.["ui.component_name"]);
    return {
      ...base,
      message: breadcrumb.message ? scrubSelector(breadcrumb.message) : undefined,
      ...(componentName ? { data: { "ui.component_name": componentName } } : {}),
    };
  }

  // The Console integration is dropped, but never let one through regardless.
  if (category === "console") return null;

  // Anything else (the SDK's own "sentry.event" crumbs, or a manual
  // addBreadcrumb): keep the message with URLs scrubbed, drop the data.
  return { ...base, message: scrubText(breadcrumb.message) };
}
