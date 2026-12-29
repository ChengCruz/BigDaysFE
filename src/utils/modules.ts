// src/utils/modules.ts
//
// The one list of product modules, and the one function that says which module
// a page belongs to.
//
// The names are the vocabulary of the `module` parameter on `feature_used`,
// page views, `rage_click` and `form_abandoned`, and the backend's request log
// uses the same names, so "guests" or "budget" means the same thing in every
// report. Add a module here (and on the backend) rather than inventing a name at
// a call site; `trackAction` only accepts these.
//
// Kept pure, like routeTemplates.ts: no import.meta.env, no window, no imports
// from the rest of the app, so a Playwright spec can import it in Node.

/** Every module a `feature_used` event can name. */
export const MODULES = [
  "tables",
  "guests",
  "budget",
  "rsvps",
  "rsvp_design",
  "form_fields",
  "events",
  "checklist",
  "users",
  "checkin",
  "seating",
  "crew",
  "qr",
  "floorplan",
  "contact",
] as const;

export type Module = (typeof MODULES)[number];

/**
 * Not a feature module, but a page worth telling apart from "no module" in a
 * page-view report. The backend uses the same name for the dashboard's API.
 */
export const DASHBOARD = "dashboard";

/** What a page view reports as its module. */
export type PageModule = Module | typeof DASHBOARD;

export function isModule(value: unknown): value is Module {
  return typeof value === "string" && (MODULES as readonly string[]).includes(value);
}

/**
 * Most specific first: the first prefix that matches wins. Matched against the
 * lower-cased route template, segment by segment, so "/app/tables" does not
 * match "/app/tablesfoo".
 */
const ROUTE_MODULES: ReadonlyArray<readonly [prefix: string, module: PageModule]> = [
  ["/app/dashboard", DASHBOARD],

  // The questions page is reachable from two places.
  ["/app/events/:id/form-fields", "form_fields"],
  ["/app/form-fields", "form_fields"],
  ["/app/events", "events"],

  ["/app/rsvps/designer-v3", "rsvp_design"],
  ["/app/rsvps", "rsvps"],
  ["/app/guests", "guests"],

  // Seating (/app/tables/v3) works on tables; the separate `seating` module
  // names the per-seat actions, which have no page of their own.
  ["/app/tables/floorplan", "floorplan"],
  ["/app/tables", "tables"],

  ["/app/users", "users"],
  ["/app/crew", "crew"],
  ["/app/checklist", "checklist"],
  ["/app/checkin", "checkin"],
  ["/app/budget", "budget"],
  ["/app/contact", "contact"],

  // Guest-facing pages. The design preview is the designer's output; the
  // invite pages are where an RSVP is made.
  ["/rsvp/share/:token", "rsvp_design"],
  ["/rsvp/submit/:token", "rsvps"],
  ["/rsvp/:slug", "rsvps"],
  ["/qr/lookup/:id", "qr"],
];

function startsWithSegments(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

/**
 * The module a page belongs to, from its ROUTE TEMPLATE (scrubPagePath output,
 * e.g. "/app/events/:id/form-fields"), not the raw address. Undefined for pages
 * that belong to no module: the landing and marketing pages, sign-in and
 * sign-up, the tutorial and what's-new pages.
 */
export function moduleForRoute(routeTemplate: string): PageModule | undefined {
  const path = routeTemplate.toLowerCase().replace(/\/+$/, "");
  for (const [prefix, module] of ROUTE_MODULES) {
    if (startsWithSegments(path, prefix)) return module;
  }
  return undefined;
}
