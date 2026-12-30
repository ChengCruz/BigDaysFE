/**
 * Question editor: a save in flight locks the form and survives a remount (R-008).
 *
 * MOCKED with a gated create route. While the request is open the host cannot
 * type (nothing to lose when it completes), a second Save sends nothing, and
 * crossing the phone/desktop breakpoint (which remounts the form) comes back
 * locked instead of offering a second POST.
 */
import { test, expect, type Page } from '@playwright/test';
import { openDesignerV4, type Srv } from './designer-v4-mock';
import { openQuestionIdeas } from './helpers';

const isNarrow = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;
const creates = (s: Srv) => s.questionWrites.filter((w) => /Create/i.test(w.path));

function gate() {
  let open!: () => void;
  const promise = new Promise<void>((r) => { open = r; });
  return { promise, open };
}

async function startNewQuestion(page: Page, text: string) {
  if (isNarrow(page)) {
    await page.getByTestId('left-tab-questions').click();
    await page.getByTestId('questions-drawer').getByRole('button', { name: 'Add question' }).click();
  } else {
    await page.getByTestId('left-tab-questions').click();
    await page.getByRole('button', { name: 'Add question' }).click();
  }
  await page.getByLabel('Question text').fill(text);
}

const SAVE_Q = (page: Page) => page.getByRole('button', { name: /^(Save question|Saving…)$/ });

