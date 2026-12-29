/**
 * R-008 (final pass), all mocked.
 *
 * 1. A prompt opened while a question save is still in flight (leave via Back,
 *    event switch) follows the CURRENT state once that save lands: it must not
 *    say the saved question will be lost, and if the design itself is still
 *    unsaved the design protection stays (Save draft / Discard).
 * 2. Restore and Delete-for-good are refused while offline and are never sent
 *    by themselves on reconnect, even after the host left the page.
 *
 * Saves are held with the mock's questionWriteGate and released by the test,
 * never by a timer. Desktop, tablet and phone; the event switch is desktop-only
 * (the switcher sits in the desktop navbar), the breakpoint case resizes.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { openDesignerV4, q, EVENT_WITH_SLUG, type Srv } from './designer-v4-mock';
import { MOCK_EVENT_2, MOCK_EVENT_2_GUID, MOCK_USER } from './helpers';

const CANVAS = (page: Page) => page.locator('[data-tour="designer-canvas"]');
const STATUS = (page: Page) => page.getByTestId('save-status');
const isNarrow = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;
const scope = (page: Page) => (isNarrow(page) ? page.getByTestId('questions-drawer') : page);
const BUSY = 'A question is still being saved. Wait for it to finish, then try again.';
const SAVED = 'Your question was saved, so nothing will be lost.';
const LOSS = /would lose|will lose|would be lost|is dropped|not saved yet|typed into a question/i;

function gate() {
  let open!: () => void;
  const promise = new Promise<void>((r) => { open = r; });
  return { promise, open };
}

async function editBody(page: Page, value: string) {
  await CANVAS(page).locator('[data-block-id="tx1"]').click();
  if (isNarrow(page)) {
    await page.getByTestId('tab-properties').click();
    const sheet = page.getByTestId('properties-sheet');
    await sheet.locator('textarea').first().fill(value);
    await sheet.getByRole('button', { name: 'Close properties' }).click();
  } else {
    await page.locator('[data-tour="designer-right-panel"] textarea').first().fill(value);
  }
  await expect(STATUS(page)).toContainText(/Unsaved changes/);
}

/** Types a new question and presses Save; the mock holds the Create until the gate opens. */
async function startHeldQuestionSave(page: Page, s: Srv, text: string) {
  await page.getByTestId('left-tab-questions').click();
  await scope(page).getByRole('button', { name: 'Add question' }).click();
  await scope(page).getByLabel('Question text').fill(text);
  await scope(page).getByRole('button', { name: 'Save question' }).click();
  await expect.poll(() => s.questionWrites.filter((w) => /Create/i.test(w.path)).length).toBe(1);
}

const creates = (s: Srv) => s.questionWrites.filter((w) => /Create/i.test(w.path));

test.describe('R-008: a prompt opened during a slow question save follows the current state', () => {
  test('Back during the save, design clean: after it lands the dialog says saved and Leave just leaves', async ({ page }) => {
    const g = gate();
    const s = await openDesignerV4(page, { questionWriteGate: g.promise });
    await startHeldQuestionSave(page, s, 'Parking needed?');

    await page.goBack();
    const leave = page.getByTestId('leave-dialog');
    await expect(leave).toBeVisible();
    await expect(leave).toContainText(BUSY);

    g.open();
    await expect(leave).toContainText(SAVED);
    await expect(leave).not.toContainText(LOSS);
    await expect(leave.getByRole('button', { name: 'Discard and leave' })).toHaveCount(0);
    expect(s.questions.map((x) => x.text)).toContain('Parking needed?');

    await leave.getByRole('button', { name: 'Leave' }).click();
    await expect(page).not.toHaveURL(/designer-v4/);
    expect(creates(s)).toHaveLength(1);
  });

  test('Back during the save with the design unsaved: after it lands only the design is protected', async ({ page }) => {
    const g = gate();
    const s = await openDesignerV4(page, { questionWriteGate: g.promise });
    await editBody(page, 'Design edit, not saved');
    await startHeldQuestionSave(page, s, 'Shuttle from hotel?');

    await page.goBack();
    const leave = page.getByTestId('leave-dialog');
    await expect(leave).toContainText(BUSY);
    await expect(leave.getByRole('button', { name: /Save draft and leave/ })).toBeDisabled();

    g.open();
    await expect(leave).toContainText('You have changes to this RSVP design that are not saved. Leaving now will lose them.');
    await expect(leave).not.toContainText(/question/i);
    await expect(leave.getByRole('button', { name: 'Save draft and leave', exact: true })).toBeEnabled();
    await expect(leave.getByRole('button', { name: 'Discard and leave' })).toBeEnabled();

    await leave.getByRole('button', { name: 'Save draft and leave', exact: true }).click();
    await expect(page).not.toHaveURL(/designer-v4/);
    expect(s.designPosts).toHaveLength(1);
    expect(creates(s)).toHaveLength(1);
  });

  test('crossing the breakpoint while the save is in flight, then Back: the dialog updates when it lands', async ({ page }) => {
    test.skip(isNarrow(page), 'starts wide and resizes to a phone');
    const g = gate();
    const s = await openDesignerV4(page, { questionWriteGate: g.promise });
    await startHeldQuestionSave(page, s, 'Kids menu?');
    await page.setViewportSize({ width: 375, height: 812 });
    // The unfinished question follows into the phone drawer.
    await expect(page.getByTestId('questions-drawer')).toBeVisible();

    await page.goBack();
    const leave = page.getByTestId('leave-dialog');
    await expect(leave).toContainText(BUSY);
    g.open();
    await expect(leave).toContainText(SAVED);
    await expect(leave).not.toContainText(LOSS);
    await leave.getByRole('button', { name: 'Stay' }).click();
    await expect(leave).toHaveCount(0);
    expect(creates(s)).toHaveLength(1);
  });
});

