/**
 * RSVP designer routing: /app/rsvps/designer picks v3 or v4 per event.
 *
 *   designerVersion 4            => /app/rsvps/designer-v4
 *   designerVersion 3 or missing => /app/rsvps/designer-v3 (existing events)
 *   HTTP 404 (confirmed no design) => /app/rsvps/designer-v4 (new event)
 *   anything else that fails to load => error + Retry, NO navigation
 *
 * A v3 event must never be sent to v4 because a request failed.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { gotoAuthenticated, MOCK_DASHBOARD, MOCK_EVENT_GUID } from './helpers';

type Mode = '404' | '500' | 'abort' | '403' | 'v3' | 'v4' | 'missing' | 'envelope-fail';

interface Srv {
  mode: Mode;
  gets: number;
  posts: Array<Record<string, unknown>>;
}

function design(mode: 'v3' | 'v4' | 'missing') {
  return {
    rsvpDesignId: 1,
    eventGuid: MOCK_EVENT_GUID,
    eventId: 1,
    ...(mode === 'v4' ? { designerVersion: 4 } : mode === 'v3' ? { designerVersion: 3 } : {}),
    version: 2,
    isPublished: false,
    isDraft: true,
    shareToken: null,
    lastUpdated: '2026-12-01T10:00:00Z',
    design: {
      blocks: [{ id: 'hl1', type: 'headline', title: 'Hello', subtitle: 'Save the date', align: 'center', accent: 'text-white' }],
      theme: { background: { type: 'color', color: '#0f172a', assetUrl: '' }, accentColor: '#f97316', overlayOpacity: 0.3 },
      layout: { width: 393, maxHeight: 0 },
      flowPreset: 'serene',
      previewModes: ['mobile', 'desktop'],
    },
  };
}

/** Authenticate, then overlay a design GET whose answer follows srv.mode. */
async function setup(page: Page, mode: Mode, start = '/app/events'): Promise<Srv> {
  const srv: Srv = { mode, gets: 0, posts: [] };
  await gotoAuthenticated(page, start);
  await page.route('**/__mock_api__/**', async (route: Route) => {
    const url = route.request().url();
    const method = route.request().method();
    if (/\/RsvpDesign\/[^/]+\/design$/i.test(url) && method === 'GET') {
      srv.gets += 1;
      switch (srv.mode) {
        case '404': return route.fulfill({ status: 404, json: { isSuccess: false, statusCode: 404 } });
        case '500': return route.fulfill({ status: 500, json: { isSuccess: false, message: 'boom' } });
        case '403': return route.fulfill({ status: 403, json: { isSuccess: false } });
        case 'abort': return route.abort('failed');
        case 'envelope-fail':
          return route.fulfill({ status: 200, json: { isSuccess: false, statusCode: 500, message: 'Design store unavailable' } });
        default:
          return route.fulfill({ status: 200, json: { isSuccess: true, data: design(srv.mode) } });
      }
    }
    if (/\/RsvpDesign\/[^/]+\/design$/i.test(url) && method === 'POST') {
      srv.posts.push(JSON.parse(route.request().postData() ?? '{}'));
      return route.fulfill({ status: 200, json: { isSuccess: true, data: { ...design('v4'), version: 3 } } });
    }
    return route.fallback();
  });
  return srv;
}

// The designer title is hidden on narrow screens, so "which designer opened" is checked by presence.
const V3_MARK = (page: Page) => page.getByText('RSVP Designer V3').first();
const V4_MARK = (page: Page) => page.getByText('RSVP Designer V4').first();
const path = (page: Page) => new URL(page.url()).pathname;

test.describe('Designer dispatcher: which designer opens', () => {
  test('confirmed 404 (a new event) opens v4', async ({ page }) => {
    await setup(page, '404');
    await page.goto('/app/rsvps/designer');
    await expect(page).toHaveURL(/\/app\/rsvps\/designer-v4$/);
    await expect(V4_MARK(page)).toBeAttached({ timeout: 15_000 });
  });

  test('designerVersion 3 opens v3', async ({ page }) => {
    await setup(page, 'v3');
    await page.goto('/app/rsvps/designer');
    await expect(page).toHaveURL(/\/app\/rsvps\/designer-v3$/);
    await expect(V3_MARK(page)).toBeAttached({ timeout: 15_000 });
  });

  test('designerVersion missing (existing event, or BE not returning it yet) opens v3', async ({ page }) => {
    await setup(page, 'missing');
    await page.goto('/app/rsvps/designer');
    await expect(page).toHaveURL(/\/app\/rsvps\/designer-v3$/);
    await expect(V3_MARK(page)).toBeAttached({ timeout: 15_000 });
  });

  test('designerVersion 4 opens v4', async ({ page }) => {
    await setup(page, 'v4');
    await page.goto('/app/rsvps/designer');
    await expect(page).toHaveURL(/\/app\/rsvps\/designer-v4$/);
    await expect(V4_MARK(page)).toBeAttached({ timeout: 15_000 });
  });

  test('the query string survives the redirect', async ({ page }) => {
    await setup(page, 'v3');
    await page.goto('/app/rsvps/designer?foo=bar');
    await expect(page).toHaveURL(/\/app\/rsvps\/designer-v3\?foo=bar$/);
  });
});

