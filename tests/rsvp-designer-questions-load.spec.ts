/**
 * RSVP Designer V4: the question bank must be read before the canvas opens (R-010).
 *
 * MOCKED. A slow or failed GetQuestions must not hand the host an editable
 * default canvas that a late answer (or a save) then overwrites, and an HTTP 200
 * refusal is a failure, not an empty list. A failed background refresh keeps
 * what is on screen.
 */
import { test, expect, type Page } from '@playwright/test';
import { openDesignerV4 } from './designer-v4-mock';

const CANVAS = (page: Page) => page.locator('[data-tour="designer-canvas"]');
const STATUS = (page: Page) => page.getByTestId('save-status');
const isNarrow = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

function gate() {
  let open!: () => void;
  const promise = new Promise<void>((r) => { open = r; });
  return { promise, open };
}

test.describe('questions slow to load', () => {
  test('the canvas is closed (no edit, preview, save or shortcut) until they arrive, then opens clean', async ({ page }) => {
    const g = gate();
    const s = await openDesignerV4(page, { questionsGate: g.promise }, { wait: false });
    const init = page.getByTestId('designer-initializing');
    await expect(init).toBeVisible();
    await expect(init).toContainText(/Loading your/);

    // Nothing on the canvas can be reached, and the actions are off.
    await expect(page.getByRole('button', { name: 'Preview', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Save draft', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: /Publish & Share/ })).toBeDisabled();
    if (!isNarrow(page)) {
      await page.keyboard.press('Control+s');
      await page.keyboard.press('Control+z');
    }
    expect(s.designPosts).toHaveLength(0);

    g.open();
    await expect(init).toHaveCount(0);
    await expect(STATUS(page)).toContainText(/Draft saved v3/);
    await expect(page.getByRole('button', { name: 'Preview', exact: true })).toBeEnabled();
    expect(s.designPosts).toHaveLength(0);
  });
});

test.describe('questions fail to load', () => {
  test('HTTP 500: error panel with Retry, nothing editable or saved; Retry recovers', async ({ page }) => {
    const s = await openDesignerV4(page, { questionsFail: 2 }, { wait: false });
    const panel = page.getByTestId('questions-load-error');
    await expect(panel).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Save draft', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: /Publish & Share/ })).toBeDisabled();
    expect(s.designPosts).toHaveLength(0);

    await panel.getByRole('button', { name: 'Retry' }).click();
    await expect(panel).toHaveCount(0);
    await expect(STATUS(page)).toContainText(/Draft saved v3/);
    await expect(CANVAS(page).getByText('Dietary preference').first()).toBeVisible();
    expect(s.designPosts).toHaveLength(0);
  });

  test('HTTP 200 with isSuccess:false is a failure, never an empty question list', async ({ page }) => {
    const s = await openDesignerV4(page, { questionsMode: 'refuse' }, { wait: false });
    await expect(page.getByTestId('questions-load-error')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('save-status')).not.toContainText(/Draft saved/);
    expect(s.designPosts).toHaveLength(0);

    s.questionsMode = 'ok';
    await page.getByTestId('questions-load-error').getByRole('button', { name: 'Retry' }).click();
    await expect(STATUS(page)).toContainText(/Draft saved v3/);
  });

  test('a genuinely empty question bank is NOT an error', async ({ page }) => {
    await openDesignerV4(page, { questions: [] });
    await expect(page.getByTestId('questions-load-error')).toHaveCount(0);
    await expect(page.getByTestId('designer-initializing')).toHaveCount(0);
    await expect(STATUS(page)).toContainText(/Draft saved v3/);
  });
});

test.describe('questions refresh fails later', () => {
  test('the list on screen and the host edits stay; a banner offers Retry', async ({ page }) => {
    test.skip(isNarrow(page), 'desktop layout');
    const s = await openDesignerV4(page);
    await CANVAS(page).locator('[data-block-id="tx1"]').click();
    await page.locator('[data-tour="designer-right-panel"] textarea').first().fill('My edit survives');
    await expect(STATUS(page)).toContainText(/Unsaved changes/);

    s.questionsFail = 20;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    const stale = page.getByTestId('questions-stale');
    await expect(stale).toBeVisible({ timeout: 15_000 });
    await expect(CANVAS(page).getByText('My edit survives')).toBeVisible();
    await expect(CANVAS(page).getByText('Dietary preference').first()).toBeVisible();
    await expect(STATUS(page)).toContainText(/Unsaved changes/);
    await expect(page.getByTestId('questions-load-error')).toHaveCount(0);

    s.questionsFail = 0;
    await stale.getByRole('button', { name: 'Retry' }).click();
    await expect(stale).toHaveCount(0);
    await expect(CANVAS(page).getByText('My edit survives')).toBeVisible();
  });
});
