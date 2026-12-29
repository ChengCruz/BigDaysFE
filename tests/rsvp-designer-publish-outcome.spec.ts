/**
 * RSVP Designer V4: a publish failure says what is actually known (R-009).
 *
 * Explicit refusal (isSuccess false, or data false) => "not published".
 * Unknown outcome (network error, 5xx, an unreadable reply) => "couldn't confirm",
 * because the publish may have landed; Retry re-reads the server first.
 * MOCKED: no remote is touched.
 */
import { test, expect, type Page } from '@playwright/test';
import { openDesignerV4, type Srv } from './designer-v4-mock';

const BANNER = (page: Page) => page.getByTestId('publish-failed');
const DETAIL = (page: Page) => page.getByTestId('publish-failed-detail');
const PUBLISH = (page: Page) => page.getByRole('button', { name: /Publish & Share/ }).or(
  page.getByTestId('mobile-bottom-bar').getByRole('button', { name: /Publish/ }));

async function publish(page: Page) {
  await PUBLISH(page).first().click();
  await expect(BANNER(page)).toBeVisible();
}

const NOT_UPDATED = /Your guest page was not updated by this publish/;
const UNKNOWN = /couldn’t confirm the publish/;

test.describe('R-009: refused vs unknown publish outcome', () => {
  test('envelope isSuccess:false: says it was not published', async ({ page }) => {
    const s = await openDesignerV4(page, { publishMode: 'refuse' });
    await publish(page);
    await expect(DETAIL(page)).toContainText('Nothing to publish.');
    await expect(DETAIL(page)).toContainText(NOT_UPDATED);
    await expect(BANNER(page)).toContainText('Publish failed.');
    expect(s.publishes).toHaveLength(1);
  });

  test('data:false: says it was not published', async ({ page }) => {
    await openDesignerV4(page, { publishMode: 'false' });
    await publish(page);
    await expect(DETAIL(page)).toContainText(NOT_UPDATED);
  });

  test('network error: says it could not be confirmed, never "not updated"', async ({ page }) => {
    const s = await openDesignerV4(page);
    await page.route('**/design/*/publish?designerVersion=4', (route) => route.abort('connectionreset'));
    await publish(page);
    await expect(DETAIL(page)).toContainText(UNKNOWN);
    await expect(DETAIL(page)).not.toContainText(NOT_UPDATED);
    await expect(BANNER(page)).toContainText('Publish not confirmed.');
    expect(s.publishes).toHaveLength(0);
  });

  test('HTTP 500: says it could not be confirmed', async ({ page }) => {
    await openDesignerV4(page);
    await page.route('**/design/*/publish?designerVersion=4', (route) => route.fulfill({ status: 500, json: { isSuccess: false, message: 'boom' } }));
    await publish(page);
    await expect(DETAIL(page)).toContainText(UNKNOWN);
    await expect(DETAIL(page)).not.toContainText(NOT_UPDATED);
  });

  test('an empty 200 reply: says it could not be confirmed', async ({ page }) => {
    await openDesignerV4(page, { publishMode: 'empty' });
    await publish(page);
    await expect(DETAIL(page)).toContainText(UNKNOWN);
  });

  test('unknown outcome, then Retry re-reads the server first and finds it already live', async ({ page }) => {
    const s: Srv = await openDesignerV4(page);
    let gets = 0;
    page.on('request', (r) => { if (r.method() === 'GET' && /RsvpDesign\/[^/]+\/design$/i.test(new URL(r.url()).pathname)) gets += 1; });
    // The publish lands on the server, but the reply is lost.
    await page.route('**/design/*/publish?designerVersion=4', async (route) => {
      const v = Number(new URL(route.request().url()).pathname.match(/design\/(\d+)\/publish/)?.[1]);
      s.live = v;
      await route.abort('connectionreset');
    });
    await publish(page);
    await expect(DETAIL(page)).toContainText(UNKNOWN);
    const before = gets;
    await BANNER(page).getByRole('button', { name: 'Retry publish' }).click();
    await expect(page.getByText(/is already published/).first()).toBeVisible();
    expect(gets).toBeGreaterThan(before);
    await expect(BANNER(page)).toHaveCount(0);
  });
});