test.describe('Designer dispatcher: a failed load never routes', () => {
  for (const mode of ['500', 'abort', '403', 'envelope-fail'] as const) {
    test(`${mode}: error with Retry, no navigation, then Retry routes`, async ({ page }) => {
      const srv = await setup(page, mode);
      await page.goto('/app/rsvps/designer');
      const alert = page.getByTestId('designer-dispatch-error');
      await expect(alert).toBeVisible({ timeout: 20_000 });
      await expect(alert.getByRole('button', { name: 'Retry' })).toBeVisible();
      expect(path(page)).toBe('/app/rsvps/designer');
      // Give any wrong redirect time to happen.
      await page.waitForTimeout(500);
      expect(path(page)).toBe('/app/rsvps/designer');
      await expect(V4_MARK(page)).toHaveCount(0);

      // The event turns out to be a v3 event once the server recovers.
      srv.mode = 'v3';
      await alert.getByRole('button', { name: 'Retry' }).click();
      await expect(page).toHaveURL(/\/app\/rsvps\/designer-v3$/);
      await expect(V3_MARK(page)).toBeAttached({ timeout: 15_000 });
    });
  }
});

test.describe('Designer dispatcher: cache reuse and guards', () => {
  test('only one design GET between the dispatcher and the v3 page', async ({ page }) => {
    const srv = await setup(page, 'v3');
    await page.goto('/app/rsvps/designer');
    await expect(V3_MARK(page)).toBeAttached({ timeout: 15_000 });
    await page.waitForLoadState('networkidle');
    expect(srv.gets).toBe(1);
  });

  test('only one design GET between the dispatcher and the v4 page', async ({ page }) => {
    const srv = await setup(page, 'v4');
    await page.goto('/app/rsvps/designer');
    await expect(V4_MARK(page)).toBeAttached({ timeout: 15_000 });
    await page.waitForLoadState('networkidle');
    expect(srv.gets).toBe(1);
  });

  test('opening /designer-v4 directly for a v3 event redirects to v3', async ({ page }) => {
    await setup(page, 'v3');
    await page.goto('/app/rsvps/designer-v4');
    await expect(page).toHaveURL(/\/app\/rsvps\/designer-v3$/);
    await expect(V3_MARK(page)).toBeAttached({ timeout: 15_000 });
  });

  test('opening /designer-v4 directly for a missing-version event redirects to v3', async ({ page }) => {
    await setup(page, 'missing');
    await page.goto('/app/rsvps/designer-v4');
    await expect(page).toHaveURL(/\/app\/rsvps\/designer-v3$/);
  });

  test('opening /designer-v3 directly for a v4 event redirects to v4', async ({ page }) => {
    await setup(page, 'v4');
    await page.goto('/app/rsvps/designer-v3');
    await expect(page).toHaveURL(/\/app\/rsvps\/designer-v4$/);
    await expect(V4_MARK(page)).toBeAttached({ timeout: 15_000 });
  });

  test('a confirmed-404 event opened at /designer-v3 stays in v3 (as before)', async ({ page }) => {
    await setup(page, '404');
    await page.goto('/app/rsvps/designer-v3');
    await expect(V3_MARK(page)).toBeAttached({ timeout: 15_000 });
    expect(path(page)).toBe('/app/rsvps/designer-v3');
  });

  test('a failed load at /designer-v4 never redirects to v3 by guessing', async ({ page }) => {
    const srv = await setup(page, '500');
    await page.goto('/app/rsvps/designer-v4');
    await expect(page.getByTestId('design-load-error')).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(500);
    expect(path(page)).toBe('/app/rsvps/designer-v4');

    // Once the server answers, a v3 event is sent to v3 rather than edited here.
    srv.mode = 'v3';
    await page.getByTestId('design-load-error').getByRole('button', { name: 'Retry' }).click();
    await expect(page).toHaveURL(/\/app\/rsvps\/designer-v3$/);
  });

  test('a v4 save sends designerVersion 4 at the top level', async ({ page }) => {
    const srv = await setup(page, '404');
    await page.goto('/app/rsvps/designer');
    await expect(V4_MARK(page)).toBeAttached({ timeout: 15_000 });
    // The Save draft toolbar button is visible on every width (bottom action row on phones).
    await page.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect.poll(() => srv.posts.length, { timeout: 10_000 }).toBeGreaterThan(0);
    expect(srv.posts[0].designerVersion).toBe(4);
    expect(srv.posts[0]).toHaveProperty('design');
  });
});

test.describe('Designer links go through the dispatcher', () => {
  test('the sidebar link targets /app/rsvps/designer', async ({ page }) => {
    await setup(page, '404');
    const link = page.getByRole('link', { name: /Design RSVP Card/ });
    await expect(link).toHaveAttribute('href', '/app/rsvps/designer');
  });

  test('Home "Create invitation" lands on the designer via the dispatcher', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('uiMode', 'couple'));
    await setup(page, '404', '/app/dashboard');
    await page.route('**/__mock_api__/**', async (route) => {
      if (/\/Dashboard\/Summary\//i.test(route.request().url())) {
        const rsvpStats = { ...MOCK_DASHBOARD.rsvpStats, totalRsvpsReceived: 0, comingCount: 0, notComingCount: 0, pendingCount: 0, totalGuestsConfirmed: 0 };
        const tableStats = { ...MOCK_DASHBOARD.tableStats, assignedGuests: 0, unassignedGuests: 0 };
        return route.fulfill({ status: 200, json: { isSuccess: true, data: { ...MOCK_DASHBOARD, rsvpStats, tableStats } } });
      }
      return route.fallback();
    });
    await page.reload();
    await page.getByRole('button', { name: /Create invitation/ }).click();
    await expect(page).toHaveURL(/\/app\/rsvps\/designer-v4$/);
  });
});
