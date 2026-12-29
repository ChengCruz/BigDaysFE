/**
 * RSVP Designer V4, Studio workspace: templates and in-canvas navigation.
 *
 * MOCKED (tests/designer-v4-mock.ts). Proves that a template is only a look:
 * trying one changes nothing, accepting one is a single undo step, and the host's
 * words, blocks, photos, music and questions are saved exactly as they were.
 */
import { test, expect, type Page } from '@playwright/test';
import { openDesignerV4, DEFAULT_BLOCKS, type Srv } from './designer-v4-mock';

const CANVAS = (page: Page) => page.locator('[data-tour="designer-canvas"]');
const STATUS = (page: Page) => page.getByTestId('save-status');
const SAVE = (page: Page) => page.getByRole('button', { name: 'Save draft', exact: true });
const UNDO = (page: Page) => page.getByTitle('Undo (Ctrl+Z)');
const TRIAL = (page: Page) => page.getByTestId('template-trial');
const SECTIONS = (page: Page) => page.getByRole('group', { name: 'Invitation sections' });
const isNarrow = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

const MIDNIGHT_ART = /celestial-midnight[^/]*\.webp/i;
const MUSIC = 'https://cdn.test/song.mp3';
const plainTheme = (extra: Record<string, unknown> = {}) => ({
  background: { type: 'color', color: '#0f172a', assetUrl: '' },
  accentColor: '#f97316',
  overlayOpacity: 0.3,
  musicUrl: MUSIC,
  submitButtonLabel: 'Count me in',
  previewBackdropLabel: 'None',
  ...extra,
});

/** What the host sees around and behind the card. */
const canvasLook = (page: Page) => CANVAS(page).evaluate(async (el) => {
  const card = el.querySelector('[data-block-id]')!.closest<HTMLElement>('.overflow-hidden.relative')!;
  // The card fades between colours: read it once that is over.
  await Promise.allSettled(card.getAnimations().map((a) => a.finished));
  return [
    getComputedStyle(el).backgroundImage, getComputedStyle(el).backgroundColor,
    getComputedStyle(card).backgroundColor, getComputedStyle(card).fontFamily,
    ...[...card.children].map((c) => (c as HTMLElement).style.background + (c as HTMLElement).style.backgroundImage),
  ].join(' | ');
});

async function tryTemplate(page: Page, id: string) {
  await page.getByTestId('left-tab-templates').click();
  await page.locator(`[data-template-id="${id}"]`).click();
  await expect(TRIAL(page)).toBeVisible();
}

async function save(page: Page, s: Srv, nth: number) {
  await SAVE(page).click();
  await expect.poll(() => s.designPosts.length).toBe(nth);
  await expect(STATUS(page)).toContainText(new RegExp(`Draft saved v${s.version}`));
  return s.designPosts[nth - 1]!.design;
}

/** Blocks without colours: button colours, and the page accent every save writes on the headline. */
const COLOURS = ['ctaColor', 'ctaTextColor', 'accentColor'];
const content = (blocks: Array<Record<string, unknown>>) =>
  blocks.map((b) => Object.fromEntries(Object.entries(b).filter(([k]) => !COLOURS.includes(k))));