/** Event B in the switcher, otherwise the same mock answers. */
async function addEventB(page: Page) {
  const EVENT_B = { ...MOCK_EVENT_2, userGuid: MOCK_USER.userGuid, eventName: 'B-MARK Birthday', title: 'B-MARK Birthday' };
  await page.route('**/__mock_api__/**', async (route: Route) => {
    const url = route.request().url();
    if (route.request().method() !== 'GET') return route.fallback();
    if (/\/event\/GetEventByGuid\//i.test(url)) {
      return route.fulfill({ status: 200, json: { isSuccess: true, data: url.includes(MOCK_EVENT_2_GUID) ? EVENT_B : EVENT_WITH_SLUG } });
    }
    if (/\/event\//i.test(url) && !/\/event\/eventRsvp/i.test(url)) {
      return route.fulfill({ status: 200, json: { isSuccess: true, data: [EVENT_WITH_SLUG, EVENT_B] } });
    }
    return route.fallback();
  });
  await page.reload();
  await page.waitForLoadState('networkidle');
}

const switchTo = async (page: Page, title: string) => {
  await page.locator('button[aria-haspopup="listbox"]').first().dispatchEvent('click');
  await page.getByRole('option').filter({ hasText: title }).getByRole('button').dispatchEvent('click');
};

