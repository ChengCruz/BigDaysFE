/**
 * R-008 (round 6): the designer's OUTER exits (desktop Blocks tab, phone drawer
 * close, the leave dialog) must never drop a question that is still being
 * written, and an offline question save is refused in place, never queued and
 * sent later on reconnect. Desktop, tablet and phone. All mocked.
 */
import { test, expect, type Page } from '@playwright/test';
import { openDesignerV4, type Srv } from './designer-v4-mock';

const isNarrow = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;
const scope = (page: Page) => (isNarrow(page) ? page.getByTestId('questions-drawer') : page);
const SAVE_Q = (page: Page) => scope(page).getByRole('button', { name: /^(Save question|Saving…)$/ });
const FIELD = (page: Page) => scope(page).getByLabel('Question text');
const BUSY = 'A question is still being saved. Wait for it to finish, then try again.';
const OFFLINE = /You are offline, so this question was not saved/;

function gate() {
  let open!: () => void;
  const promise = new Promise<void>((r) => { open = r; });
  return { promise, open };
}

async function startNewQuestion(page: Page, text: string) {
  await page.getByTestId('left-tab-questions').click();
  await scope(page).getByRole('button', { name: 'Add question' }).click();
  await FIELD(page).fill(text);
}

/** The outer exit for this layout: the Blocks tab on desktop, the drawer's close on a phone. */
async function outerExit(page: Page) {
  if (isNarrow(page)) await page.getByRole('button', { name: 'Close questions' }).click();
  else await page.getByTestId('left-tab-blocks').click();
}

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

test.describe('R-008: outer discard and offline question saves', () => {
  test('offline save is refused in place; Discard through the outer exit, reconnect: zero POSTs', async ({ page, context }) => {
    const s = await openDesignerV4(page);
    const hits = await gatedCreate(page, s, { promise: Promise.resolve(), open: () => {} }, 'ok');
    await startNewQuestion(page, 'Offline question');

    await context.setOffline(true);
    await SAVE_Q(page).click();
    await expect(scope(page).getByText(OFFLINE)).toBeVisible();
    // Not queued: the form is not locked and keeps the text.
    await expect(FIELD(page)).toBeEnabled();
    await expect(FIELD(page)).toHaveValue('Offline question');

    // The host now gives up on it through the outer exit.
    await outerExit(page);
    const dialog = page.getByTestId('question-discard-dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Discard' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByLabel('Question text')).toHaveCount(0);

    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForTimeout(1500);
    expect(hits).toHaveLength(0);
    expect(s.questionWrites.filter((w) => /Create|Update/i.test(w.path))).toHaveLength(0);
    expect(s.questions.map((x) => x.text)).not.toContain('Offline question');
  });

  test('offline save, back online, save again: exactly one POST', async ({ page, context }) => {
    const s = await openDesignerV4(page);
    const hits = await gatedCreate(page, s, { promise: Promise.resolve(), open: () => {} }, 'ok');
    await startNewQuestion(page, 'Second try');
    await context.setOffline(true);
    await SAVE_Q(page).click();
    await expect(scope(page).getByText(OFFLINE)).toBeVisible();
    await context.setOffline(false);
    await page.waitForTimeout(800);
    expect(hits).toHaveLength(0);
    await SAVE_Q(page).click();
    await expect.poll(() => hits.length).toBe(1);
    await expect(page.getByLabel('Question text')).toHaveCount(0);
    expect(String(hits[0].text)).toBe('Second try');
  });

  test('slow save that fails: the outer exit is blocked while it is in flight, the draft is kept', async ({ page }) => {
    const g = gate();
    const s = await openDesignerV4(page);
    const hits = await gatedCreate(page, s, g, 'fail');
    await startNewQuestion(page, 'Slow failing question');
    await SAVE_Q(page).click();
    await expect.poll(() => hits.length).toBe(1);

    // Every outer exit only says "wait": no dialog, the panel and its text stay.
    await outerExit(page);
    await expect(page.getByText(BUSY).first()).toBeVisible();
    await expect(page.getByTestId('question-discard-dialog')).toHaveCount(0);
    await expect(FIELD(page)).toHaveValue('Slow failing question');

    g.open();
    await expect(page.getByRole('alert').filter({ hasText: 'Create refused.' })).toBeVisible();
    await expect(FIELD(page)).toBeEnabled();
    await expect(FIELD(page)).toHaveValue('Slow failing question');
    expect(hits).toHaveLength(1);

    // Now that nothing is in flight the normal discard prompt works.
    await outerExit(page);
    await expect(page.getByTestId('question-discard-dialog')).toBeVisible();
    await page.getByTestId('question-discard-dialog').getByRole('button', { name: 'Keep editing' }).click();
    await expect(FIELD(page)).toHaveValue('Slow failing question');
    expect(hits).toHaveLength(1);
  });

  test('leave dialog opened while a save is in flight: Discard and leave waits, then the save lands once', async ({ page }) => {
    const g = gate();
    const s = await openDesignerV4(page);
    const hits = await gatedCreate(page, s, g, 'ok');
    await startNewQuestion(page, 'Saved before leaving');
    await SAVE_Q(page).click();
    await expect.poll(() => hits.length).toBe(1);

    // Browser Back asks first (the question is held while it is being written).
    await page.goBack();
    const leave = page.getByTestId('leave-dialog');
    await expect(leave).toBeVisible();
    await expect(leave).toContainText(BUSY);
    await expect(leave.getByRole('button', { name: 'Discard and leave' })).toBeDisabled();
    await leave.getByRole('button', { name: 'Discard and leave' }).click({ force: true }).catch(() => undefined);
    await expect(leave).toBeVisible();

    g.open();
    // Once the save lands the prompt follows the new state: the question is saved, so there is
    // nothing left to discard (the post-limit review asked for this; it used to re-enable Discard).
    await expect(leave).toContainText('Your question was saved, so nothing will be lost.');
    await expect(leave.getByRole('button', { name: 'Discard and leave' })).toHaveCount(0);
    expect(hits).toHaveLength(1);
    expect(s.questions.map((x) => x.text)).toContain('Saved before leaving');
    await leave.getByRole('button', { name: 'Stay' }).click();
    await page.waitForTimeout(500);
    expect(hits).toHaveLength(1);
  });

  test('question-discard dialog open, then Keep editing and save: one POST, nothing discarded', async ({ page }) => {
    const s = await openDesignerV4(page);
    const hits = await gatedCreate(page, s, { promise: Promise.resolve(), open: () => {} }, 'ok');
    await startNewQuestion(page, 'Kept and saved');
    await outerExit(page);
    const dialog = page.getByTestId('question-discard-dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Keep editing' }).click();
    await expect(FIELD(page)).toHaveValue('Kept and saved');
    await SAVE_Q(page).click();
    await expect.poll(() => hits.length).toBe(1);
    await expect(page.getByLabel('Question text')).toHaveCount(0);
    expect(s.questions.map((x) => x.text)).toContain('Kept and saved');
  });
});
