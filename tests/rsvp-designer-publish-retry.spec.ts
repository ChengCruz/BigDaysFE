/**
 * RSVP Designer V4: publish state with no design, and publish retry (R-009),
 * plus the call-site checks that a save / publish really was confirmed (R-003).
 *
 * MOCKED. The server fixture records every design POST and publish PUT.
 */
import { test, expect, type Page } from '@playwright/test';
import { openDesignerV4 } from './designer-v4-mock';

const CANVAS = (page: Page) => page.locator('[data-tour="designer-canvas"]');
const STATUS = (page: Page) => page.getByTestId('save-status');
const isNarrow = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;
const SHARE = (page: Page) => page.getByRole('button', { name: /^(Share|View live)$/ });
const PUBLISH = (page: Page) => page.getByRole('button', { name: /Publish & Share/ });

async function editBody(page: Page, value: string) {
  if (isNarrow(page)) {
    await CANVAS(page).locator('[data-block-id="tx1"]').click();
    await page.getByTestId('tab-properties').click();
    const sheet = page.getByTestId('properties-sheet');
    await sheet.locator('textarea').first().fill(value);
    await sheet.getByRole('button', { name: 'Close properties' }).click();
  } else {
    await CANVAS(page).locator('[data-block-id="tx1"]').click();
    await page.locator('[data-tour="designer-right-panel"] textarea').first().fill(value);
  }
}

