/**
 * R-013 (offline submit is never queued) and R-006 (host edit keys every answer
 * by questionId), plus the legacy /app/rsvps/:id/edit route and host write
 * refusals. All mocked: no real backend is involved.
 *
 * Not covered: the G02 fixture replaces Guest data, so it does not validate real
 * check-in or legacy QR flows (those belong to the deferred R-016).
 */
import { test, expect, type Page } from '@playwright/test';
import { gotoAuthenticated, mockPublicRsvp, MOCK_EVENT_GUID, PUBLIC_RSVP_SLUG } from './helpers';

type Json = Record<string, unknown>;

// ── R-013: offline ────────────────────────────────────────────────────────────

test.describe('R-013: offline submit is refused, never queued', () => {
  const url = `/rsvp/${PUBLIC_RSVP_SLUG}`;
  async function fill(page: Page) {
    await page.getByRole('radio', { name: 'Attending' }).check({ force: true });
    await page.getByLabel('Full name').fill('Wong Family');
    await page.getByLabel('Phone number').fill('123456789');
    await page.getByLabel('Total attending, including you').fill('5');
    await page.getByRole('radio', { name: 'Halal' }).check();
    await page.getByRole('checkbox', { name: 'Parking' }).check();
    await page.getByRole('checkbox', { name: 'Baby chair' }).check();
  }
  const send = (page: Page) => page.getByRole('button', { name: /Send reply|Sending/ });

  test('offline submit shows a message, keeps input, sends nothing, and does not fire on reconnect', async ({ page, context }) => {
    test.setTimeout(45_000);
    const mock = await mockPublicRsvp(page);
    await page.goto(url);
    await fill(page);

    await context.setOffline(true);
    await send(page).click();
    await expect(page.getByTestId('rsvp-submit-error')).toHaveAttribute('data-kind', 'offline');
    await expect(page.getByTestId('rsvp-submit-error')).toContainText("You're offline");
    await expect(page.getByLabel('Full name')).toHaveValue('Wong Family');
    await expect(page.getByLabel('Total attending, including you')).toHaveValue('5');
    await expect(page.getByRole('radio', { name: 'Halal' })).toBeChecked();
    // The button is usable again (not stuck on "Sending...").
    await expect(page.getByRole('button', { name: 'Send reply' })).toBeEnabled();
    expect(mock.creates).toHaveLength(0);

    await context.setOffline(false);
    await page.waitForTimeout(1500);
    expect(mock.creates, 'reconnecting must not send by itself').toHaveLength(0);
    await expect(page.getByTestId('rsvp-success')).toHaveCount(0);

    await send(page).click();
    await expect(page.getByTestId('rsvp-success')).toBeVisible();
    expect(mock.creates).toHaveLength(1);
    expect(mock.creates[0].body).toMatchObject({ guestName: 'Wong Family', noOfPax: 5 });
  });
});

// ── R-006: host edit keyed by questionId ──────────────────────────────────────

const Q = (questionId: number, text: string, order: number): Json => ({
  questionId, eventGuid: MOCK_EVENT_GUID, text, type: 0, options: '', order, isRequired: false, isActive: true,
});
// Two titles that collapse to the same slug ("meal_choice") under the old title-derived key.
const Q1 = Q(1, 'Meal choice', 1);
const Q2 = Q(2, 'Meal_choice', 2);

const detail = (): Json => ({
  rsvpGuid: 'r-wong', rsvpId: 901, eventGuid: MOCK_EVENT_GUID, guestName: 'Wong Family', name: 'Wong Family',
  noOfPax: 5, phoneNo: '60123456789', remarks: '',
  answers: [{ answerId: 'a1', questionId: 1, text: 'Chicken' }, { answerId: 'a2', questionId: 2, text: 'Fish' }],
});

interface HostMock { updates: Json[]; detailCalls: string[] }

