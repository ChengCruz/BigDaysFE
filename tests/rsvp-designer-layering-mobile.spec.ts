/**
 * RSVP Designer V4 on a 360 / 375 px phone: Share, Publish and the conflict
 * dialog sit above everything, and taps never reach the controls underneath (R-012).
 *
 * MOCKED. Touch only (taps, hit tests). Runs on the mobile (touch) project.
 */
import { test, expect, type Page } from '@playwright/test';
import { openDesignerV4 } from './designer-v4-mock';

const BAR = (page: Page) => page.getByTestId('mobile-bottom-bar');
const BAR_BTN = (page: Page, name: string | RegExp) => BAR(page).getByRole('button', { name, exact: typeof name === 'string' });

test.beforeEach(() => {
  test.skip(test.info().project.name !== 'mobile', 'touch project only');
});

for (const width of [360, 375]) {
  test.describe(`${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 740 });
    });

    /** True when the element on top at the centre of `target` is inside `container`. */
    async function topAt(page: Page, target: ReturnType<typeof BAR_BTN>, container: string) {
      const box = await target.boundingBox();
      expect(box).not.toBeNull();
      const x = box!.x + box!.width / 2;
      const y = box!.y + box!.height / 2;
      const inside = await page.evaluate(([cx, cy, sel]) => {
        const el = document.elementFromPoint(cx as number, cy as number);
        return !!el?.closest(sel as string);
      }, [x, y, container] as const);
      return { inside, x, y };
    }

    async function openQuestionDraft(page: Page, text: string) {
      await page.getByTestId('left-tab-questions').tap();
      const drawer = page.getByTestId('questions-drawer');
      await drawer.getByRole('button', { name: 'Add question' }).tap();
      await page.getByLabel('Question text').fill(text);
      return drawer;
    }

    test('first Share with a question drawer open: share covers the bar, a tap on Publish does not publish, the draft stays', async ({ page }) => {
      const s = await openDesignerV4(page, { noDesign: true, version: 0 });
      await expect(page.getByText('No RSVP design found')).toBeHidden({ timeout: 15_000 });
      await openQuestionDraft(page, 'Draft stays');

      await BAR_BTN(page, 'Share').tap();
      const panel = page.getByTestId('share-panel');
      await expect(panel).toBeVisible();
      await expect(panel.getByTestId('share-not-published')).toBeVisible();

      // The bottom bar's Publish is covered by the share overlay, not on top of it.
      const publish = BAR_BTN(page, 'Publish & Share');
      const hit = await topAt(page, publish, '[data-testid="share-panel"], .z-\\[90\\]');
      expect(hit.inside).toBe(true);
      await page.touchscreen.tap(hit.x, hit.y);
      expect(s.designPosts).toHaveLength(0);
      expect(s.publishes).toHaveLength(0);
      // That tap landed on the backdrop: it only closed the panel.
      await expect(panel).toHaveCount(0);
      await expect(page.getByLabel('Question text')).toHaveValue('Draft stays');
      expect(s.questionWrites).toHaveLength(0);
    });

    test('Publish now from the share panel publishes once even on a double tap, and keeps the question draft', async ({ page }) => {
      const s = await openDesignerV4(page, { noDesign: true, version: 0 });
      await expect(page.getByText('No RSVP design found')).toBeHidden({ timeout: 15_000 });
      await openQuestionDraft(page, 'Draft stays');
      await BAR_BTN(page, 'Share').tap();
      const now = page.getByRole('button', { name: 'Publish now' });
      await expect(now).toBeVisible();
      const box = (await now.boundingBox())!;
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.touchscreen.tap(x, y);
      await page.touchscreen.tap(x, y);
      await expect.poll(() => s.publishes.length).toBe(1);
      await page.waitForTimeout(400);
      expect(s.publishes).toEqual([1]);
      expect(s.designPosts).toHaveLength(1);
      await expect(page.getByTestId('share-panel')).toBeVisible();
      await expect(page.getByTestId('share-url')).toBeVisible();
      await page.getByRole('button', { name: 'Close share panel' }).tap();
      await expect(page.getByLabel('Question text')).toHaveValue('Draft stays');
    });

    test('conflict dialog: taps on Save draft / Publish underneath do nothing; Cancel returns; Save mine publishes once', async ({ page }) => {
      const s = await openDesignerV4(page);
      await openQuestionDraft(page, 'Draft stays');
      s.version = 9; // another tab saved
      await BAR_BTN(page, 'Publish & Share').tap();
      const dialog = page.getByTestId('design-conflict');
      await expect(dialog).toBeVisible();

      for (const name of ['Save draft', 'Publish & Share'] as const) {
        const hit = await topAt(page, BAR_BTN(page, name), '[data-testid="design-conflict"], .z-\\[90\\]');
        expect(hit.inside).toBe(true);
        await page.touchscreen.tap(hit.x, hit.y);
      }
      await expect(dialog).toBeVisible();
      expect(s.designPosts).toHaveLength(0);
      expect(s.publishes).toHaveLength(0);

      await dialog.getByRole('button', { name: 'Cancel' }).tap();
      await expect(dialog).toBeHidden();
      expect(s.designPosts).toHaveLength(0);
      await expect(page.getByLabel('Question text')).toHaveValue('Draft stays');

      await BAR_BTN(page, 'Publish & Share').tap();
      await page.getByTestId('design-conflict').getByRole('button', { name: 'Save mine as new version' }).tap();
      await expect.poll(() => s.publishes).toEqual([10]);
      expect(s.designPosts).toHaveLength(1);
      await expect(page.getByLabel('Question text')).toHaveValue('Draft stays');
      expect(s.questionWrites).toHaveLength(0);
    });

    test('publish refused, then Retry by touch: the same version is published again, once, with no second save', async ({ page }) => {
      const s = await openDesignerV4(page, { publishMode: 'refuse' });
      await openQuestionDraft(page, 'Draft stays');
      await BAR_BTN(page, 'Publish & Share').tap();
      const banner = page.getByTestId('publish-failed');
      await expect(banner).toBeVisible();
      expect(s.publishes).toEqual([3 + 1]);

      s.publishMode = 'ok';
      const retry = banner.getByRole('button', { name: 'Retry publish' });
      const box = (await retry.boundingBox())!;
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await expect.poll(() => s.publishes.length).toBe(2);
      await page.waitForTimeout(300);
      expect(s.publishes).toEqual([4, 4]);
      expect(s.designPosts).toHaveLength(1);
      await expect(page.getByTestId('share-panel')).toBeVisible();
      await page.getByRole('button', { name: 'Close share panel' }).tap();
      await expect(page.getByLabel('Question text')).toHaveValue('Draft stays');
    });
  });
}
