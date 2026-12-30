/**
 * Host-side reply summary (spec section 9, J08; checks G01, G02, G03, Q01).
 *
 * MOCKED: every response here is a fixture, none of it proves what the real
 * backend returns. The BE-side facts the fixtures rely on (a decline has an RSVP
 * but no Guest row; a host edit 3 -> 0 soft-deletes the guest and 0 -> 2
 * restores the same row without its old table) were verified from the BE
 * source, not from a live call.
 */
import { test, expect, type Page } from '@playwright/test';
import { gotoAuthenticated, MOCK_EVENT_GUID } from './helpers';

async function forceCoupleMode(page: Page) {
  await page.addInitScript(() => localStorage.setItem('uiMode', 'couple'));
}

type Json = Record<string, unknown>;

const rsvp = (guid: string, name: string, pax: number, answers: Json[] = []): Json => ({
  rsvpGuid: guid,
  rsvpId: 900 + guid.length, // the int RsvpId the app must never join on
  eventGuid: MOCK_EVENT_GUID,
  guestName: name,
  noOfPax: pax,
  phoneNo: '0123456789',
  remarks: '',
  answers,
});

const guest = (id: string, name: string, pax: number, rsvpId?: string, tableId?: string): Json => ({
  guestId: id,
  name,
  pax,
  rsvpId,
  tableId: tableId ?? null,
  eventGuid: MOCK_EVENT_GUID,
  guestIndex: 0,
  flag: 'Family',
});

/** Spec section 9 fixture: Wong 5, Tan 0 (declined, no Guest row), Lee 2, manual guest 3, all unseated. */
const G01_RSVPS = [rsvp('r-wong', 'Wong Family', 5), rsvp('r-tan', 'Tan Family', 0), rsvp('r-lee', 'Lee Family', 2)];
const G01_GUESTS = [
  guest('g-wong', 'Wong Family', 5, 'r-wong'),
  guest('g-lee', 'Lee Family', 2, 'r-lee'),
  guest('g-manual', 'Uncle Manual', 3),
];

interface Server {
  rsvps: Json[];
  guests: Json[];
  questions?: Json[];
  /** Force a status for the question list (to simulate load failure). */
  questionsStatus?: number;
}

/** Layer fixtures over mockApi. Reads the live `server` object so a test can change it between reloads. */
async function serve(page: Page, server: Server) {
  await page.route('**/__mock_api__/**', async (route) => {
    const url = route.request().url();
    const method = route.request().method();
    if (method !== 'GET') return route.fallback();
    if (/\/rsvp\/GetRsvp\/List\//i.test(url)) {
      return route.fulfill({ status: 200, json: { isSuccess: true, data: server.rsvps } });
    }
    if (/\/Guest\/ByEvent\//i.test(url)) {
      return route.fulfill({ status: 200, json: { isSuccess: true, data: server.guests } });
    }
    if (/\/question\/GetQuestions\//i.test(url)) {
      if (server.questionsStatus && server.questionsStatus >= 400) {
        return route.fulfill({ status: server.questionsStatus, json: { isSuccess: false } });
      }
      return route.fulfill({ status: 200, json: { isSuccess: true, data: server.questions ?? [] } });
    }
    if (/\/event\/eventRsvp\//i.test(url)) {
      return route.fulfill({ status: 200, json: { isSuccess: true, data: { questions: [] } } });
    }
    return route.fallback();
  });
}

async function openCouple(page: Page, server: Server) {
  await forceCoupleMode(page);
  await gotoAuthenticated(page, '/app/guests');
  await serve(page, server);
  await page.reload();
  await page.waitForLoadState('networkidle');
}

const figures = (page: Page) => page.getByTestId('guest-stats').locator('.st-metrics > div');
const breakdown = (page: Page) => page.getByTestId('guest-stats').locator('.st-detail');
const guestRow = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(name) }).first();

/** Seats needed, without a table, replies, then the breakdown's text (read without opening it). */
async function expectSummary(page: Page, seats: number, noTable: number, replies: number, coming: number, declined: number) {
  await expect(figures(page)).toContainText([`${seats}Seats needed`, `${noTable}Without a table`, `${replies}Replies`]);
  await expect(breakdown(page)).toContainText(new RegExp(`coming · ${coming} seats? · ${declined} declined`));
  await expect(breakdown(page)).toContainText(`${seats - noTable} seated · ${noTable} without a table.`);
}

