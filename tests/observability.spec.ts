/// <reference types="node" />
/**
 * Observability, phase 0: error reporting, the trace header and support
 * diagnostics (docs/OBSERVABILITY.md, "Phase 0 — what is implemented").
 *
 * The browser tests switch features on through the test-mode flags in
 * src/utils/e2e.ts, which the app reads ONCE at module load, so they are set in
 * an init script before the first navigation. The DSN points at this same dev
 * server, so the SDK posts its envelopes to http://localhost:5199/api/1/envelope/
 * and the spec intercepts them there.
 *
 * Privacy is what most of this file is about. The tests do not only look for
 * the scrubbed values they expect; they search every raw envelope body for the
 * things that must never leave the browser (tokens, GUIDs, emails, query
 * strings), so a new SDK field that carries one fails here.
 *
 * "Nothing was sent" is proven with a positive control where possible: after
 * the action that must NOT be reported, the test throws an error that MUST be,
 * waits for that one, and then checks nothing else arrived. Only the "off by
 * default" tests, which have no pipeline to control with, use a short fixed wait.
 */
import { readFileSync } from 'node:fs';
import { test, expect, type Page, type Request } from '@playwright/test';
import {
  gotoAuthenticated,
  gotoAuthenticatedAsMember,
  mockApi,
  mockApiLoginFail,
  MOCK_EVENT,
  MOCK_EVENT_GUID,
  MOCK_USER,
  MOCK_MEMBER_USER,
  MOCK_JWT,
} from './helpers';
import {
  apiRouteTemplate,
  normalizePath,
  scrubPagePath,
  scrubEventParams,
  isGuestPage,
  newTraceParent,
  traceIdFromHeader,
  shortRef,
} from '../src/utils/routeTemplates';
import { buildSupportFooter } from '../src/utils/supportDiagnostics';
import { MODULES, moduleForRoute } from '../src/utils/modules';
import { weeksToEventBucket } from '../src/utils/weeksToEvent';

const PACKAGE_VERSION: string = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version;

const E2E_DSN = 'http://e2ekey@localhost:5199/1';
const ENVELOPE_URL = /\/api\/1\/envelope\//;
const TRACEPARENT = /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/;
const GUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

// ── Pure functions (no browser) ───────────────────────────────────────────────

test.describe('Observability: route templates', () => {
  test('apiRouteTemplate matches the contract examples', () => {
    const cases: [string | undefined, string][] = [
      ['/Guest/ByEvent/11111111-1111-1111-1111-111111111111', '/Guest/ByEvent/:id'],
      ['/Guest/abc-1/AssignTable/table-guid-0001', '/Guest/:id/AssignTable/:id'],
      ['/RsvpDesign/share/testtoken123', '/RsvpDesign/share/:id'],
      ['/RsvpDesign/share/abcdef', '/RsvpDesign/share/:id'],
      ['/event/eventRsvp/slug/sarah-and-tom', '/event/eventRsvp/slug/:id'],
      ['/Media/photo_1.png', '/Media/:id'],
      ['/Media/Upload', '/Media/Upload'],
      [`/Wallet/${MOCK_EVENT_GUID}?eventGuid=${MOCK_EVENT_GUID}`, '/Wallet/:id'],
      ['https://api.x.com/api/v1/User/Login', '/User/Login'],
      [undefined, '(unknown)'],
      ['', '(unknown)'],
    ];
    for (const [input, expected] of cases) {
      expect(apiRouteTemplate(input), String(input)).toBe(expected);
    }
  });

  test('scrubPagePath templates guest links and drops the query', () => {
    const cases: [string, string][] = [
      [`/rsvp/submit/testtoken123?event=${MOCK_EVENT_GUID}`, '/rsvp/submit/:token'],
      ['/rsvp/share/abcdef', '/rsvp/share/:token'],
      ['/rsvp/sarah-and-tom', '/rsvp/:slug'],
      ['/RSVP/Submit/abc', '/rsvp/submit/:token'],
      ['/rsvp', '/rsvp'],
      [`/qr/lookup/${MOCK_EVENT_GUID}`, '/qr/lookup/:id'],
      [`/app/events/${MOCK_EVENT_GUID}/edit`, '/app/events/:id/edit'],
      ['/reset-password?email=a@b.com&token=xyz', '/reset-password'],
      ['/app/guests#top', '/app/guests'],
    ];
    for (const [input, expected] of cases) {
      expect(scrubPagePath(input), input).toBe(expected);
    }
  });

  test('normalizePath replaces GUID and numeric segments only', () => {
    expect(normalizePath(`/app/events/${MOCK_EVENT_GUID}/edit`)).toBe('/app/events/:id/edit');
    expect(normalizePath('/app/tables/42')).toBe('/app/tables/:id');
    expect(normalizePath('/app/guests')).toBe('/app/guests');
  });

  test('trace helpers produce and parse W3C traceparent values', () => {
    const a = newTraceParent();
    const b = newTraceParent();
    expect(a.header).toMatch(TRACEPARENT);
    expect(a.header.split('-')[1]).toBe(a.traceId);
    expect(a.traceId).not.toBe(b.traceId);
    expect(a.traceId).not.toMatch(/^0+$/);

    expect(traceIdFromHeader(a.header)).toBe(a.traceId);
    expect(traceIdFromHeader('00-4BF92F3577B34DA6A3CE929D0E0E4736-00f067aa0ba902b7-01')).toBe(
      '4bf92f3577b34da6a3ce929d0e0e4736',
    );
    expect(traceIdFromHeader(`00-${'0'.repeat(32)}-00f067aa0ba902b7-01`)).toBeUndefined();
    expect(traceIdFromHeader('garbage')).toBeUndefined();
    expect(traceIdFromHeader(undefined)).toBeUndefined();
    expect(traceIdFromHeader(42)).toBeUndefined();

    expect(shortRef('4bf92f3577b34da6a3ce929d0e0e4736')).toBe('4bf92f35');
  });
});

