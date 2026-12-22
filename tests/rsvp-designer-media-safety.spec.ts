/**
 * RSVP Designer V4: the editor never deletes remote media (R-005).
 *
 * Replacing a picture in a DRAFT must not delete the file the PUBLISHED version
 * still uses (the server deletes without checking older versions). MOCKED: no
 * remote is touched; https://cdn.test is answered locally with a 1px PNG.
 */
import { test, expect, type Page } from '@playwright/test';
import { openDesignerV4, DEFAULT_BLOCKS, type Srv } from './designer-v4-mock';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const pic = (name: string) => ({ name, mimeType: 'image/png', buffer: PNG });

const X = 'https://cdn.test/published-x.webp';
const BG_X = 'https://cdn.test/published-bg.webp';

const STATUS = (page: Page) => page.getByTestId('save-status');
const SAVE = (page: Page) => page.getByRole('button', { name: 'Save draft', exact: true });
const RIGHT = (page: Page) => page.locator('[data-tour="designer-right-panel"]');
const CANVAS = (page: Page) => page.locator('[data-tour="designer-canvas"]');
const deletes = (s: Srv) => s.writes.filter((w) => w.startsWith('DELETE'));

test.beforeEach(async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 768, 'desktop layout (side panels)');
  // Nothing leaves the machine: every cdn.test picture is a local 1px PNG.
  await page.route('https://cdn.test/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
});

/** A published design (v3 live) whose text block has a spotlight picture and the page has a background picture. */
const publishedBlocks = () =>
  DEFAULT_BLOCKS.map((b) => (b.id === 'tx1' ? { ...b, sectionImage: { id: 'si-x', src: X, alt: 'x' } } : { ...b }));

async function open(page: Page, init: Partial<Srv> = {}) {
  const blocks = publishedBlocks();
  const s = await openDesignerV4(page, { blocks, live: 3, bgAsset: BG_X, ...init });
  return { s, published: JSON.stringify(blocks) };
}

/** Replaces the text block's spotlight picture with a local one. */
async function replaceSpotlight(page: Page, name = 'new.png') {
  await CANVAS(page).locator('[data-block-id="tx1"]').click();
  const panel = RIGHT(page);
  const replace = panel.getByText('Replace spotlight image');
  if (!(await replace.isVisible())) await panel.getByText('Spotlight image', { exact: true }).click();
  await panel.locator('label', { hasText: 'Replace spotlight image' }).locator('input[type=file]').setInputFiles(pic(name));
  await expect(panel.locator('img[src^="blob:"]').first()).toBeVisible();
  await expect(STATUS(page)).toContainText(/Unsaved changes/);
}

async function replaceBackground(page: Page, name = 'bg-new.png') {
  await RIGHT(page).getByRole('button', { name: 'Page', exact: true }).click();
  await RIGHT(page).getByRole('button', { name: /^image$/i }).click();
  await RIGHT(page).locator('input[type=file]').setInputFiles(pic(name));
  await expect(page.getByText('✓ Image attached')).toBeVisible();
}

test.describe('R-005: no remote media is ever deleted by the editor', () => {
  test('replace a spotlight picture, then save: zero DELETE media, published design still has X', async ({ page }) => {
    const { s, published } = await open(page);
    await replaceSpotlight(page);
    await SAVE(page).click();
    await expect.poll(() => s.designPosts.length).toBe(1);
    await expect(STATUS(page)).toContainText(/Draft saved v4/);
    // The draft no longer points at X, but the published version (v3) does and was not touched.
    expect(JSON.stringify(s.designPosts[0])).not.toContain(X);
    expect(published).toContain(X);
    expect(s.live).toBe(3);
    expect(deletes(s)).toHaveLength(0);
    // Give a fire-and-forget delete time to show up if one existed.
    await page.waitForTimeout(400);
    expect(deletes(s)).toHaveLength(0);
  });

  test('replace, Undo, then save: X is saved again and nothing is deleted', async ({ page }) => {
    const { s } = await open(page);
    await replaceSpotlight(page);
    await page.getByTitle('Undo (Ctrl+Z)').click();
    await expect(RIGHT(page).locator(`img[src="${X}"]`).first()).toBeVisible();
    // Back at the saved baseline: change something else so there is a save to make.
    await CANVAS(page).locator('[data-block-id="tx1"]').click();
    await RIGHT(page).locator('textarea').first().fill('Edited after undo');
    await SAVE(page).click();
    await expect.poll(() => s.designPosts.length).toBe(1);
    await expect(STATUS(page)).toContainText(/Draft saved v4/);
    // The restored published picture is what was saved.
    expect(JSON.stringify(s.designPosts[0])).toContain(X);
    await page.waitForTimeout(400);
    expect(deletes(s)).toHaveLength(0);
  });

  test('failed save, then retry: zero DELETE media across both attempts', async ({ page }) => {
    const { s } = await open(page, { saveMode: 'refuse' });
    await replaceSpotlight(page);
    await SAVE(page).click();
    await expect.poll(() => s.designPosts.length).toBe(1);
    await expect(STATUS(page)).toContainText(/Unsaved changes/);
    expect(deletes(s)).toHaveLength(0);

    s.saveMode = 'ok';
    await page.mouse.move(5, 700);
    await expect(page.getByRole('status').filter({ hasText: /Refused/ })).toBeHidden({ timeout: 10_000 });
    await SAVE(page).click();
    await expect.poll(() => s.designPosts.length).toBe(2);
    await expect(STATUS(page)).toContainText(/Draft saved v4/);
    await page.waitForTimeout(400);
    expect(deletes(s)).toHaveLength(0);
  });

  test('replace the page background, then save: zero DELETE media', async ({ page }) => {
    const { s } = await open(page);
    await replaceBackground(page);
    await SAVE(page).click();
    await expect.poll(() => s.designPosts.length).toBe(1);
    await expect(STATUS(page)).toContainText(/Draft saved v4/);
    expect(JSON.stringify(s.designPosts[0])).not.toContain(BG_X);
    expect(s.uploads).toBe(1);
    await page.waitForTimeout(400);
    expect(deletes(s)).toHaveLength(0);
  });

  test('replace the background twice, then Publish & Share: zero DELETE media', async ({ page }) => {
    const { s } = await open(page);
    await replaceBackground(page);
    await replaceBackground(page, 'bg-second.png');
    await page.getByRole('button', { name: /Publish & Share/ }).click();
    await expect.poll(() => s.publishes.length).toBe(1);
    await page.waitForTimeout(400);
    expect(deletes(s)).toHaveLength(0);
  });
});
