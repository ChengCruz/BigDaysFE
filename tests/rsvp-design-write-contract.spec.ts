/**
 * R-003 (design side): Save draft and Publish only count as done on a positive
 * server confirmation.
 *   save    = success envelope (isSuccess true, no failing statusCode/errorCode)
 *             AND data.version a positive integer
 *   publish = success envelope AND data === true
 * Anything else (empty body, {}, [], HTML, a refusal that carries a version,
 * data=false) is shown as a failure: no "saved"/"published" state, no publish
 * call after a failed save. Mocked only; no real backend is touched.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { openDesignerV4, designBody, type Srv } from './designer-v4-mock';

type Reply = { json?: unknown; body?: string; contentType?: string };
const fulfil = (route: Route, r: Reply) =>
  route.fulfill(
    r.json !== undefined
      ? { status: 200, json: r.json }
      : { status: 200, contentType: r.contentType ?? 'text/html', body: r.body ?? '' },
  );

const PUBLISH = (page: Page) => page.getByRole('button', { name: 'Publish & Share' });

async function open(page: Page, save?: (s: Srv) => Reply | null, publish?: Reply) {
  const s = await openDesignerV4(page);
  const counts = { posts: 0, publishes: 0 };
  await page.route('**/__mock_api__/**', async (route: Route) => {
    const req = route.request();
    const url = req.url();
    if (/\/RsvpDesign\/[^/]+\/design$/i.test(url) && req.method() === 'POST') {
      counts.posts += 1;
      const r = save?.(s);
      if (r) return fulfil(route, r);
    }
    if (/\/RsvpDesign\/[^/]+\/design\/\d+\/publish(?:\?|$)/i.test(url) && req.method() === 'PUT') {
      counts.publishes += 1;
      if (publish) return fulfil(route, publish);
    }
    return route.fallback();
  });
  return { s, counts };
}

const SAVE_REPLIES: [string, (s: Srv) => Reply, RegExp][] = [
  ['an empty object', () => ({ json: {} }), /Save not confirmed/],
  ['an array', () => ({ json: [] }), /Save not confirmed/],
  ['an HTML page', () => ({ body: '<html>gateway</html>' }), /Save not confirmed/],
  ['a success envelope with no version', () => ({ json: { isSuccess: true, data: {} } }), /Save not confirmed/],
  ['a success envelope with version 0', (s) => ({ json: { isSuccess: true, data: { ...designBody(s), version: 0 } } }), /Save not confirmed/],
  ['a success envelope with a fractional version', (s) => ({ json: { isSuccess: true, data: { ...designBody(s), version: 4.5 } } }), /Save not confirmed/],
  [
    'a business refusal that carries a version',
    (s) => ({ json: { isSuccess: false, statusCode: 422, message: 'Design is locked', data: { ...designBody(s), version: 9 } } }),
    /Design is locked/,
  ],
];

test.describe('Save draft needs a success envelope and a positive integer version', () => {
  for (const [label, reply, msg] of SAVE_REPLIES) {
    test(`${label}: failure shown, no publish follows`, async ({ page }) => {
      const { counts } = await open(page, (s) => reply(s));
      await PUBLISH(page).click();
      await expect(page.getByText(msg).first()).toBeVisible({ timeout: 10_000 });
      await page.waitForTimeout(400);
      expect(counts.posts).toBe(1);
      expect(counts.publishes).toBe(0);
      await expect(page.getByTestId('save-status')).not.toContainText(/Draft saved v(9|0|4\.5)/);
    });
  }

  test('a normal save then publish still completes', async ({ page }) => {
    const { counts } = await open(page);
    await PUBLISH(page).click();
    await expect(page.getByTestId('save-status')).toContainText(/Published v4/, { timeout: 15_000 });
    expect(counts).toEqual({ posts: 1, publishes: 1 });
  });
});

const PUBLISH_REPLIES: [string, Reply][] = [
  ['an empty object', { json: {} }],
  ['an array', { json: [] }],
  ['an HTML page', { body: '<html>gateway</html>' }],
  ['a success envelope with data=false', { json: { isSuccess: true, statusCode: 200, data: false } }],
  ['a success envelope without data', { json: { isSuccess: true, statusCode: 200 } }],
  ['a success envelope with data="true"', { json: { isSuccess: true, statusCode: 200, data: 'true' } }],
];

test.describe('Publish needs a success envelope whose data is true', () => {
  for (const [label, reply] of PUBLISH_REPLIES) {
    test(`${label}: shown as a failed publish, never as published`, async ({ page }) => {
      const { counts } = await open(page, undefined, reply);
      await PUBLISH(page).click();
      const banner = page.getByTestId('publish-failed');
      await expect(banner).toBeVisible({ timeout: 10_000 });
      // R-009: an explicit data:false is the server saying "not published" (refused);
      // every reply that cannot be read is an unknown outcome ("not confirmed").
      await expect(banner).toContainText(label.includes('data=false') ? /Publish failed/ : /Publish not confirmed/);
      expect(counts).toEqual({ posts: 1, publishes: 1 });
      await expect(page.getByTestId('save-status')).not.toContainText(/^Published/);
      await expect(page.getByText(/Published v/)).toHaveCount(0);
    });
  }
});
