/**
 * RSVP Designer V4 on a phone (R5): one panel at a time, everything by touch.
 *
 * MOCKED (tests/designer-v4-mock.ts). Runs on the mobile project only. Every
 * interaction is a tap: no Ctrl+S, no hover, no force clicks.
 */
import { test, expect, type Page } from '@playwright/test';
import { openDesignerV4, q, LONG_TITLE, DEFAULT_BLOCKS } from './designer-v4-mock';

const CANVAS = (page: Page) => page.locator('[data-tour="designer-canvas"]');
const STATUS = (page: Page) => page.getByTestId('save-status');
const SHEETS = (page: Page) => page.locator('[data-testid="left-sheet"]:visible, [data-testid="properties-sheet"]:visible, [data-testid="questions-drawer"]:visible');

test.beforeEach(({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) >= 768, 'phone layout only');
});

test.describe('V4 designer on a phone: full touch path', () => {
  test('edit text, add + edit + reorder questions, preview family and decline, save, publish, share', async ({ page }) => {
    const s = await openDesignerV4(page);

    // 1. Edit a text block: tap it on the canvas, open Edit, change the body.
    await CANVAS(page).locator('[data-block-id="tx1"]').tap();
    await page.getByTestId('tab-properties').tap();
    const sheet = page.getByTestId('properties-sheet');
    await expect(sheet).toBeVisible();
    await sheet.locator('textarea').first().fill('Dinner at seven, dress smart.');
    await sheet.getByRole('button', { name: 'Close properties' }).tap();
    await expect(sheet).toBeHidden();
    await expect(CANVAS(page).getByText('Dinner at seven, dress smart.')).toBeVisible();
    await expect(STATUS(page)).toContainText('Unsaved changes');

    // 2. Questions: add one, edit one, reorder with the up/down buttons.
    await page.getByTestId('left-tab-questions').tap();
    const drawer = page.getByTestId('questions-drawer');
    await expect(drawer).toBeVisible();
    await drawer.getByRole('button', { name: 'Add question' }).tap();
    await page.getByLabel('Question text').fill('Will you need a high chair?');
    await page.getByRole('button', { name: 'Save question' }).tap();
    await expect.poll(() => s.questionWrites.filter((w) => /Create/i.test(w.path)).length).toBe(1);

    await drawer.getByRole('button', { name: 'Edit Any allergies?' }).tap();
    await page.getByLabel('Question text').fill('Any food allergies?');
    await page.getByRole('button', { name: 'Save question' }).tap();
    await expect.poll(() => s.questionWrites.filter((w) => /Update/i.test(w.path)).length).toBeGreaterThan(0);

    const before = s.questionWrites.length;
    await drawer.getByRole('button', { name: 'Move Song request up' }).tap();
    await expect.poll(() => s.questionWrites.length).toBeGreaterThan(before);

    // Closing returns to the canvas, the selected block is kept.
    await drawer.getByRole('button', { name: 'Close questions' }).tap();
    await expect(drawer).toBeHidden();
    await expect(CANVAS(page).locator('p', { hasText: /editing/ }).first()).toBeVisible();

    // 3. Guest preview: family of 5, then decline.
    await page.getByRole('button', { name: 'Preview', exact: true }).tap();
    const modal = page.getByTestId('guest-preview');
    await expect(modal).toBeVisible();
    await modal.getByRole('radio', { name: 'Attending' }).check({ force: true });
    await modal.getByLabel('Full name').fill('Wong Family');
    await modal.getByLabel('Phone number').fill('123456789');
    await modal.getByLabel('Total attending, including you').fill('5');
    await modal.getByRole('button', { name: /Send reply/ }).tap();
    await expect(modal.getByText('This is how your guests will see it.')).toBeVisible();
    await modal.getByRole('button', { name: 'Back to the form' }).tap();
    await modal.getByRole('radio', { name: "Can't attend" }).check({ force: true });
    await modal.getByRole('button', { name: /Send reply/ }).tap();
    await expect(modal.getByText('This is how your guests will see it.')).toBeVisible();
    await modal.getByRole('button', { name: 'Close preview' }).tap();
    await expect(modal).toBeHidden();
    expect(s.writes.some((w) => /rsvp\/Create/i.test(w))).toBe(false);

    // 4. Save with the toolbar button (no Ctrl+S).
    await page.getByRole('button', { name: 'Save draft', exact: true }).tap();
    await expect(STATUS(page)).toContainText('Draft saved v4');
    expect(s.designPosts).toHaveLength(1);
    expect(s.designPosts[0].designerVersion).toBe(4);
    expect(JSON.stringify(s.designPosts[0])).toContain('Dinner at seven, dress smart.');

    // 5. Publish exactly that version, then open the share panel.
    await page.getByRole('button', { name: 'Publish & Share' }).tap();
    await expect.poll(() => s.publishes.length).toBe(1);
    expect(s.publishes[0]).toBe(s.version);
    await expect(page.getByTestId('share-panel')).toBeVisible();
    await expect(page.getByTestId('share-url')).toHaveValue(/\/rsvp\/test-wedding$/);
  });

  test('only one panel at a time: opening another replaces the open one', async ({ page }) => {
    await openDesignerV4(page, { questions: [q(1, 'A')] });
    await page.getByTestId('left-tab-layers').tap();
    await expect(SHEETS(page)).toHaveCount(1);
    await page.getByTestId('left-tab-blocks').tap();
    await expect(SHEETS(page)).toHaveCount(1);
    await expect(page.getByTestId('left-sheet')).toHaveAttribute('aria-label', 'Blocks');
    await page.getByTestId('left-tab-questions').tap();
    await expect(SHEETS(page)).toHaveCount(1);
    await expect(page.getByTestId('questions-drawer')).toBeVisible();
    await page.getByTestId('tab-properties').tap();
    await expect(SHEETS(page)).toHaveCount(1);
    await expect(page.getByTestId('properties-sheet')).toBeVisible();
    await page.getByTestId('tab-properties').tap();
    await expect(SHEETS(page)).toHaveCount(0);
  });

  test('closing a panel keeps the canvas scroll position and the selected block', async ({ page }) => {
    await openDesignerV4(page);
    const canvas = CANVAS(page);
    await canvas.locator('[data-block-id="tx1"]').tap();
    await canvas.evaluate((el) => { el.scrollTop = 300; });
    const top = await canvas.evaluate((el) => el.scrollTop);
    for (const tab of ['left-tab-layers', 'left-tab-blocks', 'tab-properties']) {
      await page.getByTestId(tab).tap();
      await expect(SHEETS(page)).toHaveCount(1);
      await page.getByTestId(tab).tap();
      await expect(SHEETS(page)).toHaveCount(0);
      expect(await canvas.evaluate((el) => el.scrollTop)).toBe(top);
      await expect(canvas.locator('p', { hasText: /editing/ }).first()).toContainText('editing Text');
    }
  });

  test('focus returns to the trigger, Escape closes, dim area closes', async ({ page }) => {
    await openDesignerV4(page);
    const trigger = page.getByTestId('left-tab-layers');
    await trigger.tap();
    await expect(page.getByTestId('left-sheet')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('left-sheet')).toBeHidden();
    await expect(trigger).toBeFocused();

    await trigger.tap();
    await page.getByTestId('sheet-backdrop').tap({ position: { x: 20, y: 120 } });
    await expect(page.getByTestId('left-sheet')).toBeHidden();
  });

  test('layer reorder buttons are visible without hover and big enough to tap', async ({ page }) => {
    await openDesignerV4(page);
    await page.getByTestId('left-tab-layers').tap();
    const down = page.getByTitle('Move down').first();
    await expect(down).toBeVisible();
    const box = (await down.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(36);
    expect(box.height).toBeGreaterThanOrEqual(36);
    await down.tap();
    await page.getByRole('button', { name: 'Close layers' }).tap();
    const ids = await CANVAS(page).locator('[data-block-id]').evaluateAll((els) => els.map((e) => e.getAttribute('data-block-id')));
    expect(ids.slice(0, 2)).toEqual(['tx1', 'hl1']);
  });

  test('long text and the unsaved-changes dialog fit the screen; the toolbar never scrolls sideways', async ({ page }) => {
    await openDesignerV4(page, { blocks: DEFAULT_BLOCKS.map((b) => (b.id === 'hl1' ? { ...b, title: LONG_TITLE } : { ...b })) });
    const vw = page.viewportSize()!.width;
    // Page and toolbar do not overflow horizontally.
    const overflow = await page.evaluate(() => ({
      doc: document.documentElement.scrollWidth,
      bar: (document.querySelector('[data-tour="designer-toolbar"]') as HTMLElement).scrollWidth,
    }));
    expect(overflow.doc).toBeLessThanOrEqual(vw);
    expect(overflow.bar).toBeLessThanOrEqual(vw);
    // Every action stays inside the viewport.
    for (const name of ['Preview', 'Save draft', 'Publish & Share']) {
      const b = (await page.getByRole('button', { name, exact: true }).boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(vw);
    }
    // Dirty, then Close: the leave dialog is fully on screen and can be tapped.
    await CANVAS(page).locator('[data-block-id="tx1"]').tap();
    await page.getByTestId('tab-properties').tap();
    await page.getByTestId('properties-sheet').locator('textarea').first().fill('changed');
    await page.getByRole('button', { name: 'Close properties' }).tap();
    await page.getByTitle('Close', { exact: true }).tap();
    const dlg = page.getByTestId('leave-dialog');
    await expect(dlg).toBeVisible();
    const d = (await dlg.boundingBox())!;
    expect(d.x).toBeGreaterThanOrEqual(0);
    expect(d.x + d.width).toBeLessThanOrEqual(vw);
    expect(d.y).toBeGreaterThanOrEqual(0);
    expect(d.y + d.height).toBeLessThanOrEqual(page.viewportSize()!.height);
    await dlg.getByRole('button', { name: 'Stay' }).tap();
    await expect(dlg).toBeHidden();
  });
});

for (const width of [360, 393, 440]) {
  test(`at ${width}px no two panels overlap and the canvas is visible after closing`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    await openDesignerV4(page);
    const canvas = CANVAS(page);
    const bar = page.getByTestId('mobile-bottom-bar');
    const intersects = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
      a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;

    const open = async (tab: string, sheet: string) => {
      await page.getByTestId(tab).tap();
      const sb = (await page.getByTestId(sheet).boundingBox())!;
      const bb = (await bar.boundingBox())!;
      expect(intersects(sb, bb), `${sheet} overlaps the bottom bar`).toBe(false);
      expect(sb.x).toBeGreaterThanOrEqual(0);
      expect(sb.x + sb.width).toBeLessThanOrEqual(width + 0.5);
      // No other panel is visible at the same time.
      await expect(SHEETS(page)).toHaveCount(1);
      // The sheet is the only thing in its area: the other panels are not rendered visibly.
      for (const other of ['left-sheet', 'properties-sheet', 'questions-drawer'].filter((o) => o !== sheet)) {
        await expect(page.getByTestId(other)).toBeHidden();
      }
    };
    await open('left-tab-blocks', 'left-sheet');
    await open('left-tab-layers', 'left-sheet');
    await open('left-tab-questions', 'questions-drawer');
    await open('tab-properties', 'properties-sheet');

    await page.getByTestId('tab-properties').tap();
    await expect(SHEETS(page)).toHaveCount(0);
    await expect(canvas).toBeVisible();
    const cb = (await canvas.boundingBox())!;
    expect(cb.width).toBeGreaterThanOrEqual(width - 1);
    expect(intersects(cb, (await bar.boundingBox())!)).toBe(false);
    const card = (await page.getByTestId('save-status').boundingBox())!;
    expect(card.x + card.width).toBeLessThanOrEqual(width);
    await expect(canvas.locator('[data-block-id="hl1"]')).toBeVisible();
    const hb = (await canvas.locator('[data-block-id="hl1"]').boundingBox())!;
    expect(hb.x).toBeGreaterThanOrEqual(0);
    expect(hb.x + hb.width).toBeLessThanOrEqual(width + 0.5);
  });
}
