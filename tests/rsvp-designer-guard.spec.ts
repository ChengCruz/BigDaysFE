/**
 * RSVP Designer V4: the load/save guard (spec 5.1, checks D01, D02, D03).
 *
 * The bug this exists for: a design that FAILED to load (500, offline, 403) was
 * treated like "no design yet", the starter template was seeded, and the next
 * Save wrote it over the real design as a new version.
 *
 * MOCKED: the design endpoint is a fixture. The BE facts it mirrors were read
 * from source: GET .../design returns the LATEST version (draft included),
 * POST .../design always creates version latest+1, and
 * PUT .../design/{v}/publish answers HTTP 200 even when it refuses.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { gotoAuthenticated, serveEventOnNewDesigner, MOCK_EVENT_GUID } from './helpers';

type GetMode = 'ok' | '500' | 'abort' | '403' | '404' | 'envelope-fail';

interface Srv {
  version: number;
  getMode: GetMode;
  /** When false the PUT publish answers 200 + isSuccess:false. */
  publishOk: boolean;
  updatedAt: string;
  withAttendance: boolean;
  posts: number;
  getCalls: number;
  publishes: number[];
}

function design(version: number, withAttendance: boolean, updatedAt: string) {
  const blocks: Array<Record<string, unknown>> = [
    { id: 'hl1', type: 'headline', title: `Server headline v${version}`, subtitle: 'Save the date', align: 'center', accent: 'text-white' },
  ];
  if (withAttendance) {
    blocks.push({ id: 'att1', type: 'attendance', title: 'Will you be attending?', subtitle: '' });
  }
  return {
    rsvpDesignId: 1,
    eventGuid: MOCK_EVENT_GUID,
    eventId: 1,
    designerVersion: 4,
    version,
    isPublished: false,
    isDraft: true,
    shareToken: null,
    lastUpdated: updatedAt,
    design: {
      blocks,
      theme: { background: { type: 'color', color: '#0f172a', assetUrl: '' }, accentColor: '#f97316', overlayOpacity: 0.3 },
      layout: { width: 0, maxHeight: 0 },
      flowPreset: 'serene',
      previewModes: ['mobile', 'desktop'],
    },
  };
}

async function openDesigner(page: Page, init: Partial<Srv> = {}) {
  const srv: Srv = {
    version: 3,
    getMode: 'ok',
    publishOk: true,
    updatedAt: '2026-12-01T10:00:00Z',
    withAttendance: false,
    posts: 0,
    getCalls: 0,
    publishes: [],
    ...init,
  };

  await gotoAuthenticated(page, '/app/events');
  await serveEventOnNewDesigner(page);
  await page.route('**/__mock_api__/**', async (route: Route) => {
    const url = route.request().url();
    const method = route.request().method();
    if (/\/RsvpDesign\/[^/]+\/design$/i.test(url) && method === 'GET') {
      srv.getCalls += 1;
      switch (srv.getMode) {
        case '500': return route.fulfill({ status: 500, json: { isSuccess: false, message: 'boom' } });
        case 'abort': return route.abort('failed');
        case '403': return route.fulfill({ status: 403, json: { isSuccess: false } });
        case '404': return route.fulfill({ status: 404, json: { isSuccess: false, statusCode: 404 } });
        case 'envelope-fail':
          return route.fulfill({ status: 200, json: { isSuccess: false, statusCode: 500, message: 'Design store unavailable' } });
        default:
          return route.fulfill({ status: 200, json: { isSuccess: true, data: design(srv.version, srv.withAttendance, srv.updatedAt) } });
      }
    }
    if (/\/RsvpDesign\/[^/]+\/design$/i.test(url) && method === 'POST') {
      srv.posts += 1;
      srv.version += 1;
      srv.getMode = 'ok';
      return route.fulfill({ status: 200, json: { isSuccess: true, data: design(srv.version, srv.withAttendance, srv.updatedAt) } });
    }
    const pub = url.match(/\/RsvpDesign\/[^/]+\/design\/(\d+)\/publish(?:\?|$)/i);
    if (pub && method === 'PUT') {
      srv.publishes.push(Number(pub[1]));
      return srv.publishOk
        ? route.fulfill({ status: 200, json: { isSuccess: true, data: true } })
        : route.fulfill({ status: 200, json: { isSuccess: false, statusCode: 422, message: 'Nothing to publish', data: false } });
    }
    return route.fallback();
  });
  await page.goto('/app/rsvps/designer-v4');
  return srv;
}

// The visible Save draft button: in the toolbar on wide screens, in the bottom action row on phones.
const SAVE = (page: Page) => page.getByRole('button', { name: 'Save draft', exact: true });
const PUBLISH = (page: Page) => page.getByRole('button', { name: 'Publish & Share' });
const TOOLBAR = (page: Page) => page.locator('[data-tour="designer-toolbar"]');
const ERROR_PANEL = (page: Page) => page.getByTestId('design-load-error');

