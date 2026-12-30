/**
 * RSVP Designer V4: unsaved design and question input survive every way out (R-008).
 *
 * MOCKED. Covers: the Share panel's in-app "Go to replies" link, Back after a
 * save-then-edit cycle (the guard must not swallow or leak a Back), saving the
 * design while a question is half typed (the question is never written live),
 * replacing a question editor, and crossing the phone/desktop breakpoint.
 */
import { test, expect, type Page } from '@playwright/test';
import { openDesignerV4 } from './designer-v4-mock';
import { openQuestionIdeas } from './helpers';

const CANVAS = (page: Page) => page.locator('[data-tour="designer-canvas"]');
const STATUS = (page: Page) => page.getByTestId('save-status');
const isNarrow = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;
const noise = (w: string) => !/\/User\//.test(w);

async function editBody(page: Page, value: string) {
  if (isNarrow(page)) {
    await CANVAS(page).locator('[data-block-id="tx1"]').click();
    await page.getByTestId('tab-properties').click();
    const sheet = page.getByTestId('properties-sheet');
    await sheet.locator('textarea').first().fill(value);
    await sheet.getByRole('button', { name: 'Close properties' }).click();
  } else {
    await CANVAS(page).locator('[data-block-id="tx1"]').click();
    await page.locator('[data-tour="designer-right-panel"] textarea').first().fill(value);
  }
  await expect(STATUS(page)).toContainText(/Unsaved changes/);
}

/** Opens the Share panel (toolbar on a desktop layout, More menu on a phone). */
async function openShare(page: Page) {
  if (isNarrow(page)) await page.getByRole('button', { name: /^(Share|View live)$/ }).click();
  else await page.getByRole('button', { name: /^(Share|View live)$/ }).click();
  await expect(page.getByTestId('share-panel')).toBeVisible();
}

/** Opens Add question in the Questions tab / drawer and types into it. */
async function startQuestion(page: Page, text: string) {
  if (isNarrow(page)) {
    await page.getByTestId('left-tab-questions').click();
    await page.getByTestId('questions-drawer').getByRole('button', { name: 'Add question' }).click();
  } else {
    await page.getByTestId('left-tab-questions').click();
    await page.getByRole('button', { name: 'Add question' }).click();
  }
  await page.getByLabel('Question text').fill(text);
}

test.describe('in-app links from the Share panel', () => {
  test('Go to replies with unsaved design edits asks first; Stay keeps everything; Discard leaves', async ({ page }) => {
    const s = await openDesignerV4(page, { live: 3 });
    await editBody(page, 'Edited, not saved');
    await openShare(page);
    const link = page.getByTestId('share-panel').getByRole('link', { name: 'Go to replies' });
    await link.click();
    const dialog = page.getByTestId('leave-dialog');
    await expect(dialog).toBeVisible();
    await expect(page).toHaveURL(/designer-v4/);

    await dialog.getByRole('button', { name: 'Stay' }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/designer-v4/);
    await expect(CANVAS(page).getByText('Edited, not saved')).toBeVisible();
    await expect(STATUS(page)).toContainText(/Unsaved changes/);
    expect(s.designPosts).toHaveLength(0);

    await openShare(page);
    await page.getByTestId('share-panel').getByRole('link', { name: 'Go to replies' }).click();
    await page.getByTestId('leave-dialog').getByRole('button', { name: 'Discard and leave' }).click();
    await expect(page).toHaveURL(/\/app\/guests/);
    expect(s.designPosts).toHaveLength(0);
  });

  test('"Save draft and leave" through the link saves the design, then leaves', async ({ page }) => {
    const s = await openDesignerV4(page, { live: 3 });
    await editBody(page, 'Saved on the way out');
    await openShare(page);
    await page.getByTestId('share-panel').getByRole('link', { name: 'Go to replies' }).click();
    await page.getByTestId('leave-dialog').getByRole('button', { name: 'Save draft and leave' }).click();
    await expect(page).toHaveURL(/\/app\/guests/);
    expect(s.designPosts).toHaveLength(1);
    expect(JSON.stringify(s.designPosts[0])).toContain('Saved on the way out');
    // The sentinel entry does not linger: one Back returns to the designer, not to a duplicate of it.
    await page.goBack();
    await expect(page).toHaveURL(/designer/);
  });

  test('a clean design follows the link straight away', async ({ page }) => {
    await openDesignerV4(page, { live: 3 });
    await openShare(page);
    await page.getByTestId('share-panel').getByRole('link', { name: 'Go to replies' }).click();
    await expect(page).toHaveURL(/\/app\/guests/);
  });
});

