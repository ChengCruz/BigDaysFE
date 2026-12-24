/**
 * RSVP Designer V4: saving while uploads run, and local pictures (R-004, R-005).
 *
 * MOCKED (tests/designer-v4-mock.ts): no remote is touched. Media/Upload is held
 * open with a gate so the host can keep editing while a save is mid-upload.
 */
import { test, expect, type Page } from '@playwright/test';
import { openDesignerV4, type Srv } from './designer-v4-mock';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const pic = (name: string) => ({ name, mimeType: 'image/png', buffer: PNG });

const STATUS = (page: Page) => page.getByTestId('save-status');
const CANVAS = (page: Page) => page.locator('[data-tour="designer-canvas"]');
const SAVE = (page: Page) => page.getByRole('button', { name: 'Save draft', exact: true });
const isNarrow = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

/** A gate the test opens by hand. */
function gate() {
  let open!: () => void;
  const promise = new Promise<void>((r) => { open = r; });
  return { promise, open };
}

/** Adds an image block from the Presets "Upload image" picker (the block is created and selected). */
async function addImageBlock(page: Page, name = 'a.png') {
  await page.locator('[data-tour="designer-left-panel"] input[type=file]').first().setInputFiles(pic(name));
  await expect(CANVAS(page).locator('img[src^="blob:"]').first()).toBeVisible();
}

/** Edits the body of the text block `tx1` (works on a desktop layout and on a phone). */
async function editTextBody(page: Page, value: string) {
  if (isNarrow(page)) {
    await CANVAS(page).locator('[data-block-id="tx1"]').tap();
    await page.getByTestId('tab-properties').tap();
    const sheet = page.getByTestId('properties-sheet');
    await sheet.locator('textarea').first().fill(value);
    await sheet.getByRole('button', { name: 'Close properties' }).tap();
  } else {
    await CANVAS(page).locator('[data-block-id="tx1"]').click();
    await page.locator('[data-tour="designer-right-panel"] textarea').first().fill(value);
  }
  await expect(CANVAS(page).getByText(value)).toBeVisible();
}

const postedBodies = (s: Srv) => s.designPosts.map((p) => JSON.stringify(p));

async function clearPictureCache(page: Page) {
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const req = indexedDB.open('rsvp-design-cache');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction('images', 'readwrite');
      tx.objectStore('images').clear();
      tx.oncomplete = () => { db.close(); resolve(); };
    };
  }));
}

