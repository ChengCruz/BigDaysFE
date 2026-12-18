// src/api/telemetry.ts
//
// Records failed API calls, once each, from the axios interceptors in client.ts.
// Every failure becomes an `action_failed` analytics event; the subset that points
// at OUR fault (a 5xx, a route that does not exist, a request the server cannot
// parse, or no answer at all) also goes to the error tracker. Ordinary outcomes a
// user can cause (wrong password, validation, a conflict, rate limiting) are
// analytics only: as tracker issues they would bury the real breakages.
//
// Also owns the opt-in W3C `traceparent` header. It stays OFF unless
// VITE_TRACE_HEADER is "true": production calls are cross-origin, and until the
// backend lists `traceparent` in Access-Control-Allow-Headers, sending it would
// make every request fail preflight (docs/OBSERVABILITY.md §6.2).
//
// The same flag gates two more headers for the backend's request log,
// `X-Client-Version` (the build version) and `X-Ui-Mode` (couple or planner, as
// analytics reports it). They change the preflight in exactly the same way, so
// one switch, and one staging check of the CORS policy, covers all three.
//
// Privacy: only the route TEMPLATE, the method, the status and the trace id leave
// this file. Never the URL, the query string, a header, or either body; guest
// invite links put tokens in the path, and response bodies carry user data.
//
// Nothing here may throw into the interceptor: a telemetry bug must never turn a
// working API call into a failed one, so each entry point swallows its own errors.

import type { AxiosResponse, InternalAxiosRequestConfig } from "axios";
import { getAnalyticsUiMode, trackEvent } from "../utils/analytics";
import { APP_VERSION } from "../utils/appVersion";
import { reportError, markReported } from "../utils/errorReporting";
import { apiRouteTemplate, newTraceParent, traceIdFromHeader } from "../utils/routeTemplates";
import { e2eFlag } from "../utils/e2e";
import { maintenanceStore } from "../utils/maintenance";

export interface ApiFailureInfo {
  route: string; // apiRouteTemplate(config.url)
  method: string; // upper-case
  status?: number; // HTTP status; for kind "refusal" the ENVELOPE statusCode (or the 2xx it came with)
  kind: "http" | "refusal" | "network";
  traceId?: string;
  at: number; // Date.now()
}

/**
 * True when VITE_TRACE_HEADER === "true", or e2eFlag("traceHeader") === "1" in
 * test mode. Gates traceparent, X-Client-Version and X-Ui-Mode alike.
 */
export const traceHeaderEnabled: boolean =
  import.meta.env.VITE_TRACE_HEADER === "true" || e2eFlag("traceHeader") === "1";

let lastFailure: ApiFailureInfo | null = null;

/** Adds a fresh traceparent header to the request when enabled; otherwise does nothing. */
export function applyTraceHeader(config: InternalAxiosRequestConfig): void {
  if (!traceHeaderEnabled) return;
  try {
    // A retry after a token refresh passes through here again and gets a new
    // header; the reference shown to the user then matches the attempt that failed.
    config.headers["traceparent"] = newTraceParent().header;
  } catch {
    // No crypto.getRandomValues (very old browser): send the request untraced.
  }
}

/** Origin of a URL resolved against the page, or undefined when it cannot be parsed. */
function originOf(url: string | undefined, base: string): string | undefined {
  try {
    return new URL(url ?? "", base).origin;
  } catch {
    return undefined;
  }
}

/** Where this app's API lives: VITE_API_BASE, or the page itself when unset. */
const ownApiOrigin: string | undefined =
  typeof window === "undefined" ? undefined : originOf(import.meta.env.VITE_API_BASE, window.location.href);

/** True when the request goes to our own API, judged by origin after axios's baseURL rules. */
function isOwnApiRequest(config: InternalAxiosRequestConfig): boolean {
  if (!ownApiOrigin) return false;
  const base = originOf(config.baseURL, window.location.href);
  if (!base) return false;
  // An absolute config.url replaces the baseURL, as axios does.
  return originOf(config.url, `${base}/`) === ownApiOrigin;
}

/**
 * Adds X-Client-Version and X-Ui-Mode for the backend's request log, when the
 * trace header flag is on and the request goes to our own API. Never to another
 * host. X-Ui-Mode is left out until UiModeProvider has reported a mode.
 */
export function applyClientHeaders(config: InternalAxiosRequestConfig): void {
  if (!traceHeaderEnabled) return;
  try {
    if (!isOwnApiRequest(config)) return;
    config.headers["X-Client-Version"] = APP_VERSION;
    const uiMode = getAnalyticsUiMode();
    if (uiMode) config.headers["X-Ui-Mode"] = uiMode;
  } catch {
    // Never let telemetry break the request.
  }
}

/** The slice of an AxiosError this file reads. Deliberately excludes `request` and `data` on the config. */
interface ApiErrorLike {
  code?: string;
  config?: { url?: string; method?: string; headers?: unknown };
  response?: { status?: number; data?: unknown };
}