test.describe('R-008: the event-switch prompt follows the current state', () => {
  test.beforeEach(({ page }) => test.skip((page.viewportSize()?.width ?? 0) < 1024, 'the event switcher sits in the desktop navbar'));

  test('switch during the save, design clean: after it lands the prompt says saved and Switch event switches', async ({ page }) => {
    const g = gate();
    const s = await openDesignerV4(page, { questionWriteGate: g.promise });
    await addEventB(page);
    await startHeldQuestionSave(page, s, 'Bring a plus one?');

    await switchTo(page, 'B-MARK Birthday');
    const dialog = page.getByTestId('switch-event-dialog');
    await expect(dialog).toContainText(BUSY);
    await expect(dialog.getByRole('button', { name: 'Discard and switch' })).toBeDisabled();

    g.open();
    await expect(dialog).toContainText(SAVED);
    await expect(dialog).not.toContainText(LOSS);
    await expect(dialog.getByRole('button', { name: 'Discard and switch' })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Switch event' }).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => localStorage.getItem('eventId'))).toBe(MOCK_EVENT_2_GUID);
    expect(creates(s)).toHaveLength(1);
  });

  test('switch during the save with the design unsaved: after it lands only the design is protected', async ({ page }) => {
    const g = gate();
    const s = await openDesignerV4(page, { questionWriteGate: g.promise });
    await addEventB(page);
    await editBody(page, 'Design edit before switching');
    await startHeldQuestionSave(page, s, 'Vegetarian?');

    await switchTo(page, 'B-MARK Birthday');
    const dialog = page.getByTestId('switch-event-dialog');
    await expect(dialog).toContainText(BUSY);

    g.open();
    await expect(dialog).toContainText('You have unsaved changes to this RSVP design. Switching events now would lose them.');
    await expect(dialog).not.toContainText(/question/i);
    await expect(dialog.getByRole('button', { name: 'Save draft and switch', exact: true })).toBeEnabled();
    await dialog.getByRole('button', { name: 'Stay on this event' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(STATUS(page)).toContainText(/Unsaved changes/);
    expect(s.designPosts).toHaveLength(0);
    expect(creates(s)).toHaveLength(1);
  });
});

test.describe('R-008: Restore and Delete-for-good are refused offline, never sent on reconnect', () => {
  const HIDDEN = 'Old shuttle question';
  const init = () => ({ questions: [q(1, 'Dietary preference'), q(2, 'Any allergies?'), q(4, HIDDEN, { isActive: false })] });
  const writes = (s: Srv, kind: RegExp) => s.questionWrites.filter((w) => kind.test(w.path));

  async function openQuestions(page: Page) {
    await page.getByTestId('left-tab-questions').click();
    await expect(scope(page).getByText(`Hidden (1)`)).toBeVisible();
  }

  async function reconnect(page: Page, context: import('@playwright/test').BrowserContext) {
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    // A paused write would be sent right here; give it every chance.
    await page.waitForTimeout(1500);
  }

  test('Restore offline: refused in place with an offline message; reconnect sends nothing; online it works', async ({ page, context }) => {
    const s = await openDesignerV4(page, init());
    await openQuestions(page);
    await context.setOffline(true);
    await scope(page).getByRole('button', { name: `Restore ${HIDDEN}` }).click();
    await expect(scope(page).getByText('You are offline, so that question was not restored. Reconnect, then try again.')).toBeVisible();
    await expect(scope(page).getByRole('button', { name: `Restore ${HIDDEN}` })).toBeEnabled();
    await reconnect(page, context);
    expect(writes(s, /Activate/i)).toHaveLength(0);

    await scope(page).getByRole('button', { name: `Restore ${HIDDEN}` }).click();
    await expect.poll(() => writes(s, /Activate/i).length).toBe(1);
  });

  test('Delete for good offline: the confirm refuses with an offline message; reconnect sends nothing', async ({ page, context }) => {
    const s = await openDesignerV4(page, init());
    await openQuestions(page);
    await context.setOffline(true);
    await scope(page).getByRole('button', { name: `Delete ${HIDDEN}` }).click();
    await page.getByRole('button', { name: 'Delete for good' }).click();
    await expect(scope(page).getByText('You are offline, so the question was not deleted. Reconnect, then try again.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Delete for good' })).toHaveCount(0);
    await reconnect(page, context);
    expect(writes(s, /Delete/i)).toHaveLength(0);
    await expect(scope(page).getByText(`Hidden (1)`)).toBeVisible();
  });

  test('offline Restore and Delete, then leave the page, then reconnect: still nothing is sent', async ({ page, context }) => {
    const s = await openDesignerV4(page, { ...init(), live: 3 });
    await openQuestions(page);
    await context.setOffline(true);
    await scope(page).getByRole('button', { name: `Restore ${HIDDEN}` }).click();
    await expect(scope(page).getByText(/You are offline, so that question was not restored/)).toBeVisible();
    await scope(page).getByRole('button', { name: `Delete ${HIDDEN}` }).click();
    await page.getByRole('button', { name: 'Delete for good' }).click();
    await expect(scope(page).getByText(/You are offline, so the question was not deleted/)).toBeVisible();

    // Nothing is unsaved, so the Share panel's in-app link leaves without a prompt. It is an in-SPA
    // navigation: the query client (where a paused write would wait) survives the leave.
    if (isNarrow(page)) await page.getByTestId('questions-drawer').getByRole('button', { name: 'Close questions' }).click();
    await page.getByRole('button', { name: /^(Share|View live)$/ }).click();
    await page.getByTestId('share-panel').getByRole('link', { name: 'Go to replies' }).click();
    await expect(page).not.toHaveURL(/designer-v4/);
    await expect(page.getByTestId('leave-dialog')).toHaveCount(0);
    await reconnect(page, context);
    expect(writes(s, /Activate|Delete/i)).toHaveLength(0);
  });
});