test.describe('Designer: a design that fails to load is never replaced by the starter', () => {
  for (const [mode, hint] of [
    ['500', /server couldn’t return/i],
    ['abort', /couldn’t reach the server/i],
    ['403', /doesn’t have access/i],
    ['envelope-fail', /server couldn’t return/i],
  ] as const) {
    test(`design GET ${mode}: error panel with Retry, Save and Publish disabled, no write, no starter`, async ({ page }) => {
      const srv = await openDesigner(page, { getMode: mode });
      await expect(ERROR_PANEL(page)).toBeVisible({ timeout: 20_000 });
      await expect(ERROR_PANEL(page)).toContainText(hint);
      await expect(ERROR_PANEL(page).getByRole('button', { name: 'Retry' })).toBeEnabled();
      await expect(SAVE(page)).toBeDisabled();
      await expect(PUBLISH(page)).toBeDisabled();
      await expect(page.locator('body')).not.toContainText('No RSVP design found');

      // Even the Ctrl+S shortcut must not write.
      await page.keyboard.press('Control+s');
      await page.waitForTimeout(500);
      expect(srv.posts).toBe(0);
    });
  }

  test('Retry after a failure loads the real design and re-enables Save', async ({ page }) => {
    const srv = await openDesigner(page, { getMode: '500' });
    await expect(ERROR_PANEL(page)).toBeVisible({ timeout: 20_000 });
    srv.getMode = 'ok';
    await ERROR_PANEL(page).getByRole('button', { name: 'Retry' }).click();
    await expect(ERROR_PANEL(page)).toBeHidden();
    await expect(TOOLBAR(page).getByText(/Draft saved v3/)).toBeVisible();
    await expect(page.locator('body')).toContainText('Server headline v3');
    await expect(SAVE(page)).toBeEnabled();
    expect(srv.posts).toBe(0);
  });

  test('a confirmed 404 is the ONLY case that seeds the starter, and a first save then works', async ({ page }) => {
    const srv = await openDesigner(page, { getMode: '404' });
    await expect(page.locator('text=No RSVP design found')).toBeVisible({ timeout: 15_000 });
    await expect(ERROR_PANEL(page)).toHaveCount(0);
    await expect(SAVE(page)).toBeEnabled();
    // Server still has nothing, so the conflict check passes and exactly one POST goes out.
    srv.version = 0;
    await SAVE(page).click();
    await expect(TOOLBAR(page).getByText(/Draft saved v1/)).toBeVisible({ timeout: 10_000 });
    expect(srv.posts).toBe(1);
  });
});

