/**
 * RSVP Designer V4: nothing can be changed before first initialisation (R-010).
 *
 * MOCKED. GetQuestions is held open, so the design is read but the questions are
 * not: the canvas is only a placeholder and must neither take keys or clicks nor
 * leave anything dirty behind once loading ends.
 */
import { test, expect, type Page } from '@playwright/test';
import { openDesignerV4 } from './designer-v4-mock';

const STATUS = (page: Page) => page.getByTestId('save-status');
const CANVAS = (page: Page) => page.locator('[data-tour="designer-canvas"]');
const widthGroup = (page: Page) => page.getByRole('group', { name: 'Preview device width' });

function gate() {
  let open!: () => void;
  const promise = new Promise<void>((r) => { open = r; });
  return { promise, open };
}

test.describe('R-010: the editor is locked until questions and design are loaded', () => {
  test('keys and width buttons do nothing while loading; afterwards: clean, empty undo stack, same width', async ({ page }) => {
    test.skip((page.viewportSize()?.width ?? 0) < 768, 'width buttons are in the desktop top bar');
    const g = gate();
    const s = await openDesignerV4(page, { questionsGate: g.promise }, { wait: false });
    await expect(page.getByTestId('designer-initializing')).toBeVisible();

    const pressedBefore = await widthGroup(page).getByRole('button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-pressed')));
    const buttons = widthGroup(page).getByRole('button');
    const n = await buttons.count();
    for (let i = 0; i < n; i++) {
      await expect(buttons.nth(i)).toBeDisabled();
      await buttons.nth(i).click({ force: true });
    }
    // Undo, redo and the write controls are off too.
    await expect(page.getByTitle('Undo (Ctrl+Z)')).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Save draft', exact: true })).toBeDisabled();

    // The underlying editor takes no focus at all.
    const inertCount = await page.evaluate(() => document.querySelectorAll('[inert]').length);
    expect(inertCount).toBeGreaterThan(0);
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Delete');
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+s');
    const focusInEditor = await page.evaluate(() => !!document.activeElement?.closest('[data-tour="designer-canvas"], [data-tour="designer-left-panel"], [data-tour="designer-right-panel"]'));
    expect(focusInEditor).toBe(false);
    expect(s.designPosts).toHaveLength(0);

    g.open();
    await expect(STATUS(page)).toContainText(/Draft saved v3/, { timeout: 20_000 });
    await expect(page.getByTestId('designer-initializing')).toHaveCount(0);
    await expect(STATUS(page)).not.toContainText('Unsaved changes');
    await expect(page.getByTitle('Undo (Ctrl+Z)')).toBeDisabled();
    await expect(page.getByTitle('Redo (Ctrl+Y)')).toBeDisabled();
    const pressedAfter = await widthGroup(page).getByRole('button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-pressed')));
    expect(pressedAfter).toEqual(pressedBefore);
    await expect(CANVAS(page).locator('[data-block-id]')).toHaveCount(5);
    expect(s.designPosts).toHaveLength(0);
  });

  test('on a phone the same load leaves the editor inert, then clean', async ({ page }) => {
    test.skip((page.viewportSize()?.width ?? 0) >= 768, 'phone layout only');
    const g = gate();
    const s = await openDesignerV4(page, { questionsGate: g.promise }, { wait: false });
    await expect(page.getByTestId('designer-initializing')).toBeVisible();
    await expect(page.getByTitle('Undo (Ctrl+Z)')).toBeDisabled();
    await expect(page.getByTestId('mobile-bottom-bar')).toHaveAttribute('inert', '');
    g.open();
    await expect(STATUS(page)).toContainText(/Draft saved v3/, { timeout: 20_000 });
    await expect(STATUS(page)).not.toContainText('Unsaved changes');
    await expect(page.getByTitle('Undo (Ctrl+Z)')).toBeDisabled();
    expect(s.designPosts).toHaveLength(0);
  });

  test('a failed question load shows only the error with Retry, and Retry still works', async ({ page }) => {
    const s = await openDesignerV4(page, { questionsFail: 3 }, { wait: false });
    const err = page.getByTestId('questions-load-error');
    await expect(err).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTitle('Undo (Ctrl+Z)')).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Publish & Share' }).or(page.getByTestId('mobile-bottom-bar').getByRole('button', { name: /Publish/ }))).toBeDisabled();
    s.questionsFail = 0;
    await err.getByRole('button', { name: 'Retry' }).click();
    await expect(STATUS(page)).toContainText(/Draft saved v3/, { timeout: 20_000 });
    await expect(STATUS(page)).not.toContainText('Unsaved changes');
    expect(s.designPosts).toHaveLength(0);
  });
});

