// src/utils/apiError.ts
//
// Kept free of heavy imports (only the pure ./routeTemplates): nearly every page
// pulls this in, and nothing here should drag analytics or the error tracker along.

import { shortRef, traceIdFromHeader } from "./routeTemplates";

/**
 * Pulls the most specific message out of an API error.
 *
 * The BE's ExceptionMiddleware returns `{ message, detail }` where `detail` holds
 * the actual cause ("Author is required.") and `message` is generic ("Validation
 * failed."), so `detail` wins. Also handles ASP.NET ProblemDetails, bodies that
 * arrive as an unparsed string (wrong Content-Type), and network/CORS failures
 * where there is no response at all.
 *
 * When the request carried a `traceparent` header (opt-in, VITE_TRACE_HEADER), the
 * message ends with " (ref 4bf92f35)" — the first 8 characters of the trace id —
 * so a user can quote it to support and it can be found in the backend logs.
 * With the header off, which is the default, the output is exactly the message.
 */
export function apiErrorMessage(err: unknown, fallback: string): string {
  const message = messageFrom(err, fallback);
  const traceId = requestTraceId(err);
  return traceId ? `${message} (ref ${shortRef(traceId)})` : message;
}

function messageFrom(err: unknown, fallback: string): string {
  const data = (err as { response?: { data?: unknown } } | null)?.response?.data;

  if (typeof data === "string") {
    const trimmed = data.trim();
    if (!trimmed) return fallback;
    try {
      return fromBody(JSON.parse(trimmed)) ?? fallback;
    } catch {
      // Not JSON, so surface it, but don't dump an HTML error page into the UI.
      return trimmed.startsWith("<") ? fallback : trimmed.slice(0, 300);
    }
  }

  return fromBody(data) ?? fallback;
}

/** Trace id of the request that failed, read back from the traceparent header api/telemetry.ts set. */
function requestTraceId(err: unknown): string | undefined {
  const headers = (err as { config?: { headers?: unknown } } | null)?.config?.headers;
  if (!headers || typeof headers !== "object") return undefined;
  return traceIdFromHeader((headers as Record<string, unknown>)["traceparent"]);
}

function fromBody(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;

  for (const key of ["detail", "message", "title"]) {
    const value = b[key];
    if (typeof value === "string" && value.trim()) return value;
  }

  // ProblemDetails: { errors: { Author: ["Author is required."] } }
  if (b.errors && typeof b.errors === "object") {
    const first = Object.values(b.errors as Record<string, unknown>)
      .flat()
      .find(v => typeof v === "string" && v.trim());
    if (first) return first as string;
  }

  return null;
}
