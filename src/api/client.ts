// src/api/client.ts
import axios from "axios";
import { tokenStore } from "../utils/tokenStore";
import { decodeJwt } from "../utils/jwtUtils";
import { AuthEndpoints } from "./endpoints";
import { installDemoAdapter } from "../demo";
import { reportApiFailure } from "../utils/maintenance";
import { trackEvent } from "../utils/analytics";
import { applyClientHeaders, applyTraceHeader, recordApiFailure, recordApiRefusal } from "./telemetry";

/** Author sent on calls made before login, when there is no JWT to derive one from. */
const ANONYMOUS_AUTHOR = "anonymous";

const client = axios.create({
  baseURL: import.meta.env.VITE_API_BASE, // e.g. "https://api.mybigday.com"
  headers: { "Content-Type": "application/json" },
  withCredentials: true, // send HttpOnly cookies (refreshToken) cross-origin
});

// --- Request interceptor: attach access token + api keys ---
client.interceptors.request.use(cfg => {
  const token = tokenStore.get();
  if (token) {
    cfg.headers!["Authorization"] = `Bearer ${token}`;
    // Use the logged-in user's email as the author header
    const payload = decodeJwt(token);
    if (payload?.email) cfg.headers!["author"] = payload.email;
  }
  const apiKey = import.meta.env.VITE_API_KEY;
  if (apiKey) cfg.headers!["apiKey"] = apiKey;
  // Fall back to env var author only when not logged in. The BE's
  // HeaderValidatorMiddleware rejects any request without an `author` header,
  // including [AllowAnonymous] endpoints like ForgotPassword, so never leave it
  // unset just because the env var is missing or empty.
  if (!cfg.headers!["author"]) {
    cfg.headers!["author"] = import.meta.env.VITE_API_AUTHOR || ANONYMOUS_AUTHOR;
  }
  // Opt-in W3C trace header (VITE_TRACE_HEADER). Off by default because the
  // backend's CORS config does not allow it yet; see api/telemetry.ts.
  applyTraceHeader(cfg);
  // X-Client-Version and X-Ui-Mode for the request log, behind the same flag
  // and for the same reason; only ever to our own API.
  applyClientHeaders(cfg);
  return cfg;
});

// --- Response interceptor: silent refresh on 401 ---
let isRefreshing = false;
let pendingQueue: Array<{ resolve: (token: string) => void; reject: (err: unknown) => void }> = [];

function processQueue(error: unknown, token: string | null) {
  pendingQueue.forEach(p => error ? p.reject(error) : p.resolve(token!));
  pendingQueue = [];
}

client.interceptors.response.use(
  res => {
    // The BE answers some refusals with HTTP 200 and isSuccess: false (see
    // utils/apiEnvelope.ts), so a resolved call can still be a failure worth counting.
    recordApiRefusal(res);
    return res;
  },
  async error => {
    reportApiFailure(error);
    const original = error.config;

    // Only attempt refresh on 401, and not for the refresh/login endpoints themselves
    if (
      error.response?.status !== 401 ||
      original._retry ||
      original.url === AuthEndpoints.refreshToken ||
      original.url === AuthEndpoints.login
    ) {
      // This error is final, so it is recorded here and only here. The first 401
      // of a request falls through to the refresh below instead and is NOT
      // recorded: the user never sees it. Whatever happens next passes through
      // this branch on its own — the retry (marked _retry) and the refresh call
      // (the refreshToken URL) — so every outcome is still recorded exactly once.
      recordApiFailure(error);
      return Promise.reject(error);
    }

    if (isRefreshing) {
      // Queue requests that arrive while a refresh is already in flight
      return new Promise((resolve, reject) => {
        pendingQueue.push({
          resolve: (token) => {
            original.headers["Authorization"] = `Bearer ${token}`;
            resolve(client(original));
          },
          reject,
        });
      });
    }

    original._retry = true;
    isRefreshing = true;

    try {
      // No body needed; the HttpOnly cookie is sent automatically
      const { data } = await client.post(AuthEndpoints.refreshToken);

      const newToken = data.data?.accessToken ?? data.accessToken;
      tokenStore.set(newToken);

      processQueue(null, newToken);
      original.headers["Authorization"] = `Bearer ${newToken}`;
      return client(original);
    } catch (refreshError) {
      processQueue(refreshError, null);
      tokenStore.clear();
      // The refresh call's own failure was already recorded as action_failed by the
      // branch above; this marks the outcome the user experiences: being signed out.
      trackEvent("session_expired");
      if (window.location.pathname !== "/login") {
        window.location.replace("/login");
      }
      return Promise.reject(refreshError);
    } finally {
      isRefreshing = false;
    }
  }
);

// Demo mode serves a sample wedding from sessionStorage instead of the network.
// The adapter checks per request and delegates to the stock one whenever demo
// mode is inactive, which includes always when a real token exists — so this is
// a no-op for every signed-in user. See src/demo/README.md.
installDemoAdapter(client);

export default client;