// R-010 (round 4): the first question read failed, and the browser went offline
// before the automatic retry. TanStack then PARKS the query: isLoading false, no
// data, no error. That must not count as loaded.
test.describe('R-010: question bank parked while offline', () => {
  async function failThenOffline(page: Page, fails: number) {
    const gets: string[] = [];
    page.on('request', (r) => { if (/\/question\/GetQuestions\//i.test(r.url())) gets.push(r.url()); });
    const firstFail = page.waitForResponse((r) => /\/question\/GetQuestions\//i.test(r.url()) && r.status() === 500);
    const s = await openDesignerV4(page, { questionsFail: fails }, { wait: false });
    await firstFail;
    // Offline before the one automatic retry (about 1 s later) can run.
    await page.context().setOffline(true);
    const parked = page.getByTestId('questions-offline');
    await expect(parked).toBeVisible({ timeout: 10_000 });
    return { s, gets, parked };
  }

  async function assertLocked(page: Page, s: { designPosts: unknown[] }) {
    await expect(page.getByTitle('Undo (Ctrl+Z)')).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Publish & Share' }).or(page.getByTestId('mobile-bottom-bar').getByRole('button', { name: /Publish/ }))).toBeDisabled();
    await expect(STATUS(page)).not.toContainText(/Draft saved v3/);
    await page.keyboard.press('Control+s');
    await page.keyboard.press('Delete');
    expect(s.designPosts).toHaveLength(0);
    const focusInEditor = await page.evaluate(() => !!document.activeElement?.closest('[data-tour="designer-canvas"], [data-tour="designer-left-panel"], [data-tour="designer-right-panel"]'));
    expect(focusInEditor).toBe(false);
  }

  test('parked: stays locked (no edit, save, preview); reconnect then initialises once, clean', async ({ page }) => {
    const { s, gets, parked } = await failThenOffline(page, 1);
    await assertLocked(page, s);
    await page.waitForTimeout(2_500);
    await expect(parked).toBeVisible();
    expect(gets).toHaveLength(1);

    await page.context().setOffline(false);
    await expect(STATUS(page)).toContainText(/Draft saved v3/, { timeout: 20_000 });
    await expect(page.getByTestId('questions-offline')).toHaveCount(0);
    await expect(page.getByTestId('designer-initializing')).toHaveCount(0);
    await expect(STATUS(page)).not.toContainText('Unsaved changes');
    await expect(page.getByTitle('Undo (Ctrl+Z)')).toBeDisabled();
    expect(gets).toHaveLength(2);
    expect(s.designPosts).toHaveLength(0);
  });

  test('parked, then the read after reconnecting fails too: the error with Retry, and Retry recovers', async ({ page }) => {
    const { s, parked } = await failThenOffline(page, 2);
    await assertLocked(page, s);
    await page.context().setOffline(false);
    await expect(parked).toHaveCount(0, { timeout: 10_000 });
    const err = page.getByTestId('questions-load-error');
    await expect(err).toBeVisible({ timeout: 20_000 });
    await assertLocked(page, s);
    await err.getByRole('button', { name: 'Retry' }).click();
    await expect(STATUS(page)).toContainText(/Draft saved v3/, { timeout: 20_000 });
    await expect(STATUS(page)).not.toContainText('Unsaved changes');
    await expect(page.getByTitle('Undo (Ctrl+Z)')).toBeDisabled();
    expect(s.designPosts).toHaveLength(0);
  });
});