test.describe('R-004: a save with uploads in flight never overwrites newer edits', () => {
  test('slow upload, then the host edits text: the edit is kept and still unsaved', async ({ page }) => {
    const g = gate();
    const s = await openDesignerV4(page, { mediaGate: g.promise });
    await addImageBlock(page);
    await SAVE(page).tap().catch(() => SAVE(page).click());
    await expect.poll(() => s.uploads).toBe(1);

    await editTextBody(page, 'NEW TEXT WHILE UPLOADING');
    g.open();
    await expect.poll(() => s.designPosts.length).toBe(1);
    await expect(STATUS(page)).toContainText(/Unsaved changes/);

    // The post carried the picture's uploaded address and the OLD text.
    const first = postedBodies(s)[0];
    expect(first).toContain('https://cdn.test/up-1.webp');
    expect(first).not.toContain('NEW TEXT WHILE UPLOADING');
    // The screen kept the new text, and the picture shows its uploaded address.
    await expect(CANVAS(page).getByText('NEW TEXT WHILE UPLOADING')).toBeVisible();
    await expect(CANVAS(page).locator('img[src="https://cdn.test/up-1.webp"]').first()).toBeVisible();

    // Saving again sends the new text, and only then is it clean.
    await SAVE(page).tap().catch(() => SAVE(page).click());
    await expect.poll(() => s.designPosts.length).toBe(2);
    expect(postedBodies(s)[1]).toContain('NEW TEXT WHILE UPLOADING');
    await expect(STATUS(page)).toContainText(/Draft saved v5/);
    expect(s.uploads).toBe(1);
  });

  test('slow upload, then the host deletes the uploading block: it is not revived', async ({ page }) => {
    test.skip(isNarrow(page), 'Delete key path (desktop layout)');
    const g = gate();
    const s = await openDesignerV4(page, { mediaGate: g.promise });
    await addImageBlock(page);
    const imageBlock = CANVAS(page).locator('[data-block-id]').nth(5);
    await SAVE(page).click();
    await expect.poll(() => s.uploads).toBe(1);

    await page.keyboard.press('Delete');
    await expect(CANVAS(page).locator('[data-block-id]')).toHaveCount(5);
    g.open();
    await expect.poll(() => s.designPosts.length).toBe(1);
    // Still five blocks, still unsaved: the deleted block did not come back.
    await expect(CANVAS(page).locator('[data-block-id]')).toHaveCount(5);
    await expect(imageBlock).toHaveCount(0);
    await expect(STATUS(page)).toContainText(/Unsaved changes/);
  });

  test('slow background upload, then a different background is chosen: the newer one wins', async ({ page }) => {
    test.skip(isNarrow(page), 'page settings panel (desktop layout)');
    const g = gate();
    const s = await openDesignerV4(page);
    await page.locator('[data-tour="designer-right-panel"]').getByRole('button', { name: 'Page', exact: true }).click();
    await page.locator('[data-tour="designer-right-panel"]').getByRole('button', { name: /^image$/i }).click();
    const file = page.locator('[data-tour="designer-right-panel"] input[type=file]');
    await file.setInputFiles(pic('bg1.png'));
    await expect(page.getByText('✓ Image attached')).toBeVisible();
    s.mediaGate = g.promise;
    await SAVE(page).click();
    await expect.poll(() => s.uploads).toBe(1);

    // Wait until bg2 is really the page background (it is resized and cached
    // first), so the upload of bg1 finishes AFTER the newer choice.
    const bgBefore = await CANVAS(page).locator('div.bg-cover').first().getAttribute('style');
    await file.setInputFiles(pic('bg2.png'));
    await expect.poll(() => CANVAS(page).locator('div.bg-cover').first().getAttribute('style')).not.toBe(bgBefore);
    g.open();
    await expect.poll(() => s.designPosts.length).toBe(1);
    const bgNow = await CANVAS(page).locator('div.bg-cover').first().getAttribute('style');
    expect(bgNow ?? '').toContain('blob:');
    await expect(STATUS(page)).toContainText(/Unsaved changes/);
  });

  test('repeated Ctrl+S while a save is uploading runs one save, one upload', async ({ page }) => {
    test.skip(isNarrow(page), 'keyboard shortcut (desktop layout)');
    const g = gate();
    const s = await openDesignerV4(page, { mediaGate: g.promise });
    await addImageBlock(page);
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Control+s');
    await page.keyboard.press('Control+s');
    await page.keyboard.press('Control+s');
    await expect.poll(() => s.uploads).toBe(1);
    g.open();
    await expect.poll(() => s.designPosts.length).toBe(1);
    await page.waitForTimeout(500);
    expect(s.designPosts).toHaveLength(1);
    expect(s.uploads).toBe(1);
    await expect(STATUS(page)).toContainText(/Draft saved v4/);
  });
});

