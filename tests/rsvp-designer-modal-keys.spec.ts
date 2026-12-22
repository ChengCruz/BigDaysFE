/**
 * RSVP Designer V4: editor shortcuts stand down while a modal is open (R-007).
 *
 * MOCKED. With a block selected and Preview / Share / the conflict dialog open,
 * Delete, Backspace, Ctrl+S and Escape must not touch the design underneath:
 * zero remote writes, the same blocks, an unchanged undo stack, selection and
 * focus restored when the modal closes. Desktop layout (keyboard).
 */
import { test, expect, type Page } from '@playwright/test';
import { openDesignerV4, type Srv } from './designer-v4-mock';

const CANVAS = (page: Page) => page.locator('[data-tour="designer-canvas"]');
const UNDO = (page: Page) => page.getByTitle('Undo (Ctrl+Z)');
const STATUS = (page: Page) => page.getByTestId('save-status');

test.beforeEach(({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 768, 'keyboard shortcuts: desktop layout');
});

async function pressEditorKeys(page: Page) {
  for (const k of ['Delete', 'Backspace', 'Control+s', 'Control+d', 'Control+z']) await page.keyboard.press(k);
}

async function expectUntouched(page: Page, s: Srv) {
  await expect(CANVAS(page).locator('[data-block-id]')).toHaveCount(5);
  await expect(UNDO(page)).toBeDisabled();
  expect(s.designPosts).toHaveLength(0);
  // (token refreshes are the mock session's own noise, not design or question writes)
  expect(s.writes.filter((w) => !/\/User\//.test(w))).toHaveLength(0);
}

test.describe('shortcuts are suspended behind modals', () => {
  test('Preview: Delete, Backspace, Ctrl+S, Esc leave the selected block, saves and undo stack alone', async ({ page }) => {
    const s = await openDesignerV4(page);
    await CANVAS(page).locator('[data-block-id="tx1"]').click();
    await expect(CANVAS(page).getByText(/editing/).first()).toContainText('Text');

    const previewBtn = page.getByRole('button', { name: 'Preview', exact: true });
    await previewBtn.click();
    const modal = page.getByTestId('guest-preview');
    await expect(modal).toBeVisible();
    await expect(modal.getByRole('button', { name: 'Close preview' })).toBeFocused();

    for (const k of ['Delete', 'Backspace', 'Control+s', 'Control+d', 'Control+z']) await page.keyboard.press(k);
    await expectUntouched(page, s);

    // Escape closes the preview (its own behaviour) and does NOT deselect.
    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
    await expect(CANVAS(page).getByText(/editing/).first()).toContainText('Text');
    await expectUntouched(page, s);
    await expect(previewBtn).toBeFocused();

    // After it closes the editor listens again.
    await CANVAS(page).locator('[data-block-id="tx1"]').click();
    await page.keyboard.press('Delete');
    await expect(CANVAS(page).locator('[data-block-id]')).toHaveCount(4);
  });

  test('Share panel: the same keys do nothing underneath, Esc closes it and keeps the selection', async ({ page }) => {
    const s = await openDesignerV4(page);
    await CANVAS(page).locator('[data-block-id="tx1"]').click();
    const shareBtn = page.getByRole('button', { name: 'Share', exact: true });
    await shareBtn.click();
    await expect(page.getByTestId('share-panel')).toBeVisible();

    await pressEditorKeys(page);
    await expectUntouched(page, s);

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('share-panel')).toHaveCount(0);
    await expect(CANVAS(page).getByText(/editing/).first()).toContainText('Text');
    await expectUntouched(page, s);
    await expect(shareBtn).toBeFocused();
  });

  test('conflict dialog: the keys do nothing underneath, Cancel returns focus to Save', async ({ page }) => {
    const s = await openDesignerV4(page);
    await CANVAS(page).locator('[data-block-id="tx1"]').click();
    // Someone else saved a newer version.
    s.version = 9;
    const save = page.getByRole('button', { name: 'Save draft', exact: true });
    await save.click();
    const dialog = page.getByTestId('design-conflict');
    await expect(dialog).toBeVisible();

    await pressEditorKeys(page);
    await expect(CANVAS(page).locator('[data-block-id]')).toHaveCount(5);
    await expect(UNDO(page)).toBeDisabled();
    expect(s.designPosts).toHaveLength(0);

    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    await expect(CANVAS(page).getByText(/editing/).first()).toContainText('Text');
    await expect(save).toBeFocused();
    expect(s.designPosts).toHaveLength(0);
    await expect(STATUS(page)).not.toContainText('Saving');
  });

  test('the controls underneath cannot be reached while a modal is open', async ({ page }) => {
    await openDesignerV4(page);
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    await expect(page.getByTestId('share-panel')).toBeVisible();
    // The toolbar is inert: it takes neither clicks nor Tab focus.
    await expect(page.locator('[data-tour="designer-toolbar"]')).toHaveAttribute('inert', '');
    await expect(page.locator('[data-tour="designer-canvas"]').locator('xpath=ancestor::div[@inert]')).toHaveCount(1);
  });
});
