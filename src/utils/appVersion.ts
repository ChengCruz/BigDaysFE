// src/utils/appVersion.ts
//
// The build's version, so an error report, an analytics event and a support
// message can all say which deploy they came from. vite.config.ts injects
// __APP_VERSION__ at build time: "1.0.3+a1b2c3d" (package.json version + short
// commit) in CI builds, "1.0.3-dev" anywhere else.

/**
 * `typeof` rather than a direct read because this module is also imported by
 * Playwright specs running in plain Node, where no define has replaced the
 * identifier and a bare reference would throw a ReferenceError.
 */
export const APP_VERSION: string =
  typeof __APP_VERSION__ === "string" && __APP_VERSION__ ? __APP_VERSION__ : "0.0.0-dev";