test.describe('R-005: local pictures are kept, or the save is refused', () => {
  test('a picture whose stored copy is gone blocks Save and Publish, and names it', async ({ page }) => {
    test.skip(isNarrow(page), 'desktop layout');
    const s = await openDesignerV4(page);
    await addImageBlock(page, 'honeymoon.png');
    await clearPictureCache(page);

    await SAVE(page).click();
    const problem = page.getByTestId('asset-problem');
    await expect(problem).toBeVisible();
    await expect(problem).toContainText('Image block');
    await expect(problem).toContainText('honeymoon.png');
    await expect(problem).toContainText('Nothing was saved');
    expect(s.designPosts).toHaveLength(0);
    expect(s.uploads).toBe(0);
    await expect(STATUS(page)).toContainText(/Unsaved changes/);

    // Publish & Share is blocked by the same check: no save, no publish.
    // (The "Nothing was saved" toast sits over the top bar until it times out.)
    // A hovered toast never times out, so move the pointer off it first.
    await page.mouse.move(5, 700);
    await expect(page.getByRole('status').filter({ hasText: 'A picture needs to be chosen again' })).toBeHidden({ timeout: 10_000 });
    await page.getByRole('button', { name: /Publish & Share/ }).click();
    await expect(problem).toBeVisible();
    expect(s.designPosts).toHaveLength(0);
    expect(s.publishes).toHaveLength(0);
    await expect(page.getByTestId('share-panel')).toHaveCount(0);

    // "Show me" selects the block to fix.
    await problem.getByRole('button', { name: 'Show me' }).click();
    await expect(CANVAS(page).getByText(/editing/).first()).toContainText('Image');
  });

  test('a missing block background (cover) picture blocks the save', async ({ page }) => {
    test.skip(isNarrow(page), 'desktop layout');
    const s = await openDesignerV4(page);
    // Cover: a background picture on the headline block.
    await CANVAS(page).locator('[data-block-id="hl1"]').click();
    await page.locator('[data-tour="designer-right-panel"]').getByText('Section background').click();
    await page.locator('[data-tour="designer-right-panel"] input[type=file][multiple]').first().setInputFiles(pic('cover.png'));
    await expect(STATUS(page)).toContainText(/Unsaved changes/);
    await clearPictureCache(page);
    await SAVE(page).click();
    await expect(page.getByTestId('asset-problem')).toContainText('Headline');
    await expect(page.getByTestId('asset-problem')).toContainText('cover.png');
    expect(s.designPosts).toHaveLength(0);
  });

  test('a missing page background picture blocks the save', async ({ page }) => {
    test.skip(isNarrow(page), 'desktop layout');
    const s = await openDesignerV4(page);
    await page.locator('[data-tour="designer-right-panel"]').getByRole('button', { name: 'Page', exact: true }).click();
    await page.locator('[data-tour="designer-right-panel"]').getByRole('button', { name: /^image$/i }).click();
    await page.locator('[data-tour="designer-right-panel"] input[type=file]').setInputFiles(pic('bg.png'));
    await expect(page.getByText('✓ Image attached')).toBeVisible();
    await clearPictureCache(page);
    await SAVE(page).click();
    await expect(page.getByTestId('asset-problem')).toContainText('page background');
    expect(s.designPosts).toHaveLength(0);
    expect(s.uploads).toBe(0);
  });

  test('Preview keeps a local picture instead of blanking it', async ({ page }) => {
    await openDesignerV4(page);
    await addImageBlock(page);
    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    const modal = page.getByTestId('guest-preview');
    await expect(modal).toBeVisible();
    await expect(modal.locator('img[src^="blob:"]').first()).toBeVisible();
  });

  test('replace a picture, Undo, then Save: the restored picture is uploaded, never saved empty', async ({ page }) => {
    test.skip(isNarrow(page), 'desktop layout');
    const s = await openDesignerV4(page);
    await addImageBlock(page, 'first.png');
    await page.locator('[data-tour="designer-right-panel"] input[type=file]:not([multiple])').first().setInputFiles(pic('second.png'));
    await expect(CANVAS(page).locator('img[src^="blob:"]')).toHaveCount(1);
    await page.getByTitle('Undo (Ctrl+Z)').click();
    await expect(CANVAS(page).locator('img[src^="blob:"]')).toHaveCount(1);

    await SAVE(page).click();
    await expect.poll(() => s.designPosts.length).toBe(1);
    const body = postedBodies(s)[0];
    expect(body).toContain('https://cdn.test/up-');
    expect(body).not.toMatch(/"src":\s*""/);
    await expect(STATUS(page)).toContainText(/Draft saved v4/);
  });

  test('a failed save keeps the pictures: the retry saves the uploaded addresses, not empty ones', async ({ page }) => {
    test.skip(isNarrow(page), 'desktop layout');
    const s = await openDesignerV4(page, { saveMode: 'refuse' });
    await addImageBlock(page);
    await SAVE(page).click();
    await expect.poll(() => s.designPosts.length).toBe(1);
    await expect(STATUS(page)).toContainText(/Unsaved changes/);

    s.saveMode = 'ok';
    await SAVE(page).click();
    await expect.poll(() => s.designPosts.length).toBe(2);
    expect(postedBodies(s)[1]).toContain('https://cdn.test/up-1.webp');
    expect(postedBodies(s)[1]).not.toMatch(/"src":\s*""/);
    await expect(STATUS(page)).toContainText(/Draft saved v4/);
  });
});