test.describe('Observability: support footer', () => {
  const now = Date.UTC(2026, 11, 1, 12, 0, 0);
  const base = {
    appVersion: '1.0.3+a1b2c3d',
    uiMode: 'planner' as const,
    viewport: { width: 1280, height: 720 },
    now,
  };

  test('without a failure it is the version line only', () => {
    expect(buildSupportFooter({ ...base, lastFailure: null })).toBe(
      '\n\n---\nApp 1.0.3+a1b2c3d · advanced view · 1280×720',
    );
    expect(buildSupportFooter({ ...base, uiMode: 'couple', lastFailure: null })).toContain(
      '· simple view ·',
    );
  });

  test('a recent failure adds a Last error line, with the ref only when traced', () => {
    const failure = {
      route: '/Guest/Create',
      method: 'POST',
      status: 500,
      kind: 'http' as const,
      at: now - 2 * 60_000,
    };
    expect(buildSupportFooter({ ...base, lastFailure: failure })).toBe(
      '\n\n---\nApp 1.0.3+a1b2c3d · advanced view · 1280×720\nLast error: POST /Guest/Create → 500 2 min ago',
    );
    const traced = buildSupportFooter({
      ...base,
      lastFailure: { ...failure, traceId: '4bf92f3577b34da6a3ce929d0e0e4736' },
    });
    expect(traced).toContain('Last error: POST /Guest/Create → 500 (ref 4bf92f35) 2 min ago');
    expect(traced).not.toContain('4bf92f3577b34da6');

    const network = buildSupportFooter({
      ...base,
      lastFailure: { route: '/Guest/ByEvent/:id', method: 'GET', kind: 'network', at: now },
    });
    expect(network).toContain('Last error: GET /Guest/ByEvent/:id → no response just now');
  });

  test('a failure older than 30 minutes is left out', () => {
    const stale = buildSupportFooter({
      ...base,
      lastFailure: { route: '/Guest/Create', method: 'POST', status: 500, kind: 'http', at: now - 31 * 60_000 },
    });
    expect(stale).not.toContain('Last error');
    expect(stale.length).toBeLessThan(250);
  });
});

// ── Browser helpers ───────────────────────────────────────────────────────────

interface Envelope {
  url: string;
  body: string;
  /** Items of type "event", parsed. */
  events: SentryEvent[];
}

interface SentryEvent {
  release?: string;
  request?: { url?: string; headers?: Record<string, string> };
  user?: Record<string, unknown>;
  tags?: Record<string, unknown>;
  breadcrumbs?: { category?: string; message?: string; data?: Record<string, unknown> }[];
  exception?: { values?: { type?: string; value?: string }[] };
}

/** Envelope = newline-delimited JSON: a header, then (item header, item payload) pairs. */
function parseEnvelope(body: string): SentryEvent[] {
  const lines = body.split('\n').filter((line) => line.trim() !== '');
  const events: SentryEvent[] = [];
  for (let i = 1; i < lines.length - 1; i += 2) {
    const header = JSON.parse(lines[i]) as { type?: string };
    if (header.type === 'event') events.push(JSON.parse(lines[i + 1]) as SentryEvent);
  }
  return events;
}

/** Switch on reporting (and optionally the trace header) for every load of this page. */
async function enableReporting(page: Page, opts: { traceHeader?: boolean } = {}) {
  await page.addInitScript(
    ({ dsn, traceHeader }) => {
      localStorage.setItem('e2e.errorDsn', dsn);
      if (traceHeader) localStorage.setItem('e2e.traceHeader', '1');
    },
    { dsn: E2E_DSN, traceHeader: !!opts.traceHeader },
  );
}

/** Answers every envelope POST with 200 and keeps the raw body. Register before navigating. */
async function collectEnvelopes(page: Page): Promise<Envelope[]> {
  const envelopes: Envelope[] = [];
  await page.route(ENVELOPE_URL, async (route) => {
    const body = route.request().postDataBuffer()?.toString('utf8') ?? '';
    envelopes.push({ url: route.request().url(), body, events: parseEnvelope(body) });    await route.fulfill({ status: 200, json: { id: 'e2e' } });
  });
  return envelopes;
}

const allEvents = (envelopes: Envelope[]) => envelopes.flatMap((e) => e.events);
const messages = (envelopes: Envelope[]) =>
  allEvents(envelopes).flatMap((e) => (e.exception?.values ?? []).map((v) => `${v.type}: ${v.value}`));

/** Throws from the page's main world on a fresh task, so GlobalHandlers sees it as uncaught. */
async function throwUncaught(page: Page, message: string) {
  await page.evaluate((msg) => {
    setTimeout(() => {
      throw new Error(msg);
    });
  }, message);
}

/** Waits until an envelope with an exception containing `text` has arrived. */
async function expectReported(envelopes: Envelope[], text: string) {
  await expect
    .poll(() => messages(envelopes).some((m) => m.includes(text)), { timeout: 15_000 })
    .toBe(true);
}

/** The event whose exception value is exactly `value`. */
function findEvent(envelopes: Envelope[], value: string): SentryEvent {
  const event = allEvents(envelopes).find((e) => e.exception?.values?.some((v) => v.value === value));
  if (!event) throw new Error(`no event with value "${value}"`);
  return event;
}

/**
 * Proves the SDK has loaded and installed its instrumentation: errors raised
 * earlier are queued and still sent, but requests and navigation before this
 * point leave no breadcrumbs.
 */
async function waitForSdk(page: Page, envelopes: Envelope[]) {
  await throwUncaught(page, 'e2e sdk ready');
  await expectReported(envelopes, 'e2e sdk ready');
}