/** Request's trace id, read back from the header applyTraceHeader set. */
function traceIdOf(config: { headers?: unknown } | undefined): string | undefined {
  const headers = config?.headers;
  if (!headers || typeof headers !== "object") return undefined;
  return traceIdFromHeader((headers as Record<string, unknown>)["traceparent"]);
}

function describe(
  config: { url?: string; method?: string; headers?: unknown },
): { route: string; method: string; traceId?: string } {
  return {
    route: apiRouteTemplate(config.url),
    method: (config.method ?? "get").toUpperCase(),
    traceId: traceIdOf(config),
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Object.prototype.toString.call(value) === "[object Object]";
}

/**
 * Statuses that mean the app or the API is broken rather than the user having
 * done something the API refused: a server fault, a route the frontend calls but
 * the backend does not have (404/405), or a body it cannot read (415).
 */
function isOurFault(info: ApiFailureInfo): boolean {
  if (info.kind === "network") return true;
  const status = info.status ?? 0;
  return status >= 500 || status === 404 || status === 405 || status === 415;
}

/** Sends one failure to the tracker as a fresh Error, so nothing from the axios error (config, body) rides along. */
function sendToTracker(info: ApiFailureInfo, fingerprint: string[]): void {
  const label = info.kind === "network" ? "network error" : String(info.status);
  const report = new Error(`${info.method} ${info.route} → ${label}`);
  report.name = info.kind === "refusal" ? "ApiRefusal" : "ApiError";

  const tags: Record<string, string | number | boolean> = {
    api_route: info.route,
    http_method: info.method,
    status: info.status ?? 0,
    kind: info.kind,
  };
  if (info.traceId) tags.trace_id = info.traceId;

  reportError(report, {
    source: "api",
    level: info.kind === "network" ? "warning" : "error",
    tags,
    fingerprint,
  });
}

/** Fires `action_failed`. `http_method`, not `method`: `method` is the reserved GA4 login parameter in this app. */
function trackFailure(info: ApiFailureInfo): void {
  trackEvent("action_failed", {
    api_route: info.route,
    http_method: info.method,
    status: info.status ?? 0,
    kind: info.kind,
  });
}

/** Called for every API error that is FINAL (i.e. not the first 401 that is about to be retried after a token refresh). */
export function recordApiFailure(error: unknown): void {
  try {
    const err = error as ApiErrorLike | null;
    // A cancel is the app's own decision (unmount, superseded query), and an error
    // without a config never reached axios's request stage, so neither is an API failure.
    if (!err || err.code === "ERR_CANCELED" || !err.config) return;

    const response = err.response;
    const kind: ApiFailureInfo["kind"] = response ? "http" : "network";

    // The user's connection dropped: their problem, not ours, and it would flood
    // both the tracker and the dashboard every time a laptop lid closes.
    if (kind === "network" && typeof navigator !== "undefined" && navigator.onLine === false) {
      markReported(error);
      return;
    }

    const info: ApiFailureInfo = {
      ...describe(err.config),
      status: response?.status,
      kind,
      at: Date.now(),
    };
    lastFailure = info;
    trackFailure(info);

    // Planned downtime is announced on the maintenance screen, and an unplanned
    // outage is reported once by maintenance.ts when the screen comes up, so
    // neither should also produce one tracker issue per endpoint.
    const data = response?.data;
    const plannedMarker = isPlainObject(data) && data.maintenance === true;
    if (isOurFault(info) && !maintenanceStore.getSnapshot() && !plannedMarker) {
      sendToTracker(info, ["api", info.method, info.route, String(info.status ?? info.kind)]);
    }

    // Page catch blocks may call reportError(sameError) too; this was the report.
    markReported(error);
  } catch {
    // Never let telemetry break the interceptor chain.
  }
}

/** Called for every 2xx response; records a failure when the envelope says isSuccess === false or statusCode >= 400. */
export function recordApiRefusal(response: AxiosResponse): void {
  try {
    // Blobs (exports), strings and empty bodies carry no envelope.
    const body: unknown = response?.data;
    if (!isPlainObject(body) || !response.config) return;

    // Same test as envelopeError() in utils/apiEnvelope.ts, so this records exactly
    // the responses the pages treat as "that didn't save".
    const code = Number(body.statusCode);
    const hasCode = Number.isFinite(code);
    const failed = body.isSuccess === false || (hasCode && code >= 400);
    if (!failed) return;

    const info: ApiFailureInfo = {
      ...describe(response.config),
      status: hasCode && code > 0 ? code : response.status || 200,
      kind: "refusal",
      at: Date.now(),
    };
    lastFailure = info;
    trackFailure(info);

    // A 4xx inside the envelope is the same user-level outcome as a real 4xx; only
    // an envelope that admits a server fault is worth an issue.
    if ((info.status ?? 0) >= 500 && !maintenanceStore.getSnapshot()) {
      sendToTracker(info, ["api", info.method, info.route, "refusal", String(info.status)]);
    }
  } catch {
    // Never let telemetry break the interceptor chain.
  }
}

/** Most recent failure in this tab, for the support form. */
export function getLastApiFailure(): ApiFailureInfo | null {
  return lastFailure ? { ...lastFailure } : null;
}
