/**
 * R1: the v4 designer must never offer the guest link as shareable while nothing
 * is published. The API reports publishedVersion on the organiser read:
 *   number = the live version, null = never published, absent = older API (unknown).
 * Since the backend stopped falling back to the newest draft, an unpublished event's
 * link shows "Invitation not found", so sharing it early would send guests nowhere.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { openDesignerV4, designBody, type Srv } from './designer-v4-mock';

type PV = number | null | 'absent';

/** Re-serves the organiser design read with a chosen publishedVersion, then reloads. */
async function withPublishedVersion(page: Page, s: Srv, pv: PV) {
  await page.route('**/__mock_api__/**', async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (req.method() === 'GET' && /\/RsvpDesign\/[^/]+\/design$/i.test(path)) {
      const body: Record<string, unknown> = { ...designBody(s) };
      // Once the host publishes in this test, the live version wins.
      const live = s.live ?? (pv === 'absent' ? undefined : pv);
      if (live !== undefined) body.publishedVersion = live;
      return route.fulfill({ status: 200, json: { isSuccess: true, data: body } });
    }
    return route.fallback();
  });
  await page.reload();
  await expect(page.getByTestId('save-status')).toContainText(/Draft saved v3/, { timeout: 20_000 });
}

const shareButton = (page: Page) => page.locator('button:visible', { hasText: /^(Share|View live)$/ }).first();

test.describe('R1 share panel follows the server publish state (v4)', () => {
  test('never published: no link to copy, a Publish now action instead', async ({ page }) => {
    const s = await openDesignerV4(page);
    await withPublishedVersion(page, s, null);

    await shareButton(page).click();
    const panel = page.getByTestId('share-panel');
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('heading')).toHaveText('Not published yet');
    await expect(page.getByTestId('share-not-published')).toBeVisible();
    await expect(page.getByTestId('share-url')).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Copy link' })).toHaveCount(0);
    await expect(panel.getByRole('link', { name: 'Open live invitation' })).toHaveCount(0);

    // Publishing from the panel publishes for real; the link then appears.
    await panel.getByRole('button', { name: 'Publish now' }).click();
    await expect.poll(() => s.publishes.length, { timeout: 15_000 }).toBe(1);
    await expect(page.getByTestId('share-url')).toHaveValue(/\/rsvp\/test-wedding$/, { timeout: 15_000 });
    await expect(page.getByTestId('share-not-published')).toHaveCount(0);
  });

  test('published v2 with a newer draft: link offered, status says what guests see', async ({ page }) => {
    const s = await openDesignerV4(page);
    await withPublishedVersion(page, s, 2);

    await expect(page.getByTestId('save-status')).toContainText('Live: v2');
    await shareButton(page).click();
    const panel = page.getByTestId('share-panel');
    await expect(panel).toContainText('Guests see version 2 at this link.');
    await expect(page.getByTestId('share-url')).toHaveValue(/\/rsvp\/test-wedding$/);
    await expect(page.getByTestId('share-not-published')).toHaveCount(0);
    expect(s.publishes).toEqual([]);
  });

  test('older API without publishedVersion: link offered with an honest note', async ({ page }) => {
    const s = await openDesignerV4(page);
    await withPublishedVersion(page, s, 'absent');

    await shareButton(page).click();
    const panel = page.getByTestId('share-panel');
    await expect(panel).toContainText('If you have never published, publish first');
    await expect(page.getByTestId('share-url')).toBeVisible();
    expect(s.publishes).toEqual([]);
  });
});