/** In-app navigation (React Router listens to popstate), so the SDK stays loaded. */
async function clientNavigate(page: Page, path: string) {
  await page.evaluate((to) => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
  await expect(page).toHaveURL((url) => `${url.pathname}${url.search}` === path);
}

/** Things that must never be in any envelope, whatever the test did. */
function expectNoSecrets(envelopes: Envelope[], extra: string[] = []) {
  for (const { body } of envelopes) {
    const withoutUserId = body.split(MOCK_USER.userGuid).join('').split(MOCK_MEMBER_USER.userGuid).join('');
    expect(withoutUserId, 'no GUID other than the user id').not.toMatch(GUID);
    expect(body, 'no email address').not.toMatch(EMAIL);
    expect(body, 'no JWT').not.toContain(MOCK_JWT.slice(0, 20));
    expect(body.toLowerCase(), 'no auth header').not.toContain('bearer');
    expect(body, 'no event query string').not.toContain('?event=');
    for (const secret of extra) expect(body, `no "${secret}"`).not.toContain(secret);
  }
}

/** Adds a route override that runs before mockApi's (last registered runs first). */
async function overrideApi(
  page: Page,
  match: (url: string, method: string) => boolean,
  reply: { status: number; json: unknown },
) {
  await page.route('**/__mock_api__/**', async (route) => {
    const req = route.request();
    if (match(req.url(), req.method())) return route.fulfill(reply);
    return route.fallback();
  });
}

// ── Off by default ────────────────────────────────────────────────────────────

test.describe('Observability: off by default', () => {
  test('no DSN: an uncaught error and an API 500 send nothing and load no SDK', async ({ page }) => {
    const requests: string[] = [];
    page.on('request', (req) => requests.push(req.url()));
    const envelopes = await collectEnvelopes(page);

    await gotoAuthenticated(page, '/app/guests');
    await overrideApi(page, (url, m) => /\/Guest\/ByEvent\//i.test(url) && m === 'GET', {
      status: 500,
      json: { isSuccess: false, message: 'boom' },
    });
    await page.reload();
    await page.waitForLoadState('networkidle');
    await throwUncaught(page, 'e2e boom off');

    // Nothing to wait FOR when reporting is off; give a queued send time to show
    // itself (the SDK chunk would load and post within this window when on).
    await page.waitForTimeout(1500);

    expect(envelopes).toHaveLength(0);
    expect(requests.filter((u) => /sentry|\/api\/\d+\/envelope\//i.test(u))).toEqual([]);
  });

  test('no flag: API requests carry no traceparent, client version or UI mode header', async ({ page }) => {
    const apiRequests: Request[] = [];
    page.on('request', (req) => {
      if (req.url().includes('/__mock_api__/')) apiRequests.push(req);
    });

    await gotoAuthenticated(page, '/app/guests');

    // networkidle can settle before the app has booted, so wait for the calls.
    await expect.poll(() => apiRequests.length).toBeGreaterThan(3);
    for (const req of apiRequests) {
      const headers = await req.allHeaders();
      expect(headers['traceparent'], req.url()).toBeUndefined();
      expect(headers['x-client-version'], req.url()).toBeUndefined();
      expect(headers['x-ui-mode'], req.url()).toBeUndefined();
    }
  });
});

// ── Reporting on ──────────────────────────────────────────────────────────────

test.describe('Observability: error reporting', () => {
  test('an uncaught error is reported with release, ui_mode and the user GUID only', async ({ page }) => {
    await enableReporting(page);
    const envelopes = await collectEnvelopes(page);

    await gotoAuthenticated(page, '/app/guests');
    await throwUncaught(page, 'e2e boom');
    await expectReported(envelopes, 'e2e boom');

    const event = findEvent(envelopes, 'e2e boom');
    expect(event.release).toBe(`${PACKAGE_VERSION}-dev`);
    expect(event.release).toMatch(/^\d+\.\d+\.\d+(?:\+[0-9a-f]{7}|-dev)$/);
    expect(event.tags?.ui_mode).toBe('planner');
    expect(event.tags?.is_demo).toBe(false);
    expect(event.tags?.role).toBe(MOCK_USER.role);
    expect(event.tags).not.toHaveProperty('url');
    expect(event.user).toEqual({ id: MOCK_USER.userGuid });
    expect(event.request?.url).toBe('http://localhost:5199/app/guests');
    expect(Object.keys(event.request?.headers ?? {})).toEqual(['User-Agent']);

    // Breadcrumbs: only what happens after the SDK has loaded is recorded (the
    // boot requests usually finish first), so act now and report a second error.
    // /app/events refetches the event list on mount; the query string must not survive.
    await clientNavigate(page, `/app/events?eventGuid=${MOCK_EVENT_GUID}`);
    await page.waitForLoadState('networkidle');
    await page.getByRole('main').click({ position: { x: 5, y: 5 } });
    await throwUncaught(page, 'e2e boom 2');
    await expectReported(envelopes, 'e2e boom 2');

    const second = findEvent(envelopes, 'e2e boom 2');
    const crumbs = second.breadcrumbs ?? [];
    expect(crumbs.some((b) => b.category === 'console')).toBe(false);
    expect(crumbs).toContainEqual(
      expect.objectContaining({ category: 'navigation', data: { from: '/app/guests', to: '/app/events' } }),
    );
    expect(crumbs).toContainEqual(expect.objectContaining({ category: 'sentry.event' }));
    const requestUrls = crumbs.filter((b) => b.category === 'xhr' || b.category === 'fetch').map((b) => String(b.data?.url));
    expect(requestUrls.length).toBeGreaterThan(0);
    // Route templates only. ("/:id" first: the test-only "/__mock_api__" base
    // segment is not a route word; a real base ends in "/api/v1", which is stripped.)
    for (const url of requestUrls) expect(url).toMatch(/^(?:\/(?::id|[A-Za-z][A-Za-z-]*))+$/);

    expectNoSecrets(envelopes);
    test.info().annotations.push({ type: 'envelope-sample', description: JSON.stringify(second) });
  });

  test('an API 500 is reported by route template, never by URL', async ({ page }) => {
    await enableReporting(page);
    const envelopes = await collectEnvelopes(page);

    const failure = {
      status: 500,
      json: { isSuccess: false, message: `Internal error for ${MOCK_EVENT_GUID}` },
    };

    // 1. A failure while the page boots (queued until the SDK has loaded).
    await gotoAuthenticated(page, '/app/guests');
    await overrideApi(page, (url, m) => /\/Guest\/ByEvent\//i.test(url) && m === 'GET', failure);
    await page.reload();
    await expectReported(envelopes, 'GET /Guest/ByEvent/:id → 500');

    // 2. A failure once the SDK is up, so its request breadcrumb is recorded.
    // The guest list is cached (staleTime), but the QR list is refetched when
    // the guests page mounts again.
    await waitForSdk(page, envelopes);
    await overrideApi(page, (url, m) => /\/qr\/list\//i.test(url) && m === 'GET', failure);
    await clientNavigate(page, '/app/events');
    await page.waitForLoadState('networkidle');
    await clientNavigate(page, '/app/guests');
    await expectReported(envelopes, 'GET /qr/list/:id → 500');
    const qrEvent = findEvent(envelopes, 'GET /qr/list/:id → 500');
    const failedCrumb = (qrEvent.breadcrumbs ?? []).find(
      (b) => b.category === 'xhr' && String(b.data?.url).endsWith('/qr/list/:id'),
    );
    expect(failedCrumb?.data).toMatchObject({ method: 'GET', status_code: 500 });

    const apiEvent = findEvent(envelopes, 'GET /Guest/ByEvent/:id → 500');
    expect(apiEvent.tags).toMatchObject({
      source: 'api',
      api_route: '/Guest/ByEvent/:id',
      http_method: 'GET',
      status: 500,
      kind: 'http',
      ui_mode: 'planner',
    });
    expect(apiEvent.tags).not.toHaveProperty('trace_id');

    expectNoSecrets(envelopes, [MOCK_EVENT_GUID, 'Internal error for']);
    test.info().annotations.push({ type: 'envelope-sample', description: JSON.stringify(qrEvent) });
  });

  test('a wrong password (401) is not reported', async ({ page }) => {
    await enableReporting(page);
    const envelopes = await collectEnvelopes(page);
    await mockApi(page);
    await mockApiLoginFail(page);

    await page.goto('/login');
    await page.fill('input[type="email"]', MOCK_USER.email);
    await page.fill('input[type="password"]', 'wrong');
    await page.click('button[type="submit"]');
    await expect(page.getByText(/invalid email or password/i).first()).toBeVisible();

    // Positive control: this one must arrive, and by then the 401 would have too.
    await throwUncaught(page, 'e2e control 401');
    await expectReported(envelopes, 'e2e control 401');
    expect(messages(envelopes)).toEqual(['Error: e2e control 401']);
    expectNoSecrets(envelopes);
  });

  test('a 422 (HTTP or envelope refusal) is not reported', async ({ page }) => {
    await enableReporting(page);
    const envelopes = await collectEnvelopes(page);

    await gotoAuthenticated(page, '/app/guests');
    await overrideApi(page, (url, m) => /\/Guest\/ByEvent\//i.test(url) && m === 'GET', {
      status: 422,
      json: { isSuccess: false, statusCode: 422, message: 'Validation failed' },
    });
    await overrideApi(page, (url, m) => /\/TableArrangement\//i.test(url) && m === 'GET', {
      status: 200,
      json: { isSuccess: false, statusCode: 422, message: 'Validation failed' },
    });
    const refused = page.waitForResponse((r) => /\/TableArrangement\//i.test(r.url()));
    const rejected = page.waitForResponse((r) => /\/Guest\/ByEvent\//i.test(r.url()) && r.status() === 422);
    await page.reload();
    await Promise.all([refused, rejected]);
    await page.waitForLoadState('networkidle');

    await throwUncaught(page, 'e2e control 422');
    await expectReported(envelopes, 'e2e control 422');
    expect(messages(envelopes)).toEqual(['Error: e2e control 422']);
  });

  test('a guest invite link never leaks its token or event id', async ({ page }) => {
    // All letters, so only the "share" marker rule keeps it out of API templates.
    const token = 'guestsecrettoken';
    await enableReporting(page);
    const envelopes = await collectEnvelopes(page);
    await mockApi(page);
    await overrideApi(page, (url) => /\/RsvpDesign\/share\//i.test(url), {
      status: 500,
      json: { isSuccess: false, message: 'boom' },
    });

    await page.goto(`/rsvp/submit/${token}?event=${MOCK_EVENT_GUID}`);
    await expectReported(envelopes, 'GET /RsvpDesign/share/:id → 500');
    await waitForSdk(page, envelopes);

    // Now that the SDK records navigation, requests and clicks: move to another
    // invite link (its page fetches the design by token again), click, crash.
    await clientNavigate(page, `/rsvp/share/${token}?event=${MOCK_EVENT_GUID}`);
    await page.waitForLoadState('networkidle');
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await throwUncaught(page, 'e2e guest boom');
    await expectReported(envelopes, 'e2e guest boom');

    const events = allEvents(envelopes);
    expect(events.length).toBeGreaterThanOrEqual(3);
    for (const event of events) {
      expect(['http://localhost:5199/rsvp/submit/:token', 'http://localhost:5199/rsvp/share/:token']).toContain(
        event.request?.url,
      );
      expect(event.user).toBeUndefined();
    }
    const last = findEvent(envelopes, 'e2e guest boom');
    expect(last.request?.url).toBe('http://localhost:5199/rsvp/share/:token');
    expect(last.breadcrumbs ?? []).toContainEqual(
      expect.objectContaining({
        category: 'navigation',
        data: { from: '/rsvp/submit/:token', to: '/rsvp/share/:token' },
      }),
    );
    for (const crumb of last.breadcrumbs ?? []) {
      if (crumb.category === 'xhr' || crumb.category === 'fetch') {
        expect(String(crumb.data?.url)).toMatch(/^(?:\/(?::id|[A-Za-z][A-Za-z-]*))+$/);
      }
    }
    expectNoSecrets(envelopes, [token, MOCK_EVENT_GUID, 'event=']);
    test.info().annotations.push({ type: 'envelope-sample', description: JSON.stringify(last) });
  });
});

// ── Trace header ──────────────────────────────────────────────────────────────

test.describe('Observability: trace header', () => {
  test('with the flag, every API request gets its own traceparent, and a 500 carries it', async ({ page }) => {
    await enableReporting(page, { traceHeader: true });
    const envelopes = await collectEnvelopes(page);
    const headers: { url: string; traceparent?: string }[] = [];
    page.on('request', async (req) => {
      if (!req.url().includes('/__mock_api__/')) return;
      headers.push({ url: req.url(), traceparent: req.headers()['traceparent'] });
    });

    await gotoAuthenticated(page, '/app/guests');
    await expect.poll(() => headers.length).toBeGreaterThan(3);
    for (const h of headers) expect(h.traceparent, h.url).toMatch(TRACEPARENT);
    const values = headers.map((h) => h.traceparent);
    expect(new Set(values).size).toBe(values.length);

    // The tracker's trace_id is the one the failing request sent.
    await overrideApi(page, (url, m) => /\/Guest\/ByEvent\//i.test(url) && m === 'GET', {
      status: 500,
      json: { isSuccess: false },
    });
    headers.length = 0;
    await page.reload();
    await expectReported(envelopes, 'GET /Guest/ByEvent/:id → 500');
    const sent = headers
      .filter((h) => /\/Guest\/ByEvent\//i.test(h.url))
      .map((h) => h.traceparent!.split('-')[1]);
    const reported = allEvents(envelopes)
      .filter((e) => e.tags?.api_route === '/Guest/ByEvent/:id')
      .map((e) => e.tags?.trace_id);
    expect(reported.length).toBeGreaterThan(0);
    for (const id of reported) expect(sent).toContain(id);
  });

  test('with the flag, API requests also carry the client version and the UI mode', async ({ page }) => {
    await enableReporting(page, { traceHeader: true });
    const sent: { url: string; version?: string; uiMode?: string }[] = [];
    page.on('request', (req) => {
      if (!req.url().includes('/__mock_api__/')) return;
      const headers = req.headers();
      sent.push({ url: req.url(), version: headers['x-client-version'], uiMode: headers['x-ui-mode'] });
    });

    // A member, so the UI mode is the non-default "couple".
    await gotoAuthenticatedAsMember(page, '/app/guests');
    await expect.poll(() => sent.filter((s) => /\/Guest\/ByEvent\//i.test(s.url)).length).toBeGreaterThan(0);

    for (const s of sent) {
      expect(s.version, s.url).toBe(`${PACKAGE_VERSION}-dev`);
      // Calls made before the UI mode is known (the first render) go without it.
      if (s.uiMode !== undefined) expect(['couple', 'planner'], s.url).toContain(s.uiMode);
    }
    const guestCalls = sent.filter((s) => /\/Guest\/ByEvent\//i.test(s.url));
    for (const s of guestCalls) expect(s.uiMode, s.url).toBe('couple');
  });

  test('the client headers are never sent to another host', async ({ page }) => {
    await enableReporting(page, { traceHeader: true });
    const thirdParty: Record<string, string>[] = [];
    const cors = {
      'Access-Control-Allow-Origin': 'http://localhost:5199',
      'Access-Control-Allow-Credentials': 'true',
      // Listed rather than "*", which means nothing for a credentialed request.
      'Access-Control-Allow-Headers': 'authorization, apikey, author, content-type, traceparent, x-client-version, x-ui-mode',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
    };
    await page.route('https://third-party.example/**', async (route) => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      thirdParty.push(route.request().headers());
      await route.fulfill({ status: 200, headers: cors, json: {} });
    });

    await gotoAuthenticated(page, '/app/guests');
    // The app's own axios client, pointed at an absolute third-party URL.
    // (A string, so the dynamic import reaches the browser untouched by the spec's transpiler.)
    await page.evaluate(
      "import('/src/api/client.ts').then((m) => m.default.get('https://third-party.example/ping')).catch(() => undefined)",
    );
    await expect.poll(() => thirdParty.length).toBe(1);
    expect(thirdParty[0]['x-client-version']).toBeUndefined();
    expect(thirdParty[0]['x-ui-mode']).toBeUndefined();
  });
});

// ── Support form ──────────────────────────────────────────────────────────────

test.describe('Observability: support form diagnostics', () => {
  async function sendSupportMessage(page: Page, text: string) {
    const posted: { message?: string }[] = [];
    await page.route('**/__mock_api__/**', async (route) => {
      if (/\/Contact\/Send/i.test(route.request().url())) {
        posted.push(route.request().postDataJSON());
        return route.fulfill({ status: 200, json: { isSuccess: true, data: true } });
      }
      return route.fallback();
    });

    const main = page.getByRole('main');
    await main.locator('select').nth(1).selectOption('Guests');
    await main.locator('textarea').fill(text);
    await expect(main.locator('input[type="text"]').first()).not.toHaveValue('');
    await main.getByRole('button', { name: /send message/i }).click();
    await expect.poll(() => posted.length).toBe(1);
    return posted[0];
  }

  test('admin: the sent message ends with the diagnostics footer, no identifiers', async ({ page }) => {
    await gotoAuthenticated(page, '/app/contact');
    await expect(page.getByText(/app version and your screen size/i)).toBeVisible();

    const body = await sendSupportMessage(page, 'The guest list will not load.');
    const message = body.message ?? '';
    expect(message.startsWith('The guest list will not load.\n\n---\nApp ')).toBe(true);
    expect(message).toMatch(new RegExp(`\\nApp ${PACKAGE_VERSION.replace(/\./g, '\\.')}-dev · advanced view · \\d+×\\d+`));
    const json = JSON.stringify(body);
    expect(json).not.toMatch(EMAIL);
    expect(json).not.toMatch(GUID);
    expect(json).not.toContain(MOCK_USER.userGuid);
    // The textarea keeps what the user typed, not the footer (cleared on success).
    await expect(page.getByRole('main').locator('textarea')).toHaveValue('');
  });

  test('member: the footer says simple view', async ({ page }) => {
    await gotoAuthenticatedAsMember(page, '/app/contact');
    const body = await sendSupportMessage(page, 'Hello');
    expect(body.message).toMatch(/^Hello\n\n---\nApp \S+ · simple view · \d+×\d+$/);
    expect(JSON.stringify(body)).not.toContain(MOCK_MEMBER_USER.email);
  });
});

// ── Behaviour analytics: pure functions ───────────────────────────────────────

test.describe('Behaviour analytics: modules, planning stage, parameter scrubbing', () => {
  test('the module list is the agreed fifteen names', () => {
    expect([...MODULES].sort()).toEqual(
      [
        'tables', 'guests', 'budget', 'rsvps', 'rsvp_design', 'form_fields', 'events', 'checklist',
        'users', 'checkin', 'seating', 'crew', 'qr', 'floorplan', 'contact',
      ].sort(),
    );
  });

  test('moduleForRoute maps route templates, most specific first', () => {
    const cases: [string, string | undefined][] = [
      ['/app/dashboard', 'dashboard'],
      ['/app/guests', 'guests'],
      ['/app/guests/print', 'guests'],
      ['/app/events', 'events'],
      ['/app/events/:id/edit', 'events'],
      ['/app/events/:id/form-fields', 'form_fields'],
      ['/app/form-fields', 'form_fields'],
      ['/app/rsvps', 'rsvps'],
      ['/app/rsvps/designer-v3', 'rsvp_design'],
      ['/app/tables', 'tables'],
      ['/app/tables/v3', 'tables'],
      ['/app/tables/:id/assignments', 'tables'],
      ['/app/tables/floorplan', 'floorplan'],
      ['/app/budget', 'budget'],
      ['/app/checkin', 'checkin'],
      ['/app/crew', 'crew'],
      ['/app/checklist', 'checklist'],
      ['/app/users/:id/edit', 'users'],
      ['/app/contact', 'contact'],
      ['/rsvp/submit/:token', 'rsvps'],
      ['/rsvp/:slug', 'rsvps'],
      ['/rsvp/share/:token', 'rsvp_design'],
      ['/qr/lookup/:id', 'qr'],
      ['/App/Guests/', 'guests'],
      ['/', undefined],
      ['/login', undefined],
      ['/register', undefined],
      ['/rsvp', undefined],
      ['/contact', undefined],
      ['/app/tutorial', undefined],
      ['/app/whats-new', undefined],
      ['/app/guestsx', undefined],
    ];
    for (const [route, expected] of cases) expect(moduleForRoute(route), route).toBe(expected);
  });

  test('weeks_to_event buckets have the documented edges', () => {
    // "Today" is 1 Jan 2026, mid-afternoon local time; dates are days after it.
    const now = new Date(2026, 0, 1, 15, 30);
    const day = (offset: number) => new Date(Date.UTC(2026, 0, 1 + offset)).toISOString().slice(0, 10);
    const cases: [string | null | undefined, string | undefined][] = [
      [day(-1), 'after'],
      [day(-400), 'after'],
      [day(0), 'event_week'],
      [day(6), 'event_week'],
      [day(7), '1_4'],
      [day(34), '1_4'],
      [day(35), '5_12'],
      [day(90), '5_12'],
      [day(91), '13_26'],
      [day(188), '13_26'],
      [day(189), 'over_26'],
      [day(800), 'over_26'],
      [`${day(7)}T00:00:00`, '1_4'],
      [null, undefined],
      [undefined, undefined],
      ['', undefined],
      ['not a date', undefined],
    ];
    for (const [date, expected] of cases) expect(weeksToEventBucket(date, now), String(date)).toBe(expected);
  });

  test('event parameters are scrubbed before they reach Umami', () => {
    const scrubbed = scrubEventParams({
      module: 'guests',
      action: 'added',
      pax: 3,
      is_demo: false,
      page_path: `/rsvp/submit/abc?event=${MOCK_EVENT_GUID}`,
      api_route: '/Guest/ByEvent/:id',
      note: `row ${MOCK_EVENT_GUID} failed`,
      contact: 'someone@example.com',
      jwt: MOCK_JWT,
      guest_id: 'g-1',
      email: 'x',
      guest_name: 'Sarah',
      nested: { a: 1 },
      list: [1, 2],
      nothing: undefined,
      empty: null,
      infinite: Number.POSITIVE_INFINITY,
      'bad key!': 'x',
      long: 'x'.repeat(400),
    });
    expect(scrubbed).toEqual({
      module: 'guests',
      action: 'added',
      pax: 3,
      is_demo: false,
      page_path: '/rsvp/submit/:token',
      api_route: '/Guest/ByEvent/:id',
      note: 'row :id failed',
      long: 'x'.repeat(100),
    });
  });

  test('guest pages are recognised from their route template', () => {
    for (const route of ['/rsvp/submit/:token', '/rsvp/share/:token', '/rsvp/:slug', '/qr/lookup/:id']) {
      expect(isGuestPage(route), route).toBe(true);
    }
    for (const route of ['/rsvp', '/app/rsvps', '/login', '/']) {
      expect(isGuestPage(route), route).toBe(false);
    }
  });
});

// ── Behaviour analytics: Umami ────────────────────────────────────────────────

const UMAMI_HOST = 'http://localhost:5199/umami-e2e';
const UMAMI_SEND_URL = /\/umami-e2e\/api\/send$/;
const UMAMI_WEBSITE_ID = '0c5e7d2a-8a4b-4f3e-9d1c-2b6a7e9f0a11';

interface UmamiSend {
  type: string;
  payload: {
    website?: string;
    hostname?: string;
    url?: string;
    title?: string;
    referrer?: string;
    name?: string;
    id?: string;
    data?: Record<string, unknown>;
  };
  body: string;
  headers: Record<string, string>;
}

async function enableUmami(page: Page) {
  await page.addInitScript(
    ({ host, websiteId }) => {
      localStorage.setItem('e2e.umamiHost', host);
      localStorage.setItem('e2e.umamiWebsiteId', websiteId);
    },
    { host: UMAMI_HOST, websiteId: UMAMI_WEBSITE_ID },
  );
}

/** Answers every Umami send with a session token and keeps the raw body. Register before navigating. */
async function collectUmami(page: Page): Promise<UmamiSend[]> {
  const sends: UmamiSend[] = [];
  await page.route(UMAMI_SEND_URL, async (route) => {
    const req = route.request();
    const body = req.postData() ?? '';
    const parsed = JSON.parse(body) as { type: string; payload: UmamiSend['payload'] };
    sends.push({ type: parsed.type, payload: parsed.payload, body, headers: req.headers() });
    await route.fulfill({ status: 200, json: { cache: 'e2e-session-token', sessionId: 's', visitId: 'v' } });
  });
  return sends;
}

const umamiPageViews = (sends: UmamiSend[]) => sends.filter((s) => s.type === 'event' && !s.payload.name);
const umamiEvents = (sends: UmamiSend[], name: string) => sends.filter((s) => s.payload.name === name);

/** Things that must never be in an Umami request. The website id and the user id are the only GUID-like values allowed. */
function expectNoUmamiSecrets(sends: UmamiSend[], extra: string[] = []) {
  for (const { body, payload } of sends) {
    const allowed = body.split(UMAMI_WEBSITE_ID).join('');
    expect(allowed, 'no GUID other than the website id').not.toMatch(GUID);
    expect(body, 'no email address').not.toMatch(EMAIL);
    expect(body, 'no JWT').not.toContain(MOCK_JWT.slice(0, 20));
    expect(body, 'no query string').not.toContain('?');
    expect(payload.title, 'no page title').toBeUndefined();
    expect(payload.url ?? '', 'a route template, not an address').toMatch(/^\/[A-Za-z0-9:/_-]*$/);
    for (const secret of extra) expect(body, `no "${secret}"`).not.toContain(secret);
  }
}

/** A published design the guest pages can render, so their events fire. */
const GUEST_DESIGN = {
  rsvpDesignId: 1,
  eventGuid: MOCK_EVENT_GUID,
  eventId: 1,
  version: 1,
  isPublished: true,
  isDraft: false,
  shareToken: null,
  design: {
    blocks: [
      { id: 'hl1', type: 'headline', title: 'Sarah and Tom', subtitle: 'Save the date', align: 'center', accent: 'text-white' },
    ],
    theme: { background: { type: 'color', color: '#0f172a', assetUrl: '' }, accentColor: '#f97316', overlayOpacity: 0.3 },
    layout: { width: 0, maxHeight: 0 },
    flowPreset: 'serene',
    previewModes: ['mobile', 'desktop'],
  },
};

test.describe('Behaviour analytics: Umami off by default', () => {
  test('without a host and website id nothing is sent and no script is added', async ({ page }) => {
    const requests: string[] = [];
    page.on('request', (req) => requests.push(req.url()));
    const sends = await collectUmami(page);

    await gotoAuthenticated(page, '/app/guests');
    await page.locator('button[title="Edit guest"]').first().click();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.waitForTimeout(1500);

    expect(sends).toHaveLength(0);
    // (The dev server serves the module itself as /src/utils/umami.ts; that is not a send.)
    expect(requests.filter((u) => !u.includes('/src/') && /umami|\/api\/send/i.test(u))).toEqual([]);
    expect(await page.locator('script[src*="umami" i], script[data-website-id]').count()).toBe(0);
  });
});

test.describe('Behaviour analytics: Umami on', () => {
  test('page views carry the route template, module and context; the user is identified by GUID', async ({ page }) => {
    await enableUmami(page);
    const sends = await collectUmami(page);

    await gotoAuthenticated(page, '/app/guests');
    await expect.poll(() => umamiPageViews(sends).some((s) => s.payload.url === '/app/guests')).toBe(true);

    // A full page load reports its page view before the session has been
    // restored, so this one may be anonymous; the identify call and the
    // client-side navigation below carry the GUID.
    const view = umamiPageViews(sends).filter((s) => s.payload.url === '/app/guests').at(-1)!;
    expect(view.payload).toMatchObject({ website: UMAMI_WEBSITE_ID, hostname: 'localhost' });
    expect([undefined, MOCK_USER.userGuid]).toContain(view.payload.id);
    expect(view.payload.data).toMatchObject({
      module: 'guests',
      ui_mode: 'planner',
      is_demo: false,
      app_version: `${PACKAGE_VERSION}-dev`,
    });

    // The identify call: the GUID plus role, ui_mode and is_demo, nothing else.
    await expect.poll(() => sends.some((s) => s.type === 'identify')).toBe(true);
    const identify = sends.filter((s) => s.type === 'identify').at(-1)!;
    expect(identify.payload.id).toBe(MOCK_USER.userGuid);
    expect(identify.payload.data).toEqual({ role: MOCK_USER.role, ui_mode: 'planner', is_demo: false });

    // Client-side navigation with an id in the path and a query string: the
    // active event is known by now, so weeks_to_event rides along.
    await clientNavigate(page, `/app/events/${MOCK_EVENT_GUID}/form-fields?eventGuid=${MOCK_EVENT_GUID}`);
    await expect
      .poll(() => umamiPageViews(sends).some((s) => s.payload.url === '/app/events/:id/form-fields'))
      .toBe(true);
    const fields = umamiPageViews(sends).find((s) => s.payload.url === '/app/events/:id/form-fields')!;
    expect(fields.payload.id).toBe(MOCK_USER.userGuid);
    expect(fields.payload.data?.module).toBe('form_fields');
    expect(fields.payload.data?.weeks_to_event).toBe(weeksToEventBucket(MOCK_EVENT.eventDate));
    // The session token from the collector's first answer is sent back.
    expect(fields.headers['x-umami-cache']).toBe('e2e-session-token');

    expectNoUmamiSecrets(sends, [MOCK_EVENT_GUID, MOCK_USER.email]);
    test.info().annotations.push({ type: 'umami-sample', description: fields.body });
  });

  test('a guest invite page is never identified and never sends its token or event id', async ({ page }) => {
    const token = 'guestsecrettoken';
    await enableUmami(page);
    const sends = await collectUmami(page);

    // Signed in first, so there is an identity that could leak onto the guest page.
    await gotoAuthenticated(page, '/app/guests');
    await expect.poll(() => sends.some((s) => s.type === 'identify')).toBe(true);
    await overrideApi(page, (url) => /\/RsvpDesign\/share\//i.test(url), {
      status: 200,
      json: { isSuccess: true, data: GUEST_DESIGN },
    });

    await page.goto(`/rsvp/submit/${token}?event=${MOCK_EVENT_GUID}`);
    // Sends from the previous page can still be in flight, so pick the guest
    // page's by address. Anything sent from it (an identify or a page view
    // included) carries that address.
    const isFromGuestPage = (s: UmamiSend) => (s.payload.url ?? '').startsWith('/rsvp/');
    await expect.poll(() => umamiEvents(sends.filter(isFromGuestPage), 'rsvp_form_viewed').length).toBe(1);
    // The session is restored on this page load too; give a late identify time to show.
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(500);

    const onGuestPage = sends.filter(isFromGuestPage);
    for (const s of onGuestPage) {
      expect(s.type, 'no identify on a guest page').toBe('event');
      expect(s.payload.name, 'no page view on a guest page').toBeTruthy();
      expect(s.payload.id, 'not identified').toBeUndefined();
      expect(s.headers['x-umami-cache'], 'no session token').toBeUndefined();
      expect(s.payload.url).toBe('/rsvp/submit/:token');
    }
    expectNoUmamiSecrets(onGuestPage, [token, MOCK_EVENT_GUID, 'event=', 'Sarah and Tom', MOCK_USER.userGuid]);
    test.info().annotations.push({ type: 'umami-sample', description: onGuestPage[0].body });
  });

  test('signing out clears the identity', async ({ page }) => {
    await enableUmami(page);
    const sends = await collectUmami(page);

    await gotoAuthenticated(page, '/app/guests');
    await expect.poll(() => sends.some((s) => s.type === 'identify')).toBe(true);

    // The sign-in page was visited (and reported) once already, on the way in.
    const loginViewsBefore = umamiPageViews(sends).filter((s) => s.payload.url === '/login').length;
    await page.getByRole('button', { name: 'Logout' }).first().click();
    await page.waitForURL((url) => url.pathname === '/login');
    await expect
      .poll(() => umamiPageViews(sends).filter((s) => s.payload.url === '/login').length)
      .toBe(loginViewsBefore + 1);
    await page.waitForTimeout(500);

    const loginView = umamiPageViews(sends).filter((s) => s.payload.url === '/login').at(-1)!;
    const afterLogout = sends.slice(sends.indexOf(loginView));
    expect(loginView.payload.id).toBeUndefined();
    expect(loginView.headers['x-umami-cache']).toBeUndefined();
    expect(afterLogout.filter((s) => s.type === 'identify')).toEqual([]);
  });

  test('rage_click fires once per burst, with the module and never the element text', async ({ page }) => {
    await enableUmami(page);
    const sends = await collectUmami(page);
    await gotoAuthenticated(page, '/app/guests');

    // A button that does nothing, labelled like a guest, and a stepper button.
    await page.evaluate(() => {
      for (const [id, text] of [['e2e-dead', 'Sarah Lee'], ['e2e-plus', '+']]) {
        const button = document.createElement('button');
        button.id = id;
        button.textContent = text;
        button.style.cssText = 'position:fixed;top:4px;left:4px;z-index:9999';
        if (id === 'e2e-plus') button.style.left = '200px';
        document.body.appendChild(button);
      }
    });

    // Stepper first: rapid clicks there are normal use.
    await page.locator('#e2e-plus').click({ clickCount: 6, delay: 30 });
    // Five quick clicks on the dead button: one burst, one event.
    await page.locator('#e2e-dead').click({ clickCount: 5, delay: 30 });
    await expect.poll(() => umamiEvents(sends, 'rage_click').length).toBe(1);

    // After a quiet second, a new burst is a new event (and the positive control
    // proving the stepper burst above had every chance to be sent).
    await page.waitForTimeout(1200);
    await page.locator('#e2e-dead').click({ clickCount: 3, delay: 30 });
    await expect.poll(() => umamiEvents(sends, 'rage_click').length).toBe(2);
    await page.waitForTimeout(500);
    expect(umamiEvents(sends, 'rage_click')).toHaveLength(2);

    for (const event of umamiEvents(sends, 'rage_click')) {
      expect(event.payload.url).toBe('/app/guests');
      expect(event.payload.id).toBe(MOCK_USER.userGuid);
      expect(event.payload.data).toMatchObject({ module: 'guests', element: 'button' });
      expect(event.body).not.toContain('Sarah');
      expect(event.body).not.toContain('e2e-dead');
    }
  });

  test('form_abandoned fires once when a changed form is closed without saving', async ({ page }) => {
    await enableUmami(page);
    const sends = await collectUmami(page);
    await gotoAuthenticated(page, '/app/guests');

    const editFirstGuest = async () => {
      await page.locator('button[title="Edit guest"]').first().click();
      return page.locator('form').filter({ has: page.getByRole('button', { name: 'Save Changes' }) });
    };

    // 1. Opened, changed, cancelled: abandoned.
    let form = await editFirstGuest();
    await form.locator('input[type="text"]').first().fill('Changed name');
    await form.getByRole('button', { name: 'Cancel' }).click();
    await expect.poll(() => umamiEvents(sends, 'form_abandoned').length).toBe(1);

    // 2. Opened and cancelled without a change: not abandoned.
    form = await editFirstGuest();
    await form.getByRole('button', { name: 'Cancel' }).click();

    // 3. Opened, changed, saved: not abandoned.
    form = await editFirstGuest();
    await form.locator('input[type="text"]').first().fill('Saved name');
    await form.getByRole('button', { name: 'Save Changes' }).click();
    await expect(form).toBeHidden();

    // 4. Positive control: once this one arrives, 2 and 3 would have too.
    form = await editFirstGuest();
    await form.locator('textarea').fill('A note');
    await form.getByRole('button', { name: 'Cancel' }).click();
    await expect.poll(() => umamiEvents(sends, 'form_abandoned').length).toBe(2);
    await page.waitForTimeout(300);

    const abandoned = umamiEvents(sends, 'form_abandoned');
    expect(abandoned).toHaveLength(2);
    for (const event of abandoned) {
      expect(event.payload.data).toMatchObject({ module: 'guests', form: 'guest_form' });
      expect(event.payload.url).toBe('/app/guests');
      expect(event.body).not.toContain('Changed name');
      expect(event.body).not.toContain('A note');
    }
    expectNoUmamiSecrets(sends, [MOCK_EVENT_GUID]);
  });
});