test.describe('G01: Couple mode summary uses RSVP rows for replies and pax for people', () => {
  test('Wong 5, Tan 0, Lee 2, guest without RSVP 3 => Replies 3, coming 7, declined 1, seats 10', async ({ page }) => {
    await openCouple(page, { rsvps: G01_RSVPS, guests: G01_GUESTS });

    // Replies is 3, not 4 (a guest without an RSVP is not a reply); the decline adds no seat.
    await expectSummary(page, 10, 10, 3, 7, 1);
    await expect(breakdown(page)).toContainText('1 guest without an RSVP · 3 seats.');
    await expect(page.locator('body')).not.toContainText('Added by you');

    // No invented reply rate or pending figure: the invite count is unknown.
    await expect(page.locator('body')).not.toContainText(/pending|reply rate|response rate/i);
    // The guest without an RSVP is listed once, and the decline is still shown.
    await expect(guestRow(page, 'Uncle Manual')).toContainText('No RSVP');
    await expect(guestRow(page, 'Tan Family')).toContainText('Declined');
    await expect(page.locator('li')).toHaveCount(4);
  });

  test('seating Wong leaves 5 people without a table (Wong 5 seated)', async ({ page }) => {
    await openCouple(page, {
      rsvps: G01_RSVPS,
      guests: [guest('g-wong', 'Wong Family', 5, 'r-wong', 'tbl-1'), G01_GUESTS[1], G01_GUESTS[2]],
    });
    await expectSummary(page, 10, 5, 3, 7, 1);
  });
});

test.describe('G01: Planner mode shows the same numbers on the RSVPs page', () => {
  test('Replies 3, People coming 7, Declined 1 (manual guest is not an RSVP)', async ({ page }) => {
    await gotoAuthenticated(page, '/app/rsvps');
    await serve(page, { rsvps: G01_RSVPS, guests: G01_GUESTS });
    await page.reload();
    await page.waitForLoadState('networkidle');

    await expect(page.locator('[data-tour="rsvps-stats"] .st-metrics > div')).toContainText(['3Replies', '7People coming', '1Declined']);
  });

  test('Guests page keeps a decline-free row count and keeps a real 0 pax at 0', async ({ page }) => {
    await gotoAuthenticated(page, '/app/guests');
    await serve(page, {
      rsvps: G01_RSVPS,
      guests: [...G01_GUESTS, guest('g-zero', 'Zero Pax', 0, 'r-zero')],
    });
    await page.reload();
    await page.waitForLoadState('networkidle');
    // 4 Guest rows (a row count) ...
    const total = page.locator('[data-tour="guests-stats"] .st-metrics > div').first();
    await expect(total).toContainText('4Total parties');
    // ... and the pax-0 row says 0, not the old `|| 1` fallback: a cell in the table, "0 pax" on a narrow row.
    const zero = page.getByTestId('guest-row').filter({ hasText: 'Zero Pax' });
    await expect(zero.getByText(/^(0|Other · 0 pax)$/)).toBeVisible();
  });
});

test.describe('G02: host edits 5 -> 3 -> 0 -> 2 follow the server, not a cached guess', () => {
  test('stats, row state and table follow each server answer', async ({ page }) => {
    const server: Server = {
      rsvps: [rsvp('r-wong', 'Wong Family', 5), rsvp('r-lee', 'Lee Family', 2)],
      guests: [guest('g-wong', 'Wong Family', 5, 'r-wong', 'tbl-1'), guest('g-lee', 'Lee Family', 2, 'r-lee')],
    };
    await openCouple(page, server);
    await expectSummary(page, 7, 2, 2, 7, 0);

    // 5 -> 3: same guest row, still seated.
    server.rsvps = [rsvp('r-wong', 'Wong Family', 3), server.rsvps[1]];
    server.guests = [guest('g-wong', 'Wong Family', 3, 'r-wong', 'tbl-1'), server.guests[1]];
    await page.reload();
    await page.waitForLoadState('networkidle');
    await expectSummary(page, 5, 2, 2, 5, 0);
    await expect(guestRow(page, 'Wong Family')).toContainText('3 seats');

    // 3 -> 0: the BE soft-deletes the Guest row. The RSVP stays and still counts as a reply.
    server.rsvps = [rsvp('r-wong', 'Wong Family', 0), server.rsvps[1]];
    server.guests = [server.guests[1]];
    await page.reload();
    await page.waitForLoadState('networkidle');
    await expectSummary(page, 2, 2, 2, 2, 1);
    await expect(guestRow(page, 'Wong Family')).toContainText('Declined');

    // 0 -> 2: the same guest row comes back WITHOUT its old table.
    server.rsvps = [rsvp('r-wong', 'Wong Family', 2), server.rsvps[1]];
    server.guests = [guest('g-wong', 'Wong Family', 2, 'r-wong'), server.guests[0]];
    await page.reload();
    await page.waitForLoadState('networkidle');
    await expectSummary(page, 4, 4, 2, 4, 0);
    await expect(guestRow(page, 'Wong Family')).toContainText('2 seats');
  });
});