test.describe('R-009a: an event with a slug but no design yet', () => {
  test('before the first save the share panel says "not published", with no link to copy or open', async ({ page }) => {
    const s = await openDesignerV4(page, { noDesign: true, version: 0 });
    // The "No RSVP design found" toast sits over the toolbar for a few seconds.
    await expect(page.getByText('No RSVP design found')).toBeHidden({ timeout: 15_000 });
    await SHARE(page).click();
    const panel = page.getByTestId('share-panel');
    await expect(panel.getByTestId('share-not-published')).toBeVisible();
    await expect(panel.getByTestId('share-url')).toHaveCount(0);
    await expect(panel.getByRole('link', { name: 'Open live invitation' })).toHaveCount(0);
    await expect(panel).toContainText('Not published yet');
    expect(s.designPosts).toHaveLength(0);
  });

  test('after the first draft is saved (still unpublished) it stays "not published"', async ({ page }) => {
    const s = await openDesignerV4(page, { noDesign: true, version: 0 });
    // The "No RSVP design found" toast sits over the toolbar for a few seconds.
    await expect(page.getByText('No RSVP design found')).toBeHidden({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(STATUS(page)).toContainText(/Draft saved v1/);
    expect(s.designPosts).toHaveLength(1);
    // A toast can sit over the toolbar; dispatch the click instead of waiting it out.
    await SHARE(page).dispatchEvent('click');
    await expect(page.getByTestId('share-not-published')).toBeVisible();
    await expect(page.getByTestId('share-url')).toHaveCount(0);
  });

  test('"Publish now" from that panel publishes the first version once and then shows the link', async ({ page }) => {
    const s = await openDesignerV4(page, { noDesign: true, version: 0 });
    // The "No RSVP design found" toast sits over the toolbar for a few seconds.
    await expect(page.getByText('No RSVP design found')).toBeHidden({ timeout: 15_000 });
    await SHARE(page).click();
    await page.getByRole('button', { name: 'Publish now' }).click();
    await expect.poll(() => s.publishes).toEqual([1]);
    await expect(page.getByTestId('share-url')).toBeVisible();
  });

  test('an older API that returns a design without publishedVersion stays "unknown" (link offered)', async ({ page }) => {
    await openDesignerV4(page);
    await SHARE(page).click();
    await expect(page.getByTestId('share-not-published')).toHaveCount(0);
    await expect(page.getByTestId('share-url')).toBeVisible();
  });
});

test.describe('R-009b: Retry publish re-reads the server first', () => {
  test('retry after a refusal: the normal path publishes the same version again, with no new save', async ({ page }) => {
    const s = await openDesignerV4(page, { publishMode: 'refuse' });
    await editBody(page, 'Version five');
    await PUBLISH(page).click();
    const banner = page.getByTestId('publish-failed');
    await expect(banner).toContainText('Draft v4 saved. Publish failed.');
    expect(s.publishes).toEqual([4]);

    s.publishMode = 'ok';
    await banner.getByRole('button', { name: 'Retry publish' }).click();
    await expect(banner).toBeHidden();
    expect(s.designPosts).toHaveLength(1);
    expect(s.publishes).toEqual([4, 4]);
    await expect(STATUS(page)).toContainText(/Published v4/);
  });

  test('another tab published a NEWER version meanwhile: Retry shows a conflict and publishes nothing', async ({ page }) => {
    const s = await openDesignerV4(page, { publishMode: 'refuse' });
    await editBody(page, 'Version four');
    await PUBLISH(page).click();
    const banner = page.getByTestId('publish-failed');
    await expect(banner).toBeVisible();
    expect(s.publishes).toEqual([4]);

    // B saved v6 and published it.
    s.version = 6;
    s.live = 6;
    s.publishMode = 'ok';
    await banner.getByRole('button', { name: 'Retry publish' }).click();
    const dialog = page.getByTestId('design-conflict');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Version 4 was not published');
    await expect(dialog).toContainText('Version 6');
    expect(s.publishes).toEqual([4]); // nothing was sent: no silent rollback to v4
    expect(s.live).toBe(6);

    // Cancel keeps the failure banner and still does not publish.
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(banner).toBeVisible();
    expect(s.publishes).toEqual([4]);

    // Loading the server's version resolves it.
    await banner.getByRole('button', { name: 'Retry publish' }).click();
    await page.getByTestId('design-conflict').getByRole('button', { name: 'Reload server version' }).click();
    await expect(banner).toBeHidden();
    await expect(STATUS(page)).toContainText(/Published v6/);
    expect(s.publishes).toEqual([4]);
  });

  test('the same version is already live (the first answer was lost): Retry confirms it and sends nothing', async ({ page }) => {
    const s = await openDesignerV4(page, { publishMode: 'refuse' });
    await editBody(page, 'Version four');
    await PUBLISH(page).click();
    const banner = page.getByTestId('publish-failed');
    await expect(banner).toBeVisible();

    s.live = 4; // it did land after all
    await banner.getByRole('button', { name: 'Retry publish' }).click();
    await expect(banner).toBeHidden();
    await expect(STATUS(page)).toContainText(/Published v4/);
    expect(s.publishes).toEqual([4]);
    expect(s.designPosts).toHaveLength(1);
  });

  test('"Save mine as new version" from a retry conflict saves and publishes the new top version once', async ({ page }) => {
    const s = await openDesignerV4(page, { publishMode: 'refuse' });
    await editBody(page, 'Version four');
    await PUBLISH(page).click();
    const banner = page.getByTestId('publish-failed');
    await expect(banner).toBeVisible();
    s.version = 6;
    s.live = 6;
    s.publishMode = 'ok';
    await banner.getByRole('button', { name: 'Retry publish' }).click();
    await page.getByTestId('design-conflict').getByRole('button', { name: 'Save mine as new version' }).click();
    await expect.poll(() => s.publishes).toEqual([4, 7]);
    expect(s.designPosts).toHaveLength(2);
  });
});

test.describe('R-003 call site: nothing is confirmed without a real success answer', () => {
  test('publish answering 200 with data:false is a failure, not a publish', async ({ page }) => {
    const s = await openDesignerV4(page, { publishMode: 'false' });
    await editBody(page, 'Edit');
    await PUBLISH(page).click();
    await expect(page.getByTestId('publish-failed')).toBeVisible();
    await expect(STATUS(page)).not.toContainText(/^Published/);
    await expect(page.getByTestId('share-panel')).toHaveCount(0);
    expect(s.live).toBeNull();
  });

  test('publish answering 200 with an empty body is a failure, not a publish', async ({ page }) => {
    await openDesignerV4(page, { publishMode: 'empty' });
    await editBody(page, 'Edit');
    await PUBLISH(page).click();
    await expect(page.getByTestId('publish-failed')).toBeVisible();
    await expect(page.getByTestId('share-panel')).toHaveCount(0);
  });

  test('a save with a refusal that carries a version, or a version of 0, never starts a publish', async ({ page }) => {
    const s = await openDesignerV4(page, { saveMode: 'refuse' });
    await editBody(page, 'Edit');
    await PUBLISH(page).click();
    await expect.poll(() => s.designPosts.length).toBe(1);
    await expect(STATUS(page)).toContainText(/Unsaved changes/);
    expect(s.publishes).toHaveLength(0);

    s.saveMode = 'badVersion';
    // The refusal toast sits over the toolbar: dispatch the click instead of waiting it out.
    await PUBLISH(page).dispatchEvent('click');
    await expect.poll(() => s.designPosts.length).toBe(2);
    await expect(STATUS(page)).toContainText(/Unsaved changes/);
    expect(s.publishes).toHaveLength(0);
  });
});
