/**
 * RSVP Designer V4: deleting the RSVP section is not silent (R-011).
 *
 * MOCKED. The guest page (Public renderer, not edited here) puts an automatic
 * form back when a design has no RSVP section. The designer must say so on the
 * canvas and in Preview, offer a fix, and keep legacy designs working.
 */
import { test, expect, type Page } from '@playwright/test';
import { openDesignerV4, DEFAULT_BLOCKS } from './designer-v4-mock';

const CANVAS = (page: Page) => page.locator('[data-tour="designer-canvas"]');
const BANNER = (page: Page) => page.getByTestId('no-rsvp-publish-block');

test.beforeEach(({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 768, 'Delete key path (desktop layout)');
});

async function deleteRsvpSection(page: Page) {
  await CANVAS(page).locator('[data-block-id="gd1"]').click();
  await page.keyboard.press('Delete');
  await expect(CANVAS(page).locator('[data-block-id="gd1"]')).toHaveCount(0);
}

test.describe('RSVP section removed', () => {
  test('delete: a banner explains what guests will see; Undo makes it go away', async ({ page }) => {
    await openDesignerV4(page);
    await expect(BANNER(page)).toHaveCount(0);
    await deleteRsvpSection(page);
    await expect(BANNER(page)).toBeVisible();
    await expect(BANNER(page)).toContainText('automatic form');

    await page.getByTitle('Undo (Ctrl+Z)').click();
    await expect(BANNER(page)).toHaveCount(0);
    await expect(CANVAS(page).locator('[data-block-id="gd1"]')).toHaveCount(1);
  });

  test('Preview shows exactly the automatic form guests get, and says so', async ({ page }) => {
    await openDesignerV4(page);
    await deleteRsvpSection(page);
    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    const modal = page.getByTestId('guest-preview');
    await expect(modal.getByTestId('guest-preview-auto-rsvp')).toBeVisible();
    await modal.getByRole('radio', { name: 'Attending' }).check({ force: true });
    await expect(modal.getByLabel('Full name')).toBeVisible();
    await expect(modal.getByLabel('Phone number')).toBeVisible();
    await expect(modal.getByText('Dietary preference').first()).toBeVisible();
    await modal.getByRole('button', { name: 'Close preview' }).click();

    // With the section back, Preview carries no such note.
    await page.getByTestId('restore-rsvp-section').click();
    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    await expect(page.getByTestId('guest-preview-auto-rsvp')).toHaveCount(0);
  });

  test('"Restore RSVP section" adds exactly one section, is undoable, and writes nothing', async ({ page }) => {
    const s = await openDesignerV4(page);
    await deleteRsvpSection(page);
    await page.getByTestId('restore-rsvp-section').click();
    await expect(BANNER(page)).toHaveCount(0);
    await expect(CANVAS(page).locator('[data-block-id]').filter({ hasText: 'Guest Information' })).toHaveCount(1);
    expect(s.designPosts).toHaveLength(0);
    await page.getByTitle('Undo (Ctrl+Z)').click();
    await expect(BANNER(page)).toBeVisible();
  });

  test('legacy design without an RSVP section: opens clean, warns, and can still publish', async ({ page }) => {
    const legacy = DEFAULT_BLOCKS.filter((b) => b.type !== 'guestDetails' && b.type !== 'cta');
    const s = await openDesignerV4(page, { blocks: legacy });
    await expect(BANNER(page)).toBeVisible();
    await expect(page.getByTestId('save-status')).not.toContainText('Unsaved changes');
    expect(s.designPosts).toHaveLength(0);
    await page.getByRole('button', { name: /Publish & Share/ }).click();
    await expect.poll(() => s.publishes).toEqual([4]);
  });
});