test.describe('Designer: measure both sides before saving', () => {
  test('server moved v3 -> v4: dialog shows both sides, nothing is posted until a choice', async ({ page }) => {
    const srv = await openDesigner(page);
    await expect(TOOLBAR(page).getByText(/Draft saved v3/)).toBeVisible({ timeout: 15_000 });

    srv.version = 4; // saved from another tab
    srv.updatedAt = '2026-12-02T08:30:00Z';
    await SAVE(page).click();

    const dialog = page.getByTestId('design-conflict');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Version 4');
    await expect(dialog).toContainText('Based on version 3');
    await expect(dialog).toContainText('Your unsaved changes');
    await expect(dialog.getByRole('button', { name: 'Reload server version' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeVisible();
    expect(srv.posts).toBe(0);

    // Cancel changes nothing and still writes nothing.
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    expect(srv.posts).toBe(0);
    // Cancel keeps the local editor exactly as it was (still based on v3, not silently reloaded).
    await page.waitForTimeout(1500);
    await expect(page.locator('body')).toContainText('Server headline v3');
    await expect(page.locator('body')).not.toContainText('Server headline v4');

    // Try again, then explicitly overwrite: exactly one POST, and the base moves to the new version.
    await SAVE(page).click();
    await page.getByTestId('design-conflict').getByRole('button', { name: 'Save mine as new version' }).click();
    await expect(TOOLBAR(page).getByText(/Draft saved v5/)).toBeVisible({ timeout: 10_000 });
    expect(srv.posts).toBe(1);

    // Having just saved v5, a second save is NOT a conflict.
    await SAVE(page).click();
    await expect(TOOLBAR(page).getByText(/Draft saved v6/)).toBeVisible({ timeout: 10_000 });
    expect(srv.posts).toBe(2);
  });

  test('"Reload server version" discards local edits and loads the server copy without writing', async ({ page }) => {
    const srv = await openDesigner(page);
    await expect(page.locator('body')).toContainText('Server headline v3', { timeout: 15_000 });
    srv.version = 4;
    await SAVE(page).click();
    await page.getByTestId('design-conflict').getByRole('button', { name: 'Reload server version' }).click();
    await expect(page.getByTestId('design-conflict')).toBeHidden();
    await expect(page.locator('body')).toContainText('Server headline v4');
    await expect(TOOLBAR(page).getByText(/Draft saved v4/)).toBeVisible();
    expect(srv.posts).toBe(0);
  });

  test('a design that appeared after we seeded a starter is a conflict too', async ({ page }) => {
    const srv = await openDesigner(page, { getMode: '404' });
    await expect(page.locator('text=No RSVP design found')).toBeVisible({ timeout: 15_000 });
    srv.getMode = 'ok';
    srv.version = 2;
    // That notice is a toast over the top-bar Save button (top-right toaster) and
    // does not time out while hovered: move the pointer off and let it close.
    await page.mouse.move(5, 700);
    await expect(page.getByRole('status').filter({ hasText: 'No RSVP design found' })).toBeHidden({ timeout: 10_000 });
    await SAVE(page).click();
    const dialog = page.getByTestId('design-conflict');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Started from a new design');
    await expect(dialog).toContainText('Version 2');
    expect(srv.posts).toBe(0);
  });

  test('if the freshness check itself fails, nothing is saved', async ({ page }) => {
    const srv = await openDesigner(page);
    await expect(TOOLBAR(page).getByText(/Draft saved v3/)).toBeVisible({ timeout: 15_000 });
    srv.getMode = '500';
    await SAVE(page).click();
    await expect(page.getByText(/nothing was saved/i)).toBeVisible();
    expect(srv.posts).toBe(0);
  });
});

test.describe('Designer: publish is checked, and retry only re-publishes', () => {
  test('HTTP 200 + isSuccess:false => "Publish failed"; Retry re-publishes the same version, no new save', async ({ page }) => {
    const srv = await openDesigner(page, { publishOk: false });
    await expect(TOOLBAR(page).getByText(/Draft saved v3/)).toBeVisible({ timeout: 15_000 });

    await PUBLISH(page).click();
    const banner = page.getByTestId('publish-failed');
    await expect(banner).toBeVisible({ timeout: 10_000 });
    await expect(banner).toContainText('Draft v4 saved. Publish failed.');
    await expect(banner).toContainText('Nothing to publish');
    expect(srv.posts).toBe(1);
    expect(srv.publishes).toEqual([4]);
    // Not shown as published.
    await expect(TOOLBAR(page).getByText(/^Published/)).toHaveCount(0);

    srv.publishOk = true;
    await banner.getByRole('button', { name: 'Retry publish' }).click();
    await expect(banner).toBeHidden({ timeout: 10_000 });
    expect(srv.posts).toBe(1); // still one save
    expect(srv.publishes).toEqual([4, 4]); // same version, twice
    await expect(TOOLBAR(page).getByText(/Published v4/)).toBeVisible();
  });
});

test.describe('Designer: attendance preview matches the public form', () => {
  test('shows exactly Attending and Can’t attend (no Yes / No / Maybe)', async ({ page }) => {
    await openDesigner(page, { withAttendance: true });
    await expect(page.getByText('Will you be attending?').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Attending', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Can’t attend', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Maybe', { exact: true })).toHaveCount(0);
  });
});

test.describe('designer toasts stay clear of the top bar', () => {
  test('a toast opens below the top bar and never covers Save draft or Publish & Share, even while hovered', async ({ page }) => {
    await openDesigner(page, { getMode: '404' });
    const toastEl = page.getByRole('status').filter({ hasText: 'No RSVP design found' });
    await expect(toastEl).toBeVisible({ timeout: 15_000 });
    await toastEl.hover();
    const t = (await toastEl.boundingBox())!;
    const bar = (await TOOLBAR(page).boundingBox())!;
    expect(t.y).toBeGreaterThanOrEqual(bar.y + bar.height);
    for (const b of [SAVE(page), PUBLISH(page)]) {
      if (!(await b.isVisible())) continue;
      const r = (await b.boundingBox())!;
      const overlap = t.x < r.x + r.width && r.x < t.x + t.width && t.y < r.y + r.height && r.y < t.y + t.height;
      expect(overlap).toBe(false);
      // Clickable while the toast is still showing.
      await expect(b).toBeEnabled();
    }
    await SAVE(page).click({ trial: true });
  });

  test('other pages keep the usual top-right offset once the designer is closed', async ({ page }) => {
    await openDesigner(page);
    await expect(TOOLBAR(page)).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--toast-top'))).toBe('64px');
    await page.evaluate(() => { window.history.pushState({}, '', '/app/rsvps'); window.dispatchEvent(new PopStateEvent('popstate')); });
    await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--toast-top'))).toBe('');
  });
});