async function hostMock(page: Page, opts: { updateReply?: Json; detailFailures?: number; detailReply?: Json } = {}): Promise<HostMock> {
  const m: HostMock = { updates: [], detailCalls: [] };
  await page.route('**/__mock_api__/**', async (route) => {
    const u = route.request().url();
    const method = route.request().method();
    if (method === 'POST' && /\/rsvp\/Update$/i.test(u)) {
      m.updates.push(JSON.parse(route.request().postData() ?? '{}') as Json);
      return route.fulfill({ status: 200, json: opts.updateReply ?? { isSuccess: true, statusCode: 200, data: true } });
    }
    if (method !== 'GET') return route.fallback();
    if (/\/rsvp\/GetRsvp\/Detail\//i.test(u)) {
      m.detailCalls.push(new URL(u).pathname.replace(/^.*__mock_api__/, ''));
      if (m.detailCalls.length <= (opts.detailFailures ?? 0)) return route.fulfill({ status: 500, json: { isSuccess: false } });
      return route.fulfill({ status: 200, json: opts.detailReply ?? { isSuccess: true, data: detail() } });
    }
    if (/\/rsvp\/GetRsvp\/List\//i.test(u)) return route.fulfill({ status: 200, json: { isSuccess: true, data: [detail()] } });
    if (/\/Guest\/ByEvent\//i.test(u)) return route.fulfill({ status: 200, json: { isSuccess: true, data: [] } });
    if (/\/question\/GetQuestions\//i.test(u)) return route.fulfill({ status: 200, json: { isSuccess: true, data: [Q1, Q2] } });
    if (/\/event\/eventRsvp(Internal)?\//i.test(u)) return route.fulfill({ status: 200, json: { isSuccess: true, data: { questions: [Q1, Q2] } } });
    return route.fallback();
  });
  return m;
}

async function openListEdit(page: Page, m: HostMock) {
  void m;
  await page.locator('.st-expand').first().click();
  await page.getByRole('button', { name: 'Edit RSVP' }).click();
  const form = page.locator('form').filter({ hasText: 'Guest Name' });
  await expect(form).toBeVisible();
  return form;
}

test.describe('R-006: colliding question titles keep separate answers', () => {
  test('editing only the pax writes both questionIds with their ORIGINAL distinct answers', async ({ page }) => {
    await gotoAuthenticated(page, '/app/rsvps');
    const m = await hostMock(page);
    await page.reload();
    await page.waitForLoadState('networkidle');
    const form = await openListEdit(page, m);
    await expect(form.locator('#rsvp-modal-q-1')).toHaveValue('Chicken');
    await expect(form.locator('#rsvp-modal-q-2')).toHaveValue('Fish');
    await form.getByRole('spinbutton').fill('4');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => m.updates.length).toBe(1);
    expect(m.updates[0]).toMatchObject({
      rsvpGuid: 'r-wong',
      noOfPax: 4,
      answers: [{ questionId: '1', text: 'Chicken' }, { questionId: '2', text: 'Fish' }],
    });
  });

  test('editing one answer changes only that one', async ({ page }) => {
    await gotoAuthenticated(page, '/app/rsvps');
    const m = await hostMock(page);
    await page.reload();
    await page.waitForLoadState('networkidle');
    const form = await openListEdit(page, m);
    await form.locator('#rsvp-modal-q-2').fill('Beef');
    await expect(form.locator('#rsvp-modal-q-1')).toHaveValue('Chicken');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => m.updates.length).toBe(1);
    expect(m.updates[0].answers).toEqual([{ questionId: '1', text: 'Chicken' }, { questionId: '2', text: 'Beef' }]);
  });
});

// ── Host write: an explicit refusal is never "saved" ──────────────────────────

test.describe('host writes: only isSuccess true (and data not false) counts as saved', () => {
  for (const [name, reply] of [
    ['isSuccess true with data false', { isSuccess: true, statusCode: 200, data: false }],
    ['isSuccess false', { isSuccess: false, statusCode: 200, message: 'Nope.' }],
    ['no isSuccess at all', { statusCode: 200, data: true }],
  ] as [string, Json][]) {
    test(`${name} keeps the modal open with an error`, async ({ page }) => {
      await gotoAuthenticated(page, '/app/rsvps');
      const m = await hostMock(page, { updateReply: reply });
      await page.reload();
      await page.waitForLoadState('networkidle');
      const form = await openListEdit(page, m);
      await form.getByRole('spinbutton').fill('3');
      await form.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByTestId('rsvp-modal-error')).toBeVisible();
      await expect(form).toBeVisible();
      await expect(form.getByRole('spinbutton')).toHaveValue('3');
    });
  }
});

// ── Legacy direct route /app/rsvps/:id/edit ───────────────────────────────────

test.describe('legacy route /app/rsvps/:id/edit', () => {
  test('reads the BE detail URL, shows existing answers, writes them back by questionId', async ({ page }) => {
    await gotoAuthenticated(page, '/app/rsvps');
    const m = await hostMock(page);
    await page.goto('/app/rsvps/r-wong/edit');
    const form = page.locator('form').filter({ hasText: 'Guest Name' });
    await expect(form).toBeVisible();
    expect(m.detailCalls[0]).toMatch(new RegExp(`/rsvp/GetRsvp/Detail/r-wong/${MOCK_EVENT_GUID}$`, 'i'));
    await expect(form.locator('#rsvp-modal-q-1')).toHaveValue('Chicken');
    await expect(form.locator('#rsvp-modal-q-2')).toHaveValue('Fish');
    await form.getByRole('spinbutton').fill('2');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => m.updates.length).toBe(1);
    expect(m.updates[0]).toMatchObject({
      rsvpGuid: 'r-wong',
      noOfPax: 2,
      answers: [{ questionId: '1', text: 'Chicken' }, { questionId: '2', text: 'Fish' }],
    });
  });

  test('a failed load shows an error with Retry, never an editable empty form; Retry recovers', async ({ page }) => {
    await gotoAuthenticated(page, '/app/rsvps');
    const m = await hostMock(page, { detailFailures: 1 });
    await page.goto('/app/rsvps/r-wong/edit');
    await expect(page.getByTestId('rsvp-edit-load-error')).toBeVisible();
    await expect(page.getByLabel('Guest Name')).toHaveCount(0);
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByLabel('Guest Name')).toHaveValue('Wong Family');
    expect(m.updates).toHaveLength(0);
  });

  test('an HTTP 200 refusal on load is a load error too', async ({ page }) => {
    await gotoAuthenticated(page, '/app/rsvps');
    await hostMock(page, { detailReply: { isSuccess: false, statusCode: 404, message: 'Rsvp not found.' } });
    await page.goto('/app/rsvps/r-wong/edit');
    await expect(page.getByTestId('rsvp-edit-load-error')).toContainText('Rsvp not found.');
    await expect(page.getByLabel('Guest Name')).toHaveCount(0);
  });
});
