/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_GA_MEASUREMENT_ID?: string;
  /**
   * Kill switch for the public demo (src/demo). Only the exact string "true"
   * enables it; anything else, including unset, disables the route, the CTA and
   * the axios adapter. See src/demo/README.md.
   */
  readonly VITE_DEMO_ENABLED?: string;
  /**
   * Error-tracker DSN (a self-hosted GlitchTip project; the Sentry browser SDK
   * speaks its protocol). Unset means error reporting is off entirely and the
   * SDK chunk is never downloaded. See src/utils/errorReporting.ts.
   */
  readonly VITE_ERROR_DSN?: string;
  /**
   * Only the exact string "true" adds a W3C `traceparent` header to API calls,
   * plus `X-Client-Version` and `X-Ui-Mode` on calls to our own API.
   * Off by default: the backend's CORS policy must allow the headers first, or
   * every request fails its preflight. See src/api/telemetry.ts.
   */
  readonly VITE_TRACE_HEADER?: string;
  /**
   * Base URL of the self-hosted Umami collector, e.g. "https://m.example.com".
   * Umami is the second analytics sink; it is on only when this AND
   * VITE_UMAMI_WEBSITE_ID are set. See src/utils/umami.ts.
   */
  readonly VITE_UMAMI_HOST?: string;
  /** The website's id (a UUID) in Umami. See VITE_UMAMI_HOST. */
  readonly VITE_UMAMI_WEBSITE_ID?: string;
  /** Deployment name used by local .env files ("local", "staging", …). See src/utils/env.ts. */
  readonly VITE_APP_ENV?: string;
  /** Deployment name written by the CI workflows. See src/utils/env.ts. */
  readonly VITE_ENV?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/**
 * Build version injected by the `define` in vite.config.ts, e.g. "1.0.3+a1b2c3d".
 * Read it through src/utils/appVersion.ts, which copes with it being undefined
 * when a module is imported outside Vite (Playwright specs in Node).
 */
declare const __APP_VERSION__: string;
