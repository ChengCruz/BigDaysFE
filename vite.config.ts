import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// @types/node is not a dependency, so tsconfig.node.json cannot see Node's
// globals or `node:` modules. This is the one sliver of Node this file uses.
declare const process: { env: Record<string, string | undefined> };

/**
 * The version every error report, analytics event and support message carries
 * (src/utils/appVersion.ts): "1.0.3+a1b2c3d" in CI, "1.0.3-dev" anywhere else.
 *
 * The package.json version comes from npm rather than a file read, because
 * reading the file needs node:fs and therefore Node's types (see above). npm
 * sets npm_package_version for every `npm run …` and `npx …`, which covers the
 * CI build, `npm run dev` and Playwright's `npx vite` web server. GITHUB_SHA is
 * set by GitHub Actions only, which is what tells a deployed build apart from a
 * local one.
 */
function appVersion(): string {
  const version = process.env.npm_package_version ?? "0.0.0";
  const sha = process.env.GITHUB_SHA?.trim();
  return sha ? `${version}+${sha.slice(0, 7)}` : `${version}-dev`;
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: {
    __APP_VERSION__: JSON.stringify(appVersion()),
  },
  server: {
    watch: {
      // Playwright writes traces, screenshots and reports into docs/qa/evidence
      // while a run is in progress. The dev server watches the whole project
      // root, so each of those files fired an HMR page reload -- which reloads
      // the page mid-test and, over a full run, churned the watcher hard enough
      // to OOM the dev server. None of it is application source.
      ignored: ["**/docs/qa/evidence/**", "**/playwright-reports/**", "**/test-results/**"],
    },
    proxy: {
      // Proxy API calls through Vite so cookies (SameSite=Strict) work in local dev.
      // In production the frontend hits the backend directly (VITE_API_BASE is absolute).
      "/api/v1": {
        target: "http://31.97.188.38:5000",
        changeOrigin: true,
      },
    },
  },
});