test.describe('R-008: question save in flight', () => {
  test('slow save: inputs are locked, a double click sends one POST, and nothing typed is lost', async ({ page }) => {
    const g = gate();
    const s = await openDesignerV4(page, { questionWriteGate: g.promise });
    await startNewQuestion(page, 'Will you need a high chair?');
    await SAVE_Q(page).dblclick();
    await expect.poll(() => creates(s).length).toBe(1);

    const field = page.getByLabel('Question text');
    await expect(field).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    // Typing is not possible, so the request and the screen cannot disagree.
    await field.click({ force: true }).catch(() => undefined);
    await page.keyboard.type('EXTRA');
    await expect(field).toHaveValue('Will you need a high chair?');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    expect(creates(s)).toHaveLength(1);

    g.open();
    await expect(page.getByLabel('Question text')).toHaveCount(0);
    expect(creates(s)).toHaveLength(1);
    expect(String(creates(s)[0].body.text)).toBe('Will you need a high chair?');
    expect(s.questions.map((x) => x.text)).toContain('Will you need a high chair?');
  });

  test('slow save, then the window crosses the breakpoint: still one POST, locked, closes when it lands', async ({ page }) => {
    test.skip(isNarrow(page), 'starts on the desktop layout');
    const g = gate();
    const s = await openDesignerV4(page, { questionWriteGate: g.promise });
    await startNewQuestion(page, 'Vegetarian or vegan?');
    await SAVE_Q(page).click();
    await expect.poll(() => creates(s).length).toBe(1);

    // To the phone layout: the form is remounted inside the drawer.
    await page.setViewportSize({ width: 390, height: 844 });
    const drawer = page.getByTestId('questions-drawer');
    await expect(drawer).toBeVisible();
    await expect(drawer.getByLabel('Question text')).toHaveValue('Vegetarian or vegan?');
    await expect(drawer.getByLabel('Question text')).toBeDisabled();
    await expect(drawer.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    await page.keyboard.press('Enter');
    await drawer.getByRole('button', { name: 'Saving…' }).click({ force: true }).catch(() => undefined);
    await page.waitForTimeout(300);
    expect(creates(s)).toHaveLength(1);

    // And back to the desktop layout, still locked.
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByLabel('Question text')).toBeDisabled();
    expect(creates(s)).toHaveLength(1);

    g.open();
    // The save landed: the form closes in whichever layout is showing, nothing is left dirty.
    await expect(page.getByLabel('Question text')).toHaveCount(0);
    expect(creates(s)).toHaveLength(1);
    expect(s.questions.map((x) => x.text)).toContain('Vegetarian or vegan?');
    await expect(page.getByTestId('save-status')).not.toContainText('Unsaved changes');
    await expect(page.getByText('Vegetarian or vegan?').first()).toBeVisible();
  });

  test('slow save that is refused: the form unlocks with the message and keeps what was typed', async ({ page }) => {
    const g = gate();
    const s = await openDesignerV4(page, { questionWriteGate: g.promise });
    await page.route('**/question/Create*', async (route) => {
      await g.promise;
      await route.fulfill({ status: 200, json: { isSuccess: false, statusCode: 400, message: 'That question already exists.' } });
    });
    await startNewQuestion(page, 'Kept text');
    await SAVE_Q(page).click();
    await expect(page.getByLabel('Question text')).toBeDisabled();
    g.open();
    await expect(page.getByRole('alert').filter({ hasText: 'That question already exists.' })).toBeVisible();
    await expect(page.getByLabel('Question text')).toBeEnabled();
    await expect(page.getByLabel('Question text')).toHaveValue('Kept text');
    expect(s.questions.map((x) => x.text)).not.toContain('Kept text');
  });

  // ─── Round 4: the lock is shared, not per form ──────────────────────────────
  const scope = (page: Page) => (isNarrow(page) ? page.getByTestId('questions-drawer') : page);
  const openQuestions = async (page: Page) => {
    await page.getByTestId('left-tab-questions').click();
    await openQuestionIdeas(page);
  };
  const chip = (page: Page, label: string) => scope(page).getByRole('button', { name: `+ ${label}` });
  const TRANSPORT = 'Do you need transport to the venue?';
  const PARKING = 'Will you need a parking space?';
  /** A gated, counted Create route that overrides the mock's. */
  async function gatedCreate(page: Page, s: Srv, g: ReturnType<typeof gate>, answer: 'ok' | 'fail') {
    const hits: Array<Record<string, unknown>> = [];
    await page.route('**/question/Create*', async (route) => {
      hits.push(route.request().postDataJSON());
      await g.promise;
      if (answer === 'fail') {
        return route.fulfill({ status: 200, json: { isSuccess: false, statusCode: 400, message: 'Create refused.' } });
      }
      const nid = s.nextId++;
      const body = route.request().postDataJSON();
      s.questions.push({ questionId: nid, eventGuid: 'x', text: String(body.text), type: Number(body.type), options: String(body.options ?? ''), order: Number(body.order), isRequired: false, isActive: true } as never);
      return route.fulfill({ status: 200, json: { isSuccess: true, statusCode: 200, data: nid } });
    });
    return hits;
  }

  test('prefilled suggestion saved with no edit: another suggestion is blocked, one POST, the old response clears nothing new', async ({ page }) => {
    const g = gate();
    const s = await openDesignerV4(page);
    const hits = await gatedCreate(page, s, g, 'ok');
    await openQuestions(page);
    await chip(page, 'Transport').click();
    await expect(scope(page).getByLabel('Question text')).toHaveValue(TRANSPORT);
    await SAVE_Q(page).click();
    await expect.poll(() => hits.length).toBe(1);

    // The other chip cannot switch the editor, whatever the dirty flag says.
    await expect(chip(page, 'Parking')).toBeDisabled();
    await chip(page, 'Parking').click({ force: true }).catch(() => undefined);
    await page.keyboard.type('NEW INPUT');
    await expect(scope(page).getByLabel('Question text')).toHaveValue(TRANSPORT);
    await expect(scope(page).getByLabel('Question text')).toBeDisabled();
    await expect(scope(page).getByRole('button', { name: 'Add question' })).toBeDisabled();
    await page.waitForTimeout(200);
    expect(hits).toHaveLength(1);

    g.open();
    await expect(page.getByLabel('Question text')).toHaveCount(0);
    expect(hits).toHaveLength(1);
    expect(String(hits[0].text)).toBe(TRANSPORT);
    // Unlocked again: the next suggestion opens clean and editable, nothing leaked in.
    await expect(chip(page, 'Parking')).toBeEnabled();
    await chip(page, 'Parking').click();
    await expect(scope(page).getByLabel('Question text')).toHaveValue(PARKING);
    await expect(scope(page).getByLabel('Question text')).toBeEnabled();
    expect(hits).toHaveLength(1);
  });

  test('dirty draft: save in flight blocks Discard and continue and every switch entry', async ({ page }) => {
    const g = gate();
    const s = await openDesignerV4(page);
    const hits = await gatedCreate(page, s, g, 'ok');
    await openQuestions(page);
    await chip(page, 'Transport').click();
    await scope(page).getByLabel('Question text').fill('Transport, edited');
    // The host asks for another question: the unsaved-question prompt appears.
    await chip(page, 'Parking').click();
    const prompt = scope(page).getByTestId('question-switch-prompt');
    await expect(prompt).toBeVisible();
    // ...but saves instead, and the prompt is still on screen while the save is in flight.
    await SAVE_Q(page).click();
    await expect.poll(() => hits.length).toBe(1);

    await expect(prompt.getByRole('button', { name: 'Discard and continue' })).toBeDisabled();
    await prompt.getByRole('button', { name: 'Discard and continue' }).click({ force: true }).catch(() => undefined);
    await expect(chip(page, 'Parking')).toBeDisabled();
    await expect(scope(page).getByLabel('Question text')).toHaveValue('Transport, edited');
    await page.waitForTimeout(200);
    expect(hits).toHaveLength(1);

    g.open();
    await expect(page.getByLabel('Question text')).toHaveCount(0);
    await expect(page.getByTestId('question-switch-prompt')).toHaveCount(0);
    expect(hits).toHaveLength(1);
    expect(String(hits[0].text)).toBe('Transport, edited');
    expect(s.questions.map((x) => x.text)).toContain('Transport, edited');
  });

  test('a failing save keeps the draft and unlocks every entry again', async ({ page }) => {
    const g = gate();
    const s = await openDesignerV4(page);
    const hits = await gatedCreate(page, s, g, 'fail');
    await openQuestions(page);
    await chip(page, 'Transport').click();
    await scope(page).getByLabel('Question text').fill('Kept draft');
    await SAVE_Q(page).click();
    await expect.poll(() => hits.length).toBe(1);
    await expect(chip(page, 'Parking')).toBeDisabled();

    g.open();
    await expect(page.getByRole('alert').filter({ hasText: 'Create refused.' })).toBeVisible();
    await expect(scope(page).getByLabel('Question text')).toBeEnabled();
    await expect(scope(page).getByLabel('Question text')).toHaveValue('Kept draft');
    await expect(chip(page, 'Parking')).toBeEnabled();
    expect(s.questions.map((x) => x.text)).not.toContain('Kept draft');
    // The host can try again: a second, separate POST.
    await SAVE_Q(page).click();
    await expect.poll(() => hits.length).toBe(2);
  });

  test('422 then Create replacement across the breakpoint: still locked, one POST, a failure keeps the draft', async ({ page }) => {
    test.skip(isNarrow(page), 'starts on the desktop layout');
    const g = gate();
    const s = await openDesignerV4(page);
    await page.route('**/question/Update*', (route) =>
      route.fulfill({ status: 200, json: { isSuccess: false, statusCode: 422, message: 'This question can’t be edited because guests have already answered it.' } }));
    const hits = await gatedCreate(page, s, g, 'fail');
    await openQuestions(page);
    await page.getByRole('button', { name: 'Edit Any allergies?' }).click();
    await page.getByLabel('Question text').fill('Any allergies, please?');
    await SAVE_Q(page).click();
    await expect(page.getByRole('alert').filter({ hasText: 'guests have already answered it' })).toBeVisible();
    await expect(page.getByLabel('Question text')).toHaveValue('Any allergies, please?');

    await page.getByRole('button', { name: 'Create replacement' }).click();
    await expect.poll(() => hits.length).toBe(1);
    await expect(page.getByRole('button', { name: 'Creating…' })).toBeDisabled();
    await expect(chip(page, 'Parking')).toBeDisabled();

    await page.setViewportSize({ width: 390, height: 844 });
    const drawer = page.getByTestId('questions-drawer');
    await expect(drawer.getByLabel('Question text')).toHaveValue('Any allergies, please?');
    await expect(drawer.getByLabel('Question text')).toBeDisabled();
    await expect(drawer.getByRole('button', { name: 'Creating…' })).toBeDisabled();
    await expect(drawer.getByRole('button', { name: 'Hide old question' })).toBeDisabled();
    await openQuestionIdeas(page);
    await expect(drawer.getByRole('button', { name: '+ Parking' })).toBeDisabled();
    await drawer.getByRole('button', { name: 'Creating…' }).click({ force: true }).catch(() => undefined);
    await page.waitForTimeout(200);
    expect(hits).toHaveLength(1);

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByLabel('Question text')).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Creating…' })).toBeDisabled();
    expect(hits).toHaveLength(1);

    g.open();
    await expect(page.getByText('The replacement was not created. Create refused.')).toBeVisible();
    await expect(page.getByLabel('Question text')).toBeEnabled();
    await expect(page.getByLabel('Question text')).toHaveValue('Any allergies, please?');
    await expect(page.getByRole('button', { name: 'Create replacement' })).toBeEnabled();
    await openQuestionIdeas(page);
    await expect(chip(page, 'Parking')).toBeEnabled();
    expect(hits).toHaveLength(1);
    expect(s.questions.map((x) => x.text)).not.toContain('Any allergies, please?');
  });
});
