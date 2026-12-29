// src/utils/supportDiagnostics.ts
//
// The few lines appended to a Contact Us message so a bug report arrives with
// the facts support would otherwise have to ask for: which build, which view,
// what screen size, and the last API call that failed in this tab.
//
// Deliberately carries no user identifiers and no URLs. The backend already
// knows the sender from the JWT, and the failed call is described by its route
// TEMPLATE ("/Guest/:id"), never the real URL, which can hold guest ids or
// invite tokens. Kept pure (everything passed in) so it is easy to test.

import type { ApiFailureInfo } from "../api/telemetry";
import { shortRef } from "./routeTemplates";

/** A failure older than this is probably not what the user is writing about. */
const LAST_ERROR_MAX_AGE_MS = 30 * 60 * 1000;
/** Route templates are short in practice; this just keeps the footer bounded. */
const MAX_ROUTE_LENGTH = 80;

export interface SupportDiagnosticsInput {
  appVersion: string;
  /** Effective UI mode from useUiMode(). */
  uiMode: "couple" | "planner";
  viewport: { width: number; height: number };
  lastFailure: ApiFailureInfo | null;
  now: number;
}

function describeOutcome(f: ApiFailureInfo): string {
  if (f.kind === "network") return "no response";
  if (f.kind === "refusal") return `refused (${f.status ?? 200})`;
  return String(f.status ?? "error");
}

function describeAge(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  return minutes < 1 ? "just now" : `${minutes} min ago`;
}

/** The footer, starting with a blank line and a "---" separator, ready to append. */
export function buildSupportFooter(input: SupportDiagnosticsInput): string {
  // Same words the UI uses for the two modes (see UiModeContext).
  const view = input.uiMode === "couple" ? "simple view" : "advanced view";
  const { width, height } = input.viewport;
  const lines = [`App ${input.appVersion} · ${view} · ${width}×${height}`];

  const f = input.lastFailure;
  if (f) {
    const age = input.now - f.at;
    if (age >= 0 && age <= LAST_ERROR_MAX_AGE_MS) {
      const route = f.route.length > MAX_ROUTE_LENGTH ? `${f.route.slice(0, MAX_ROUTE_LENGTH)}…` : f.route;
      const ref = f.traceId ? ` (ref ${shortRef(f.traceId)})` : "";
      lines.push(`Last error: ${f.method} ${route} → ${describeOutcome(f)}${ref} ${describeAge(age)}`);
    }
  }

  return `\n\n---\n${lines.join("\n")}`;
}
