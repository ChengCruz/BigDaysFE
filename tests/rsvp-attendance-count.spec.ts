/**
 * Attendance choice and party size must agree (Codex closure review, user-confirmed rule).
 *
 * | choice        | count     | expected                                                        |
 * | attending     | 0         | refused, "at least 1", input kept, never a decline, never 1     |
 * | attending     | 1..       | sent                                                            |
 * | not attending | 0         | sent as a decline                                               |
 * | not attending | typed n   | the count is dropped and 0 is sent                              |
 * | none chosen   | any       | asked to choose first                                           |
 *
 * The explicit choice travels as isAttending so the server can refuse a disagreeing pair (422).
 * Public form (v4) and the host's New / Edit RSVP modal. Mocked API; the request body is asserted,
 * not just the screen.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { gotoAuthenticated, mockPublicRsvp, MOCK_EVENT_GUID, PUBLIC_RSVP_SLUG, type PublicRsvpMock } from './helpers';

const ZERO = 'You chose attending, so enter at least 1 guest';

// ── Public form ─────────────────────────────────────────────────────────────

const SLUG_URL = `/rsvp/${PUBLIC_RSVP_SLUG}`;
const attendingRadio = (page: Page) => page.getByRole('radio', { name: 'Attending' });
const declinedRadio = (page: Page) => page.getByRole('radio', { name: "Can't attend" });
const paxInput = (page: Page) => page.getByLabel('Total attending, including you');
const sendButton = (page: Page) => page.getByRole('button', { name: /Send reply|Sending/ });

async function identity(page: Page) {
  await page.getByLabel('Full name').fill('Wong Family');
  await page.getByLabel('Phone number').fill('123456789');
}
async function answerRequired(page: Page) {
  await page.getByRole('radio', { name: 'Halal' }).check();
  await page.getByRole('checkbox', { name: 'Parking' }).check();
}
async function openPublic(page: Page, onCreate?: Parameters<typeof mockPublicRsvp>[1]['onCreate']): Promise<PublicRsvpMock> {
  const mock = await mockPublicRsvp(page, { onCreate });
  await page.goto(SLUG_URL);
  await expect(attendingRadio(page)).toBeAttached();
  return mock;
}

test.describe('public RSVP: attendance and party size agree', () => {
  test('attending + 0: refused with its own message, pax focused, input kept, nothing sent', async ({ page }) => {
    const mock = await openPublic(page);
    await attendingRadio(page).check({ force: true });
    await identity(page);
    await answerRequired(page);
    await paxInput(page).fill('0');
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-error-noOfPax')).toHaveText(ZERO);
    await expect(paxInput(page)).toBeFocused();
    await expect(paxInput(page)).toHaveValue('0');
    await expect(attendingRadio(page)).toBeChecked();
    await page.waitForTimeout(500);
    expect(mock.creates).toHaveLength(0);
  });

  test('attending + 1: sent as 1 with isAttending true', async ({ page }) => {
    const mock = await openPublic(page);
    await attendingRadio(page).check({ force: true });
    await identity(page);
    await answerRequired(page);
    await paxInput(page).fill('1');
    await sendButton(page).click();
    await expect.poll(() => mock.creates.length).toBe(1);
    expect(mock.creates[0].body).toMatchObject({ eventId: MOCK_EVENT_GUID, noOfPax: 1, isAttending: true });
  });

  test('not attending after typing a party size: 0 is sent with isAttending false', async ({ page }) => {
    const mock = await openPublic(page);
    await attendingRadio(page).check({ force: true });
    await paxInput(page).fill('3');
    await declinedRadio(page).check({ force: true });
    await identity(page);
    await sendButton(page).click();
    await expect.poll(() => mock.creates.length).toBe(1);
    expect(mock.creates[0].body).toMatchObject({ noOfPax: 0, isAttending: false });
  });

  test('attending -> not attending -> attending: the typed party size comes back, never the decline 0', async ({ page }) => {
    const mock = await openPublic(page);
    await attendingRadio(page).check({ force: true });
    await paxInput(page).fill('4');
    await declinedRadio(page).check({ force: true });
    await attendingRadio(page).check({ force: true });
    await expect(paxInput(page)).toHaveValue('4');
    await identity(page);
    await answerRequired(page);
    await sendButton(page).click();
    await expect.poll(() => mock.creates.length).toBe(1);
    expect(mock.creates[0].body).toMatchObject({ noOfPax: 4, isAttending: true });
  });

  test('nothing chosen: asked to choose first, nothing sent', async ({ page }) => {
    const mock = await openPublic(page);
    await identity(page);
    await sendButton(page).click();
    await expect(page.getByText('Please choose whether you can attend')).toBeVisible();
    await page.waitForTimeout(500);
    expect(mock.creates).toHaveLength(0);
  });

  test('the server refuses the pair (422 ATTENDANCE_COUNT_MISMATCH): shown as not accepted, input kept', async ({ page }) => {
    const mock = await openPublic(page, async (route: Route) => {
      await route.fulfill({ status: 422, json: { isSuccess: false, statusCode: 422, errorCode: 'ATTENDANCE_COUNT_MISMATCH', message: 'mismatch' } });
      return true;
    });
    await attendingRadio(page).check({ force: true });
    await identity(page);
    await answerRequired(page);
    await paxInput(page).fill('2');
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-submit-error')).toContainText("Some of your details weren't accepted");
    await expect(paxInput(page)).toHaveValue('2');
    expect(mock.creates).toHaveLength(1);
  });
});

// ── Host modal ──────────────────────────────────────────────────────────────

type Json = Record<string, unknown>;
interface Host { pax: number; creates: Json[]; updates: Json[]; refuseUpdate: boolean }

const detail = (h: Host): Json => ({
  rsvpGuid: 'r-wong', rsvpId: 901, eventGuid: MOCK_EVENT_GUID, guestName: 'Wong Family', name: 'Wong Family',
  noOfPax: h.pax, phoneNo: '60123456789', remarks: '', answers: [],
});

async function host(page: Page, pax: number): Promise<Host> {
  await gotoAuthenticated(page, '/app/rsvps');
  const h: Host = { pax, creates: [], updates: [], refuseUpdate: false };
  await page.route('**/__mock_api__/**', async (route) => {
    const u = route.request().url();
    const method = route.request().method();
    if (method === 'POST' && /\/rsvp\/Create$/i.test(u)) {
      h.creates.push(JSON.parse(route.request().postData() ?? '{}'));
      return route.fulfill({ status: 200, json: { isSuccess: true, statusCode: 200, data: crypto.randomUUID() } });
    }
    if (method === 'POST' && /\/rsvp\/Update$/i.test(u)) {
      const body = JSON.parse(route.request().postData() ?? '{}') as Json;
      h.updates.push(body);
      if (h.refuseUpdate) {
        return route.fulfill({ status: 422, json: { isSuccess: false, statusCode: 422, errorCode: 'ATTENDANCE_COUNT_MISMATCH', message: 'Attending was chosen, so the number of guests must be at least 1.' } });
      }
      h.pax = Number(body.noOfPax);
      return route.fulfill({ status: 200, json: { isSuccess: true, statusCode: 200, data: true } });
    }
    if (method !== 'GET') return route.fallback();
    if (/\/rsvp\/GetRsvp\/Detail\//i.test(u)) return route.fulfill({ status: 200, json: { isSuccess: true, data: detail(h) } });
    if (/\/rsvp\/GetRsvp\/List\//i.test(u)) return route.fulfill({ status: 200, json: { isSuccess: true, data: [detail(h)] } });
    if (/\/Guest\/ByEvent\//i.test(u)) return route.fulfill({ status: 200, json: { isSuccess: true, data: [] } });
    if (/\/question\/GetQuestions\//i.test(u)) return route.fulfill({ status: 200, json: { isSuccess: true, data: [] } });
    if (/\/event\/eventRsvp(Internal)?\//i.test(u)) return route.fulfill({ status: 200, json: { isSuccess: true, data: { questions: [] } } });
    return route.fallback();
  });
  await page.reload();
  await page.waitForLoadState('networkidle');
  return h;
}

const form = (page: Page) => page.locator('form').filter({ hasText: 'Guest Name' });
const hostPax = (page: Page) => form(page).getByRole('spinbutton');
const attending = (page: Page) => form(page).getByRole('radio', { name: 'Attending', exact: true });
const notAttending = (page: Page) => form(page).getByRole('radio', { name: 'Not attending' });

async function openEdit(page: Page) {
  await page.evaluate(() => {
    window.history.pushState({}, '', '/app/rsvps/r-wong/edit');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(form(page)).toBeVisible();
}

test.describe('host RSVP modal: an explicit Attending / Not attending choice', () => {
  test('new reply, attending + 0: refused with its own message, focused, nothing sent; 1 then saves', async ({ page }) => {
    const h = await host(page, 5);
    await page.getByRole('button', { name: /New RSVP/ }).first().click();
    await expect(form(page)).toBeVisible();
    await expect(attending(page)).toBeChecked();
    await form(page).getByLabel('Guest Name').fill('Tan Family');
    await form(page).getByPlaceholder('e.g. 123456789').fill('123456789');
    await hostPax(page).fill('0');
    await form(page).getByRole('button', { name: 'Create' }).click();
    await expect(form(page).getByText(ZERO)).toBeVisible();
    await expect(hostPax(page)).toBeFocused();
    await expect(hostPax(page)).toHaveValue('0');
    await expect(attending(page)).toBeChecked(); // a typed 0 never flips the choice
    await page.waitForTimeout(400);
    expect(h.creates).toHaveLength(0);

    await hostPax(page).fill('1');
    await form(page).getByRole('button', { name: 'Create' }).click();
    await expect.poll(() => h.creates.length).toBe(1);
    expect(h.creates[0]).toMatchObject({ guestName: 'Tan Family', noOfPax: 1, isAttending: true });
  });

  test('edit 5, choose Not attending: the pax field goes away and 0 is sent with isAttending false', async ({ page }) => {
    const h = await host(page, 5);
    await openEdit(page);
    await expect(attending(page)).toBeChecked();
    await expect(hostPax(page)).toHaveValue('5');
    await notAttending(page).check();
    await expect(hostPax(page)).toHaveCount(0);
    await form(page).getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => h.updates.length).toBe(1);
    expect(h.updates[0]).toMatchObject({ rsvpGuid: 'r-wong', noOfPax: 0, isAttending: false });
  });

  test('edit 5: Not attending then Attending again brings 5 back, never the decline 0', async ({ page }) => {
    const h = await host(page, 5);
    await openEdit(page);
    await notAttending(page).check();
    await attending(page).check();
    await expect(hostPax(page)).toHaveValue('5');
    await form(page).getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => h.updates.length).toBe(1);
    expect(h.updates[0]).toMatchObject({ noOfPax: 5, isAttending: true });
  });

  test('edit a declined reply: starts as Not attending; Attending needs a count of at least 1', async ({ page }) => {
    const h = await host(page, 0);
    await openEdit(page);
    await expect(notAttending(page)).toBeChecked();
    await attending(page).check();
    await expect(hostPax(page)).toHaveValue('');
    await form(page).getByRole('button', { name: 'Save' }).click();
    await expect(form(page).getByText('Number of pax is required')).toBeVisible();
    await hostPax(page).fill('0');
    await form(page).getByRole('button', { name: 'Save' }).click();
    await expect(form(page).getByText(ZERO)).toBeVisible();
    await page.waitForTimeout(400);
    expect(h.updates).toHaveLength(0);
    await hostPax(page).fill('2');
    await form(page).getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => h.updates.length).toBe(1);
    expect(h.updates[0]).toMatchObject({ noOfPax: 2, isAttending: true });
  });

  test('the server refuses with HTTP 422: its message is shown and the typed values are kept', async ({ page }) => {
    const h = await host(page, 5);
    h.refuseUpdate = true;
    await openEdit(page);
    await hostPax(page).fill('3');
    await form(page).getByRole('button', { name: 'Save' }).click();
    await expect(form(page).getByTestId('rsvp-modal-error')).toHaveText('Attending was chosen, so the number of guests must be at least 1.');
    await expect(hostPax(page)).toHaveValue('3');
    expect(h.updates).toHaveLength(1);
  });
});