test.describe('Templates are a look, never content', () => {
  test('trying one and cancelling changes nothing and sends nothing', async ({ page }) => {
    const s = await openDesignerV4(page, { theme: plainTheme() });
    const before = await canvasLook(page);
    const writes = s.writes.length;

    await tryTemplate(page, 'midnight');
    await expect.poll(() => canvasLook(page)).toMatch(MIDNIGHT_ART);
    await expect(STATUS(page)).toContainText(/Draft saved v3/);
    await expect(UNDO(page)).toBeDisabled();

    await TRIAL(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(TRIAL(page)).toBeHidden();
    await expect.poll(() => canvasLook(page)).toBe(before);
    await expect(STATUS(page)).toContainText(/Draft saved v3/);
    await expect(UNDO(page)).toBeDisabled();
    expect(s.designPosts).toHaveLength(0);
    expect(s.writes.slice(writes).filter((w) => /RsvpDesign|question|Media/i.test(w))).toEqual([]);
  });

  test('accepting one is a single undo step', async ({ page }) => {
    await openDesignerV4(page, { theme: plainTheme() });
    const before = await canvasLook(page);
    await tryTemplate(page, 'garden-vows');
    await TRIAL(page).getByRole('button', { name: 'Use this look' }).click();
    await expect(STATUS(page)).toContainText(/Unsaved changes/);
    const after = await canvasLook(page);
    expect(after).not.toBe(before);

    await UNDO(page).click();
    await expect.poll(() => canvasLook(page)).toBe(before);
    await expect(UNDO(page)).toBeDisabled();
    await page.getByTitle('Redo (Ctrl+Y)').click();
    await expect.poll(() => canvasLook(page)).toBe(after);
  });

  test('blocks, words, music and questions are saved unchanged, and the look survives a reopen', async ({ page }) => {
    const s = await openDesignerV4(page, { theme: plainTheme() });
    await tryTemplate(page, 'garden-vows');
    await TRIAL(page).getByRole('button', { name: 'Use this look' }).click();
    const first = await save(page, s, 1);
    await tryTemplate(page, 'midnight');
    await TRIAL(page).getByRole('button', { name: 'Use this look' }).click();
    const second = await save(page, s, 2);

    expect(content(second.blocks)).toEqual(content(first.blocks));
    expect(second.blocks.map((b: { id: string }) => b.id)).toEqual(DEFAULT_BLOCKS.map((b) => b.id));
    expect(JSON.stringify(second.blocks)).toContain('Tell your guests what to expect.');
    for (const d of [first, second]) {
      expect(d.theme.musicUrl).toBe(MUSIC);
      expect(d.theme.submitButtonLabel).toBe('Count me in');
      expect(d.layout.width).toBe(393);
    }
    expect(first.theme.background.type).toBe('color');
    expect(second.theme.background.assetUrl).toMatch(MIDNIGHT_ART);
    expect(s.questionWrites).toEqual([]);
    expect(s.publishes).toEqual([]);

    const saved = await canvasLook(page);
    await page.goto('/app/rsvps/designer-v4');
    await expect(STATUS(page)).toContainText(/Draft saved v5/);
    await expect.poll(() => canvasLook(page)).toBe(saved);
  });

  test("the host's own background photo stays", async ({ page }) => {
    const own = 'https://cdn.test/our-photo.webp';
    const s = await openDesignerV4(page, {
      theme: plainTheme({ background: { type: 'image', color: '#0f172a', assetUrl: own }, overlayOpacity: 0.45 }),
    });
    await tryTemplate(page, 'emerald');
    await expect(TRIAL(page)).toContainText('Your own background stays');
    await TRIAL(page).getByRole('button', { name: 'Use this look' }).click();
    const d = await save(page, s, 1);
    expect(d.theme.background).toMatchObject({ type: 'image', assetUrl: own });
    expect(d.theme.overlayOpacity).toBe(0.45);
    expect(d.theme.accentColor).not.toBe('#f97316');
  });

  test('saving and publishing wait until the trial is used or cancelled', async ({ page }) => {
    const s = await openDesignerV4(page, { theme: plainTheme() });
    await tryTemplate(page, 'midnight');
    await SAVE(page).click();
    await expect(page.getByText(/You are still trying Midnight/)).toBeVisible();
    await page.locator('button:visible', { hasText: /^Publish( & Share)?$/ }).first().click();
    await page.waitForTimeout(300);
    expect(s.designPosts).toHaveLength(0);
    expect(s.publishes).toHaveLength(0);
    await expect(TRIAL(page)).toBeVisible();
  });
});

test.describe('Moving around the invitation', () => {
  test('Cover, Details and RSVP select on the canvas and never touch the draft', async ({ page }) => {
    const s = await openDesignerV4(page);
    for (const [name, text] of [['RSVP', 'attendance'], ['Details', 'text'], ['Cover', 'headline']] as const) {
      const button = SECTIONS(page).getByRole('button', { name });
      await button.click();
      await expect(button).toHaveAttribute('aria-pressed', 'true');
      const id = { attendance: 'att1', text: 'tx1', headline: 'hl1' }[text];
      await expect(CANVAS(page).locator(`[data-block-id="${id}"]`)).toBeInViewport();
    }
    await expect(STATUS(page)).toContainText(/Draft saved v3/);
    await expect(UNDO(page)).toBeDisabled();
    expect(s.designPosts).toHaveLength(0);
  });

  test('all six tools open their panel', async ({ page }) => {
    await openDesignerV4(page);
    for (const tool of ['Templates', 'Questions', 'Blocks', 'Layers', 'Photos', 'Styles']) {
      await page.getByTestId(`left-tab-${tool.toLowerCase()}`).click();
      await expect(page.getByRole('heading', { name: tool, exact: true }).first()).toBeVisible();
    }
    await expect(STATUS(page)).toContainText(/Draft saved v3/);
  });

  test('phone: every sheet sits on the bottom bar with its Close button in reach', async ({ page }) => {
    test.skip(!isNarrow(page), 'phone layout only');
    await openDesignerV4(page);
    for (const tool of ['templates', 'blocks', 'layers', 'photos', 'styles']) {
      const tab = page.getByTestId(`left-tab-${tool}`);
      await tab.click();
      const sheet = page.getByTestId('left-sheet');
      const box = (await sheet.boundingBox())!;
      const bar = (await tab.boundingBox())!;
      const header = (await page.locator('[data-tour="designer-toolbar"]').boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(header.y + header.height);
      expect(box.y + box.height).toBeLessThanOrEqual(bar.y);
      expect(bar.y - (box.y + box.height)).toBeLessThan(70);
      await sheet.getByRole('button', { name: `Close ${tool}` }).click();
      await expect(sheet).toBeHidden();
    }
  });
});

test.describe('Cover inspector', () => {
  const RIGHT = (page: Page) => page.locator('[data-tour="designer-right-panel"]');
  const COVER = (page: Page) => page.getByTestId('cover-inspector');
  const pick = async (page: Page, id: string) => {
    await CANVAS(page).locator(`[data-block-id="${id}"]`).click();
    if (isNarrow(page) && !(await page.getByTestId('properties-sheet').isVisible())) await page.getByTestId('tab-properties').click();
  };

  test('edits and saves the existing headline fields only', async ({ page }) => {
    const s = await openDesignerV4(page);
    await pick(page, 'hl1');
    const cover = COVER(page);
    await expect(cover.getByRole('heading', { name: 'Cover', exact: true })).toBeVisible();
    await expect(cover.getByText('Font', { exact: true })).toHaveCount(0);
    await cover.getByLabel('Title', { exact: true }).fill('Aisha & Wei Ming');
    await cover.getByLabel('Invitation message').fill('We invite you to celebrate our wedding');
    // Arrow keys move the alignment, and Delete there never removes the cover.
    await cover.getByRole('radio', { name: 'Center' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(cover.getByRole('radio', { name: 'Right' })).toBeChecked();
    await page.keyboard.press('Delete');
    await expect(CANVAS(page).locator('[data-block-id="hl1"]')).toContainText('Aisha & Wei Ming');

    if (isNarrow(page)) await page.getByRole('button', { name: 'Close properties' }).click();
    const design = await save(page, s, 1);
    expect(design.blocks[0]).toMatchObject({
      id: 'hl1', type: 'headline', title: 'Aisha & Wei Ming', subtitle: 'We invite you to celebrate our wedding', align: 'right', accentClass: 'text-white',
    });
    expect(design.blocks).toHaveLength(DEFAULT_BLOCKS.length);
  });

  test('only the opening headline gets it', async ({ page }) => {
    await openDesignerV4(page, { blocks: [...DEFAULT_BLOCKS.slice(0, 2), { id: 'hl2', type: 'headline', title: 'Our day', align: 'center' }, ...DEFAULT_BLOCKS.slice(2)] });
    await pick(page, 'hl1');
    await expect(COVER(page)).toBeVisible();
    if (isNarrow(page)) await page.getByRole('button', { name: 'Close properties' }).click();
    await pick(page, 'hl2');
    await expect(RIGHT(page).getByText('Editing block')).toBeVisible();
    await expect(COVER(page)).toHaveCount(0);
  });

  test('its Styles shortcut and the toolbar palette open the same panel', async ({ page }) => {
    await openDesignerV4(page);
    await pick(page, 'hl1');
    await COVER(page).getByRole('button', { name: 'Edit in Styles' }).click();
    await expect(page.getByTestId('styles-panel')).toBeVisible();
    if (!isNarrow(page)) {
      await page.getByTestId('left-tab-blocks').click();
      await expect(page.getByTestId('styles-panel')).toHaveCount(0);
      await page.getByTestId('toolbar-styles').click();
      await expect(page.getByTestId('styles-panel')).toBeVisible();
      await expect(page.getByTestId('toolbar-styles')).toHaveAttribute('aria-pressed', 'true');
    }
    await expect(STATUS(page)).toContainText(/Draft saved v3/);
    await expect(UNDO(page)).toBeDisabled();
  });
});

test('a page setting can be undone', async ({ page }) => {
  test.skip(isNarrow(page), 'device widths are in the desktop canvas bar');
  await openDesignerV4(page);
  const widths = page.getByRole('group', { name: 'Preview device width' });
  await widths.getByRole('button', { name: '440' }).click();
  await expect(widths.getByRole('button', { name: '440' })).toHaveAttribute('aria-pressed', 'true');
  await UNDO(page).click();
  await expect(widths.getByRole('button', { name: '393' })).toHaveAttribute('aria-pressed', 'true');
});

test('a saved "None" backdrop reopens as none and is saved as none', async ({ page }) => {
  const s = await openDesignerV4(page, { theme: plainTheme() });
  await expect(CANVAS(page)).toHaveCSS('background-image', 'none');
  await SECTIONS(page).getByRole('button', { name: 'Cover' }).click();
  const d = await save(page, s, 1);
  expect(d.theme.previewBackdropLabel).toBe('None');
});

test('guest preview leads straight to Publish & Share', async ({ page }) => {
  const s = await openDesignerV4(page);
  await page.locator('button:visible', { hasText: /^Preview$/ }).first().click();
  const preview = page.getByTestId('guest-preview');
  await preview.getByRole('button', { name: 'Publish & Share' }).click();
  await expect(preview).toBeHidden();
  await expect(page.getByTestId('share-url')).toBeVisible();
  expect(s.publishes).toEqual([4]);
});