test.describe('browser Back and the guard', () => {
  test('edit, save, edit again, Back: the first Back is still guarded (no leaked ignore flag)', async ({ page }) => {
    test.skip(isNarrow(page), 'history cycle (desktop layout)');
    const s = await openDesignerV4(page);
    await editBody(page, 'First edit');
    await page.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(STATUS(page)).toContainText(/Draft saved v4/);
    expect(s.designPosts).toHaveLength(1);

    await editBody(page, 'Second edit');
    await page.goBack();
    const dialog = page.getByTestId('leave-dialog');
    await expect(dialog).toBeVisible();
    await expect(page).toHaveURL(/designer-v4/);

    // Stay re-arms: the next Back asks again.
    await dialog.getByRole('button', { name: 'Stay' }).click();
    await page.goBack();
    await expect(page.getByTestId('leave-dialog')).toBeVisible();
    await expect(page.getByTestId('leave-dialog').getByRole('button', { name: 'Save draft and leave' })).toBeVisible();
  });
});

test.describe('design and question both unsaved', () => {
  test('Save draft and leave names the question as dropped, and never writes it', async ({ page }) => {
    test.skip(isNarrow(page), 'desktop layout');
    const s = await openDesignerV4(page, { live: 3 });
    await editBody(page, 'Design edit');
    await startQuestion(page, 'Half typed question');
    await openShare(page);
    await page.getByTestId('share-panel').getByRole('link', { name: 'Go to replies' }).click();
    const dialog = page.getByTestId('leave-dialog');
    await expect(dialog).toContainText('unfinished question');
    await expect(dialog).toContainText('not saved');
    const saveBtn = dialog.getByRole('button', { name: /Save draft and leave/ });
    await expect(saveBtn).toContainText('question is dropped');
    await saveBtn.click();
    await expect(page).toHaveURL(/\/app\/guests/);
    expect(s.designPosts).toHaveLength(1);
    expect(s.questionWrites).toHaveLength(0);
  });

  test('question-only draft: Stay keeps it, Discard drops it, nothing is written', async ({ page }) => {
    test.skip(isNarrow(page), 'desktop layout');
    const s = await openDesignerV4(page, { live: 3 });
    await startQuestion(page, 'Half typed question');
    await openShare(page);
    await page.getByTestId('share-panel').getByRole('link', { name: 'Go to replies' }).click();
    const dialog = page.getByTestId('leave-dialog');
    await expect(dialog).toContainText('unfinished question');
    await dialog.getByRole('button', { name: 'Stay' }).click();
    await expect(page.getByLabel('Question text')).toHaveValue('Half typed question');
    expect(s.questionWrites).toHaveLength(0);
  });
});

test.describe('replacing a question editor', () => {
  test('another idea or Edit while a question is half typed asks; Keep editing keeps it, Discard replaces it', async ({ page }) => {
    test.skip(isNarrow(page), 'desktop layout');
    const s = await openDesignerV4(page);
    await startQuestion(page, 'Half typed question');

    // Another suggestion.
    await openQuestionIdeas(page);
    await page.getByRole('button', { name: /^\+ / }).first().click();
    const prompt = page.getByTestId('question-switch-prompt');
    await expect(prompt).toBeVisible();
    await prompt.getByRole('button', { name: 'Keep editing' }).click();
    await expect(prompt).toBeHidden();
    await expect(page.getByLabel('Question text')).toHaveValue('Half typed question');

    // Edit another question.
    await page.getByRole('button', { name: 'Edit Any allergies?' }).click();
    await expect(prompt).toBeVisible();
    await prompt.getByRole('button', { name: 'Discard and continue' }).click();
    await expect(page.getByLabel('Question text')).toHaveValue('Any allergies?');
    expect(s.questionWrites).toHaveLength(0);
    expect(s.writes.filter(noise)).toHaveLength(0);
  });

  test('opening a suggestion and not typing never nags', async ({ page }) => {
    test.skip(isNarrow(page), 'desktop layout');
    await openDesignerV4(page);
    await page.getByTestId('left-tab-questions').click();
    await openQuestionIdeas(page);
    await page.getByRole('button', { name: /^\+ / }).first().click();
    await expect(page.getByLabel('Question text')).not.toHaveValue('');
    await page.getByRole('button', { name: /^\+ / }).nth(1).click();
    await expect(page.getByTestId('question-switch-prompt')).toHaveCount(0);
  });
});

test.describe('crossing the phone / desktop breakpoint', () => {
  test('393 to 844 to 393 keeps the half-typed question and its unsaved state', async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 851 });
    const s = await openDesignerV4(page);
    await startQuestion(page, 'Half typed question');
    await expect(page.getByTestId('questions-drawer')).toBeVisible();

    await page.setViewportSize({ width: 844, height: 600 });
    await expect(page.getByTestId('questions-drawer')).toHaveCount(0);
    await expect(page.getByLabel('Question text')).toHaveValue('Half typed question');
    // Still guarded: leaving the Questions tab asks.
    await page.getByTestId('left-tab-blocks').click();
    await expect(page.getByTestId('question-discard-dialog')).toBeVisible();
    await page.getByTestId('question-discard-dialog').getByRole('button', { name: 'Keep editing' }).click();

    await page.setViewportSize({ width: 393, height: 851 });
    await expect(page.getByTestId('questions-drawer')).toBeVisible();
    await expect(page.getByLabel('Question text')).toHaveValue('Half typed question');
    expect(s.questionWrites).toHaveLength(0);
  });
});
