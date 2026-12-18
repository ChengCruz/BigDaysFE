// src/utils/sentrySdk.ts
//
// The only module that imports @sentry/browser at runtime, and only ever loaded
// through the dynamic import in errorReporting.ts.
//
// It exists for bundle size. Rollup cannot tree-shake a bare
// `import("@sentry/browser")`: the whole namespace is the chunk's export, so
// replay, feedback and canvas recording (most of the package) shipped with it.
// A static re-export of just these names gives Rollup an ordinary module to
// shake, and the lazy chunk shrinks to the error-reporting core.
//
// Add a name here only when errorReporting.ts needs it at runtime; types come
// from @sentry/browser directly with `import type`, which costs nothing.

export { init, captureException, breadcrumbsIntegration } from "@sentry/browser";