// R-006: the REAL G02, through the host edit modal (Couple "Edit RSVP").
// The mock server applies each /rsvp/Update the way the BE does: a decline
// (pax 0) soft-deletes the Guest row, 0 -> N restores it without its old table,
// and 5 -> 3 keeps the row and its table.
test.describe('G02: host edits 5 -> 3 -> 0 -> 2 through the edit modal', () => {
  const MEAL = { questionId: 1, eventGuid: MOCK_EVENT_GUID, text: 'Meal choice', type: 0, options: '', order: 1, isRequired: true, isActive: true };

  async function openEditable(page: Page, refuseFirst = 0) {
    const rsvps: Json[] = [
      { ...rsvp('r-wong', 'Wong Family', 5, [{ answerId: 'a1', questionId: 1, text: 'Chicken' }]), phoneNo: '60123456789' },
      { ...rsvp('r-lee', 'Lee Family', 2), phoneNo: '6591234567' }, // Singapore, no plus
      { ...rsvp('r-dup', 'Dupont Family', 4), phoneNo: '+33612345678' }, // a code the picker does not list
      { ...rsvp('r-old', 'Old Local', 2), phoneNo: '0123456789' }, // legacy local number
    ];
    let guests: Json[] = [
      guest('g-wong', 'Wong Family', 5, 'r-wong', 'tbl-1'),
      guest('g-lee', 'Lee Family', 2, 'r-lee'),
      guest('g-dup', 'Dupont Family', 4, 'r-dup'),
      guest('g-old', 'Old Local', 2, 'r-old'),
    ];
    const updates: Json[] = [];
    await forceCoupleMode(page);
    await gotoAuthenticated(page, '/app/guests');
    await page.route('**/__mock_api__/**', async (route) => {
      const url = route.request().url();
      const method = route.request().method();
      if (method === 'POST' && /\/rsvp\/Update$/i.test(url)) {
        const body = JSON.parse(route.request().postData() ?? '{}') as Json;
        updates.push(body);
        if (updates.length <= refuseFirst) {
          // HTTP 200 with a business refusal: nothing changed on the server.
          return route.fulfill({ status: 200, json: { isSuccess: false, statusCode: 422, errorCode: 'UnprocessableEntity', message: 'Rsvp for Wong Family is deleted.' } });
        }
        const pax = Number(body.noOfPax);
        const i = rsvps.findIndex((r) => r.rsvpGuid === body.rsvpGuid);
        rsvps[i] = { ...rsvps[i], noOfPax: pax, phoneNo: body.phoneNo, guestName: body.guestName, answers: body.answers };
        const gi = guests.findIndex((g) => g.rsvpId === body.rsvpGuid);
        if (pax === 0) guests = guests.filter((g) => g.rsvpId !== body.rsvpGuid);
        else if (gi >= 0) guests[gi] = { ...guests[gi], pax };
        else guests.push(guest('g-' + String(body.rsvpGuid), String(body.guestName), pax, String(body.rsvpGuid)));
        return route.fulfill({ status: 200, json: { isSuccess: true, statusCode: 200, data: true } });
      }
      if (method !== 'GET') return route.fallback();
      if (/\/rsvp\/GetRsvp\/List\//i.test(url)) return route.fulfill({ status: 200, json: { isSuccess: true, data: rsvps } });
      if (/\/Guest\/ByEvent\//i.test(url)) return route.fulfill({ status: 200, json: { isSuccess: true, data: guests } });
      if (/\/question\/GetQuestions\//i.test(url)) return route.fulfill({ status: 200, json: { isSuccess: true, data: [MEAL] } });
      if (/\/event\/eventRsvp(Internal)?\//i.test(url)) return route.fulfill({ status: 200, json: { isSuccess: true, data: { questions: [MEAL] } } });
      return route.fallback();
    });
    await page.reload();
    await page.waitForLoadState('networkidle');
    return updates;
  }

  async function edit(page: Page, name: string, change: (form: ReturnType<Page['locator']>) => Promise<void>) {
    const editBtn = page.locator('li').filter({ hasText: name }).getByRole('button', { name: 'Edit RSVP' });
    if (!(await editBtn.isVisible())) await page.getByRole('button', { name: new RegExp(name) }).first().click();
    await editBtn.click();
    const form = page.locator('form').filter({ hasText: 'Guest Name' });
    await expect(form).toBeVisible();
    await change(form);
  }
  const pax = (form: ReturnType<Page['locator']>) => form.getByRole('spinbutton');
  const save = (form: ReturnType<Page['locator']>) => form.getByRole('button', { name: 'Save' });

  test('Wong 5 -> 3 -> 0 -> 2: each Update keeps the phone exactly, answers follow the rules, Guest/seat follow the server', async ({ page }) => {
    const updates = await openEditable(page);
    await expectSummary(page, 13, 8, 4, 13, 0); // 5 + 2 + 4 + 2, Wong seated

    // 5 -> 3
    await edit(page, 'Wong Family', async (f) => {
      await expect(f.getByPlaceholder('e.g. 123456789')).toHaveValue('123456789');
      await expect(f.getByRole('combobox').first()).toHaveValue('+60');
      await pax(f).fill('3');
      await save(f).click();
    });
    await expect.poll(() => updates.length).toBe(1);
    expect(updates[0]).toMatchObject({ rsvpGuid: 'r-wong', noOfPax: 3, phoneNo: '60123456789', answers: [{ questionId: '1', text: 'Chicken' }] });
    await expectSummary(page, 11, 8, 4, 11, 0);
    await expect(guestRow(page, 'Wong Family')).toContainText('3 seats');

    // 3 -> 0: a decline (the explicit "Declined" choice, never a typed 0) needs neither a
    // phone nor the attending-only required question.
    await edit(page, 'Wong Family', async (f) => {
      await f.getByPlaceholder('e.g. 123456789').fill('');
      await f.getByLabel('Meal choice').fill('');
      await f.getByRole('radio', { name: 'Declined' }).check();
      await expect(pax(f)).toHaveCount(0);
      await save(f).click();
    });
    await expect.poll(() => updates.length).toBe(2);
    expect(updates[1]).toMatchObject({ rsvpGuid: 'r-wong', noOfPax: 0, isAttending: false, phoneNo: '' });
    await expectSummary(page, 8, 8, 4, 8, 1);
    await expect(guestRow(page, 'Wong Family')).toContainText('Declined');

    // 0 -> 2: attending again, so the phone and the required question are asked for again.
    await edit(page, 'Wong Family', async (f) => {
      await expect(f.getByRole('radio', { name: 'Declined' })).toBeChecked();
      await f.getByRole('radio', { name: 'Coming', exact: true }).check();
      // A declined reply has no party size to bring back: the field starts empty.
      await expect(pax(f)).toHaveValue('');
      await pax(f).fill('2');
      await save(f).click();
      await expect(f.getByText('Phone number is required')).toBeVisible();
      await expect(f.getByText('This field is required')).toBeVisible();
      expect(updates.length).toBe(2); // nothing sent while invalid
      await f.getByPlaceholder('e.g. 123456789').fill('123456789');
      await f.getByLabel('Meal choice').fill('Fish');
      await save(f).click();
    });
    await expect.poll(() => updates.length).toBe(3);
    expect(updates[2]).toMatchObject({ rsvpGuid: 'r-wong', noOfPax: 2, isAttending: true, phoneNo: '60123456789', answers: [{ questionId: '1', text: 'Fish' }] });
    await expectSummary(page, 10, 10, 4, 10, 0);
    // The guest row came back without its old table.
    await expect(guestRow(page, 'Wong Family')).toContainText('2 seats');
  });

  test('a refused save (HTTP 200, isSuccess false) keeps the modal open with the server message and the typed values; a retry saves', async ({ page }) => {
    const updates = await openEditable(page, 1);
    await edit(page, 'Wong Family', async (f) => {
      await pax(f).fill('3');
      await save(f).click();
      await expect(f.getByTestId('rsvp-modal-error')).toHaveText('Rsvp for Wong Family is deleted.');
      await expect(pax(f)).toHaveValue('3');
      expect(updates.length).toBe(1);
    });
    // Nothing claimed: the list still shows the server value.
    await expectSummary(page, 13, 8, 4, 13, 0);
    const form = page.locator('form').filter({ hasText: 'Guest Name' });
    await save(form).click();
    await expect(form).toBeHidden();
    await expect.poll(() => updates.length).toBe(2);
    expect(updates[1]).toMatchObject({ rsvpGuid: 'r-wong', noOfPax: 3, phoneNo: '60123456789' });
    await expectSummary(page, 11, 8, 4, 11, 0);
  });

  test('non-Malaysian, unlisted and legacy local numbers are written back unchanged on a pax-only edit', async ({ page }) => {
    const updates = await openEditable(page);
    for (const [name, newPax] of [['Lee Family', '1'], ['Dupont Family', '3'], ['Old Local', '4']] as const) {
      await edit(page, name, async (f) => {
        await pax(f).fill(newPax);
        await f.getByLabel('Meal choice').fill('Fish');
        await save(f).click();
      });
    }
    await expect.poll(() => updates.length).toBe(3);
    expect(updates[0]).toMatchObject({ rsvpGuid: 'r-lee', noOfPax: 1, phoneNo: '6591234567' });
    expect(updates[1]).toMatchObject({ rsvpGuid: 'r-dup', noOfPax: 3, phoneNo: '+33612345678' });
    expect(updates[2]).toMatchObject({ rsvpGuid: 'r-old', noOfPax: 4, phoneNo: '0123456789' });
  });

  test('picking a different country code writes that code, and a pasted +code is not doubled', async ({ page }) => {
    const updates = await openEditable(page);
    await edit(page, 'Lee Family', async (f) => {
      await expect(f.getByRole('combobox').first()).toHaveValue('+65');
      await expect(f.getByPlaceholder('e.g. 123456789')).toHaveValue('91234567');
      await f.getByRole('combobox').first().selectOption('+81');
      await f.getByPlaceholder('e.g. 123456789').fill('+819012345678');
      await f.getByLabel('Meal choice').fill('Fish');
      await save(f).click();
    });
    await expect.poll(() => updates.length).toBe(1);
    expect(updates[0]).toMatchObject({ rsvpGuid: 'r-lee', phoneNo: '819012345678' });
  });
});

const QUESTIONS = [
  { questionId: 1, eventGuid: MOCK_EVENT_GUID, text: 'Meal choice', type: 2, options: '["Chicken","Fish"]', order: 1, isRequired: true, isActive: true },
  { questionId: 2, eventGuid: MOCK_EVENT_GUID, text: 'Allergies', type: 0, options: '', order: 2, isRequired: false, isActive: false },
  { questionId: 3, eventGuid: MOCK_EVENT_GUID, text: 'Song request', type: 0, options: '', order: 3, isRequired: false, isActive: true },
];
const answer = (qid: number, text: string): Json => ({ answerId: `a${qid}`, questionId: qid, text });

test.describe('G03: hidden and deleted question answers stay visible', () => {
  const answered = rsvp('r-wong', 'Wong Family', 5, [
    answer(1, 'Chicken'),
    answer(2, 'Peanuts'), // hidden question
    answer(99, 'Window seat'), // deleted: not in the management list at all
    answer(3, ''), // active question, left blank
  ]);

  test('Couple: detail shows every answer by question, hidden tagged, deleted as Question #ID, blank as Not answered', async ({ page }) => {
    await openCouple(page, {
      rsvps: [answered],
      guests: [guest('g-wong', 'Wong Family', 5, 'r-wong')],
      questions: QUESTIONS,
    });
    await page.getByRole('button', { name: /Wong Family/ }).click();
    const dl = page.locator('dl');
    await expect(dl).toContainText('Meal choice');
    await expect(dl).toContainText('Chicken');
    await expect(dl).toContainText('Allergies (hidden)');
    await expect(dl).toContainText('Peanuts');
    await expect(dl).toContainText('Question #99');
    await expect(dl).toContainText('Window seat');
    await expect(dl).toContainText('Song request');
    await expect(dl).toContainText('Not answered');
    // Each question appears once.
    await expect(dl.getByText('Meal choice', { exact: true })).toHaveCount(1);
  });

  test('Couple: Manage invitation counts active and hidden from the full list', async ({ page }) => {
    await openCouple(page, { rsvps: [], guests: [], questions: QUESTIONS });
    await page.getByRole('button', { name: /Manage invitation|Design invitation|Open designer/ }).click();
    await expect(page.getByRole('dialog')).toContainText('2 active questions · 1 required · 1 hidden');
  });

  test('Planner RSVPs card keeps the hidden and deleted answers too', async ({ page }) => {
    await gotoAuthenticated(page, '/app/rsvps');
    await serve(page, {
      rsvps: [rsvp('r-wong', 'Wong Family', 5, [answer(1, 'Chicken'), answer(2, 'Peanuts'), answer(99, 'Window seat')])],
      guests: [],
      questions: QUESTIONS,
    });
    await page.reload();
    await page.waitForLoadState('networkidle');
    await guestRow(page, 'Wong Family').click();
    const card = page.locator('li').filter({ hasText: 'Wong Family' });
    await expect(card).toContainText('Allergies (hidden)');
    await expect(card).toContainText('Peanuts');
    await expect(card).toContainText('Question #99');
    await expect(card).toContainText('Window seat');
  });
});

test.describe('Q01: a failed question load is not "no questions"', () => {
  test('a 500 shows an error with Retry, never "Not set up yet" or "Basic RSVP only"', async ({ page }) => {
    const server: Server = { rsvps: [], guests: [], questionsStatus: 500 };
    await openCouple(page, server);
    const alert = page.getByRole('alert').filter({ hasText: 'Couldn’t load your questions' });
    await expect(alert).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('body')).not.toContainText('Not set up yet');
    await expect(page.locator('body')).not.toContainText('Basic RSVP only');

    // Retry refetches (no page reload) and the card recovers.
    server.questionsStatus = undefined;
    server.questions = QUESTIONS;
    await alert.getByRole('button', { name: 'Retry' }).click();
    await expect(alert).toBeHidden();
    await page.getByRole('button', { name: /Manage invitation|Design invitation|Open designer/ }).click();
    await expect(page.getByRole('dialog')).toContainText('2 active questions · 1 required · 1 hidden');
  });

  test('zero questions is a valid setup: "Basic RSVP only", no error', async ({ page }) => {
    await openCouple(page, { rsvps: [], guests: [], questions: [] });
    await page.getByRole('button', { name: /Manage invitation|Design invitation|Open designer/ }).click();
    await expect(page.locator('text=Basic RSVP only')).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText('Not set up yet');
  });

  test('a guests-list failure offers a refetch Retry instead of a full page reload', async ({ page }) => {
    let failGuests = true;
    await forceCoupleMode(page);
    await gotoAuthenticated(page, '/app/guests');
    await serve(page, { rsvps: G01_RSVPS, guests: G01_GUESTS });
    await page.route('**/__mock_api__/**', async (route) => {
      if (failGuests && /\/Guest\/ByEvent\//i.test(route.request().url())) {
        return route.fulfill({ status: 404, json: { isSuccess: false } });
      }
      return route.fallback();
    });
    await page.reload();
    await expect(page.getByText('We couldn’t load your guest list.')).toBeVisible({ timeout: 15_000 });
    let reloaded = false;
    page.on('framenavigated', () => { reloaded = true; });
    failGuests = false;
    await page.getByRole('button', { name: 'Try Again' }).click();
    await expect(figures(page)).toContainText(['10Seats needed', '10Without a table', '3Replies']);
    expect(reloaded).toBe(false);
  });
});
