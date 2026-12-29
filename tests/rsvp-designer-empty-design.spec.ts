/**
 * RSVP Designer V4: a design with no blocks is never saved or published (R-011).
 *
 * The public pages answer an empty design with "not found", so the designer
 * refuses it everywhere (Save, Ctrl+S, Publish & Share, leave-dialog save) and
 * its preview shows that same outcome instead of an automatic form.
 * MOCKED: no remote is touched.
 */
import { test, expect, type Page } from '@playwright/test';
import { openDesignerV4 } from './designer-v4-mock';

const CANVAS = (page: Page) => page.locator('[data-tour="designer-canvas"]');
const STATUS = (page: Page) => page.getByTestId('save-status');
const EMPTY = (page: Page) => page.getByTestId('empty-design');

test.beforeEach(({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 768, 'Delete key path (desktop layout)');
});

async function deleteAllBlocks(page: Page) {
  for (let i = 0; i < 12; i++) {
    const first = CANVAS(page).locator('[data-block-id]').first();
    if ((await CANVAS(page).locator('[data-block-id]').count()) === 0) break;
    await first.click();
    await page.keyboard.press('Delete');
  }
  await expect(CANVAS(page).locator('[data-block-id]')).toHaveCount(0);
  await expect(EMPTY(page)).toBeVisible();
}

/** A hovered toast never times out and covers the top bar: wait for it to go. */
async function settleToasts(page: Page) {
  await page.mouse.move(5, 700);
  await expect(page.getByRole('status').filter({ hasText: /Nothing was saved/ })).toBeHidden({ timeout: 10_000 });
}

test.describe('R-011: an empty design cannot be saved or published', () => {
  test('Ctrl+S, the Save button, Publish & Share and the leave dialog all refuse: no POST, no publish', async ({ page }) => {
    const s = await openDesignerV4(page, { live: 3 });
    await deleteAllBlocks(page);
    await expect(EMPTY(page)).toContainText('can’t be saved or published');

    await page.locator('body').click({ position: { x: 5, y: 700 } });
    await page.keyboard.press('Control+s');
    await expect(page.getByText(/Nothing was saved. The invitation has no blocks/).first()).toBeVisible();
    await settleToasts(page);

    await page.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(page.getByText(/Nothing was saved. The invitation has no blocks/).first()).toBeVisible();
    await settleToasts(page);

    await page.getByRole('button', { name: /Publish & Share/ }).click();
    await expect(page.getByText(/Nothing was saved. The invitation has no blocks/).first()).toBeVisible();
    await expect(page.getByTestId('share-panel')).toHaveCount(0);
    await settleToasts(page);

    // Leave dialog: "Save draft and leave" is refused and the host stays.
    await page.getByTitle('Close', { exact: true }).click();
    const dialog = page.getByTestId('leave-dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Save draft and leave' }).click();
    await expect(page.getByText(/Nothing was saved. The invitation has no blocks/).first()).toBeVisible();
    await expect(page).toHaveURL(/designer-v4/);

    expect(s.designPosts).toHaveLength(0);
    expect(s.publishes).toHaveLength(0);
    expect(s.writes.filter((w) => /RsvpDesign/i.test(w))).toHaveLength(0);
  });

  test('Preview shows what guests would get (nothing), not an automatic form', async ({ page }) => {
    await openDesignerV4(page);
    await deleteAllBlocks(page);
    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    const modal = page.getByTestId('guest-preview');
    await expect(modal.getByTestId('guest-preview-empty')).toContainText('Nothing to show');
    await expect(modal.getByTestId('guest-preview-auto-rsvp')).toHaveCount(0);
    await expect(modal.getByRole('radio')).toHaveCount(0);
    await expect(modal.getByLabel('Full name')).toHaveCount(0);
  });

  test('"Add the RSVP form back" restores a valid design; it saves, publishes and reopens fine', async ({ page }) => {
    const s = await openDesignerV4(page);
    await deleteAllBlocks(page);
    await EMPTY(page).getByRole('button', { name: 'Add the RSVP form back' }).click();
    await expect(EMPTY(page)).toHaveCount(0);
    await expect(CANVAS(page).locator('[data-block-id]')).not.toHaveCount(0);
    // The starter blocks: headline, RSVP details, submit. The RSVP section is back.
    await expect(CANVAS(page).locator('[data-block-id]')).toHaveCount(3);
    await expect(page.getByTestId('no-rsvp-publish-block')).toHaveCount(0);
    // Restoring is an ordinary edit: nothing was written yet, and it can be undone.
    expect(s.designPosts).toHaveLength(0);
    await expect(STATUS(page)).toContainText(/Unsaved changes/);

    await page.getByRole('button', { name: /Publish & Share/ }).click();
    await expect.poll(() => s.designPosts.length).toBe(1);
    await expect.poll(() => s.publishes.length).toBe(1);
    expect((s.designPosts[0] as { design: { blocks: unknown[] } }).design.blocks.length).toBeGreaterThan(0);

    // Reopen: the saved design loads, with its blocks.
    await page.reload();
    await expect(STATUS(page)).toContainText(/Published v|Draft saved v/, { timeout: 20_000 });
    await expect(CANVAS(page).locator('[data-block-id]').first()).toBeVisible();
    await expect(EMPTY(page)).toHaveCount(0);
  });

  test('the canvas empty state offers the same recovery, and Undo of the delete also fixes it', async ({ page }) => {
    const s = await openDesignerV4(page);
    await deleteAllBlocks(page);
    await page.getByTestId('canvas-restore-starter-blocks').click();
    await expect(EMPTY(page)).toHaveCount(0);
    await page.getByTitle('Undo (Ctrl+Z)').click();
    await expect(EMPTY(page)).toBeVisible();
    await page.getByTitle('Undo (Ctrl+Z)').click();
    await expect(EMPTY(page)).toHaveCount(0);
    expect(s.designPosts).toHaveLength(0);
  });
});
