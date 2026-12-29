/**
 * R-006 residual: the legacy /app/rsvps/:id/edit page must never open from a
 * cached detail that a later save made stale. Save 5 -> 2, Back, Forward: the
 * form waits for a fresh GET, shows 2, and changing only an answer writes pax 2.
 * All mocked, no real backend.
 */
import { test, expect, type Page } from '@playwright/test';
import { gotoAuthenticated, MOCK_EVENT, MOCK_EVENT_2, MOCK_EVENT_2_GUID, MOCK_EVENT_GUID, MOCK_USER } from './helpers';

type Json = Record<string, unknown>;

const Q = (questionId: number, text: string, order: number): Json => ({
  questionId, eventGuid: MOCK_EVENT_GUID, text, type: 0, options: '', order, isRequired: false, isActive: true,
});
const Q1 = Q(1, 'Meal choice', 1);

interface Srv {
  pax: number;
  updates: Json[];
  detailCalls: number;
  delayMs: number;
  failNext: number;
  paxOnNextGet: number | null;
}

const detail = (s: Srv): Json => ({
  rsvpGuid: 'r-wong', rsvpId: 901, eventGuid: MOCK_EVENT_GUID, guestName: 'Wong Family', name: 'Wong Family',
  noOfPax: s.pax, phoneNo: '60123456789', remarks: '',
  answers: [{ answerId: 'a1', questionId: 1, text: 'Chicken' }],
});

async function mock(page: Page): Promise<Srv> {
  const s: Srv = { pax: 5, updates: [], detailCalls: 0, delayMs: 0, failNext: 0, paxOnNextGet: null };
  await page.route('**/__mock_api__/**', async (route) => {
    const u = route.request().url();
    const method = route.request().method();
    if (method === 'POST' && /\/rsvp\/Update$/i.test(u)) {
      const body = JSON.parse(route.request().postData() ?? '{}') as Json;
      s.updates.push(body);
      s.pax = Number(body.noOfPax);
      return route.fulfill({ status: 200, json: { isSuccess: true, statusCode: 200, data: true } });
    }
    if (method !== 'GET') return route.fallback();
    if (/\/rsvp\/GetRsvp\/Detail\//i.test(u)) {
      s.detailCalls++;
      if (s.delayMs) await new Promise((r) => setTimeout(r, s.delayMs));
      if (s.failNext > 0) { s.failNext--; return route.fulfill({ status: 500, json: { isSuccess: false } }); }
      if (s.paxOnNextGet !== null) { s.pax = s.paxOnNextGet; s.paxOnNextGet = null; }
      return route.fulfill({ status: 200, json: { isSuccess: true, data: detail(s) } });
    }
    if (/\/rsvp\/GetRsvp\/List\//i.test(u)) return route.fulfill({ status: 200, json: { isSuccess: true, data: [detail(s)] } });
    if (/\/Guest\/ByEvent\//i.test(u)) return route.fulfill({ status: 200, json: { isSuccess: true, data: [] } });
    if (/\/question\/GetQuestions\//i.test(u)) return route.fulfill({ status: 200, json: { isSuccess: true, data: [Q1] } });
    if (/\/event\/eventRsvp(Internal)?\//i.test(u)) return route.fulfill({ status: 200, json: { isSuccess: true, data: { questions: [Q1] } } });
    return route.fallback();
  });
  return s;
}

// In-SPA navigation (no document reload), so the query cache survives Back/Forward.
async function spaGo(page: Page, path: string) {
  await page.evaluate((p) => {
    window.history.pushState({}, '', p);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

const EDIT = '/app/rsvps/r-wong/edit';
const form = (page: Page) => page.locator('form').filter({ hasText: 'Guest Name' });

async function start(page: Page): Promise<Srv> {
  await gotoAuthenticated(page, '/app/rsvps');
  const s = await mock(page);
  await page.reload();
  await page.waitForLoadState('networkidle');
  await expect(page.getByText('Test Wedding').first()).toBeVisible();
  return s;
}

async function saveFiveToTwo(page: Page, s: Srv) {
  await spaGo(page, EDIT);
  await expect(form(page)).toBeVisible();
  await expect(form(page).getByRole('spinbutton')).toHaveValue('5');
  await form(page).getByRole('spinbutton').fill('2');
  await form(page).getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => s.updates.length).toBe(1);
  await expect(form(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/app\/rsvps$/);
}

test.describe('legacy edit page opens from a fresh detail on every entry', () => {
  test('save 5 -> 2, Back, Forward with a delayed GET: waits, shows 2, answer-only edit writes pax 2', async ({ page }) => {
    const s = await start(page);
    await saveFiveToTwo(page, s);

    s.delayMs = 1200;
    const before = s.detailCalls;
    await page.goForward();
    await expect(page).toHaveURL(/\/app\/rsvps\/r-wong\/edit$/);
    // While the GET is in flight no editable form may appear (cache would say 5).
    await page.waitForTimeout(500);
    await expect(page.getByLabel('Guest Name')).toHaveCount(0);
    await expect(form(page).getByRole('spinbutton')).toHaveValue('2');
    expect(s.detailCalls).toBeGreaterThan(before);

    await form(page).locator('#rsvp-modal-q-1').fill('Beef');
    await form(page).getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => s.updates.length).toBe(2);
    expect(s.updates[1]).toMatchObject({ rsvpGuid: 'r-wong', noOfPax: 2, answers: [{ questionId: '1', text: 'Beef' }] });
  });

  test('the delayed GET fails on re-entry: error + Retry, no editable stale form; Retry recovers with 2', async ({ page }) => {
    const s = await start(page);
    await saveFiveToTwo(page, s);

    s.delayMs = 600;
    s.failNext = 1;
    await page.goForward();
    await expect(page.getByTestId('rsvp-edit-load-error')).toBeVisible();
    await expect(page.getByLabel('Guest Name')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Save' })).toHaveCount(0);
    expect(s.updates).toHaveLength(1);

    s.delayMs = 0;
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(form(page).getByRole('spinbutton')).toHaveValue('2');
    expect(s.updates).toHaveLength(1);
  });

  test('a background refetch after typing does not wipe the typed values', async ({ page }) => {
    const s = await start(page);
    await spaGo(page, EDIT);
    await expect(form(page)).toBeVisible();
    await form(page).getByRole('spinbutton').fill('7');
    await form(page).locator('#rsvp-modal-q-1').fill('Typed answer');

    const before = s.detailCalls;
    s.paxOnNextGet = 9;
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
    });
    await expect.poll(() => s.detailCalls, { timeout: 5000 }).toBeGreaterThan(before);
    await page.waitForTimeout(500);
    await expect(form(page).getByRole('spinbutton')).toHaveValue('7');
    await expect(form(page).locator('#rsvp-modal-q-1')).toHaveValue('Typed answer');
  });
});


/*
 * R-006 (round 6 + final pass): the same reply Guid exists in event A (5 pax)
 * and event B (2 pax). Switching A -> B while /app/rsvps/r-wong/edit is open
 * must drop A's form and load B's own record; a B save carries B's event and
 * B's values only, and the mock applies each write to the event it names, so
 * A stays 5 and B stays 2 with only B's answer changed.
 *
 * Late saves: a save is held at the mock (released by the test, never by a
 * timer). When it lands after the user moved on (other event, other reply,
 * Back) it must not close, overwrite or show an error in what is on screen,
 * and must never cause a second Back.
 */

const EA = MOCK_EVENT_GUID;
const EB = MOCK_EVENT_2_GUID;
const EVENT_A = { ...MOCK_EVENT, eventName: 'A-MARK Wedding', title: 'A-MARK Wedding' };
const EVENT_B = { ...MOCK_EVENT_2, userGuid: MOCK_USER.userGuid, eventName: 'B-MARK Birthday', title: 'B-MARK Birthday' };

interface Reply { guid: string; name: string; pax: number; answer: string }
interface Srv2 {
  /** Server state per event, per reply (keyed by lower-case reply guid). */
  db: Record<string, Record<string, Reply>>;
  updates: { body: Json }[];
  /** Save requests the mock has answered (held ones count once released). */
  answered: number;
  detail: { event: string; reply: string }[];
  delay: Record<string, number>;
  fail: Record<string, number>;
  /** Hold the next /rsvp/Update for this event until the test releases it. */
  hold: Record<string, { release: (ok: boolean) => void; arrived: Promise<void> } | undefined>;
}

const qFor = (g: string) => (g === EB ? { ...Q(2, 'B cake flavour', 1), eventGuid: EB } : Q1);

async function mockTwo(page: Page, extra: { event: string; reply: Reply }[] = []): Promise<Srv2> {
  const s: Srv2 = {
    db: {
      [EA]: { 'r-wong': { guid: 'r-wong', name: 'Wong Family A', pax: 5, answer: 'Chicken' } },
      [EB]: { 'r-wong': { guid: 'r-wong', name: 'Wong Family B', pax: 2, answer: 'Fish' } },
    },
    updates: [], answered: 0, detail: [], delay: {}, fail: {}, hold: {},
  };
  for (const x of extra) s.db[x.event][x.reply.guid.toLowerCase()] = x.reply;
  const rec = (g: string, r: Reply): Json => ({
    rsvpGuid: r.guid, rsvpId: g === EA ? 901 : 902, eventGuid: g, guestName: r.name, name: r.name,
    noOfPax: r.pax, phoneNo: '60123456789', remarks: '',
    answers: [{ answerId: `a-${g}`, questionId: g === EB ? 2 : 1, text: r.answer }],
  });
  await page.route('**/__mock_api__/**', async (route) => {
    const u = route.request().url();
    const method = route.request().method();
    if (method === 'POST' && /\/rsvp\/Update$/i.test(u)) {
      const body = JSON.parse(route.request().postData() ?? '{}') as Json;
      s.updates.push({ body });
      const g = String(body.eventId ?? '');
      const h = s.hold[g];
      let ok = true;
      if (h) {
        s.hold[g] = undefined;
        ok = await new Promise<boolean>((res) => { h.release = res; (h as unknown as { _arrive: () => void })._arrive(); });
      }
      const r = s.db[g]?.[String(body.rsvpGuid ?? '').toLowerCase()];
      if (!ok || !r) {
        await route.fulfill({ status: 500, json: { isSuccess: false, message: 'Server error' } });
        s.answered++;
        return;
      }
      // Apply the write to the event it names, and only there.
      r.name = String(body.guestName);
      r.pax = Number(body.noOfPax);
      const ans = (body.answers as { text: string }[] | undefined)?.[0];
      if (ans) r.answer = ans.text;
      await route.fulfill({ status: 200, json: { isSuccess: true, statusCode: 200, data: true } });
      s.answered++;
      return;
    }
    if (method !== 'GET') return route.fallback();
    const d = u.match(/\/rsvp\/GetRsvp\/Detail\/([^/]+)\/([^/?]+)/i);
    if (d) {
      const reply = decodeURIComponent(d[1]);
      const g = decodeURIComponent(d[2]);
      s.detail.push({ event: g, reply });
      if (s.delay[g]) await new Promise((r) => setTimeout(r, s.delay[g]));
      if ((s.fail[g] ?? 0) > 0) { s.fail[g]--; return route.fulfill({ status: 500, json: { isSuccess: false } }); }
      const r = s.db[g]?.[reply.toLowerCase()];
      if (!r) return route.fulfill({ status: 404, json: { isSuccess: false } });
      return route.fulfill({ status: 200, json: { isSuccess: true, data: rec(g, r) } });
    }
    const lm = u.match(/\/rsvp\/GetRsvp\/List\/([^/?]+)/i);
    if (lm) {
      const g = decodeURIComponent(lm[1]);
      return route.fulfill({ status: 200, json: { isSuccess: true, data: Object.values(s.db[g] ?? {}).map((r) => rec(g, r)) } });
    }
    if (/\/Guest\/ByEvent\//i.test(u)) return route.fulfill({ status: 200, json: { isSuccess: true, data: [] } });
    const qm = u.match(/\/question\/GetQuestions\/([^/?]+)/i);
    if (qm) return route.fulfill({ status: 200, json: { isSuccess: true, data: [qFor(decodeURIComponent(qm[1]))] } });
    const em = u.match(/\/event\/eventRsvp(?:Internal)?\/([^/?]+)/i);
    if (em) return route.fulfill({ status: 200, json: { isSuccess: true, data: { questions: [qFor(decodeURIComponent(em[1]))] } } });
    if (/\/event\/GetEventByGuid\//i.test(u)) {
      return route.fulfill({ status: 200, json: { isSuccess: true, data: u.includes(EB) ? EVENT_B : EVENT_A } });
    }
    if (/\/event\//i.test(u)) return route.fulfill({ status: 200, json: { isSuccess: true, data: [EVENT_A, EVENT_B] } });
    return route.fallback();
  });
  return s;
}

/** Arm a hold on the next save for event g. Resolves `arrived` once the request reached the mock. */
function holdNextSave(s: Srv2, g: string) {
  let arrive!: () => void;
  const arrived = new Promise<void>((r) => { arrive = r; });
  const h = { release: (() => {}) as (ok: boolean) => void, arrived, _arrive: arrive };
  s.hold[g] = h;
  return h;
}

const switchTo = async (page: Page, title: string) => {
  // The edit modal covers the shell, so drive the shell's switcher directly.
  await page.locator('button[aria-haspopup="listbox"]').first().dispatchEvent('click');
  await page.getByRole('option').filter({ hasText: title }).getByRole('button').dispatchEvent('click');
};

async function openAEdit(page: Page, path = EDIT, extra: { event: string; reply: Reply }[] = []): Promise<Srv2> {
  await gotoAuthenticated(page, '/app/rsvps');
  const s = await mockTwo(page, extra);
  await page.reload();
  await page.waitForLoadState('networkidle');
  await expect(page.getByText('A-MARK Wedding').first()).toBeVisible();
  // A marker entry before the list: a second Back would land here.
  await spaGo(page, '/app/guests');
  await spaGo(page, '/app/rsvps');
  await spaGo(page, path);
  return s;
}

async function expectAOpen(page: Page) {
  await expect(form(page).getByRole('spinbutton')).toHaveValue('5');
  await expect(form(page).getByLabel('Guest Name')).toHaveValue('Wong Family A');
}

/** Start an A save that the mock holds. */
async function startHeldASave(page: Page, s: Srv2) {
  const h = holdNextSave(s, EA);
  await form(page).locator('#rsvp-modal-q-1').fill('Beef');
  await form(page).getByRole('button', { name: 'Save' }).click();
  await h.arrived;
  await expect(form(page).getByRole('button', { name: 'Saving...' })).toBeDisabled();
  return h;
}

const visibilityRefetch = (page: Page) => page.evaluate(() => {
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
});

test.describe('legacy edit page: switching event A -> B with the same reply Guid', () => {
  test.beforeEach(({ page }) => test.skip((page.viewportSize()?.width ?? 0) < 1024, 'the event switcher sits in the desktop navbar'));

  test('a delayed B GET shows no form, then B (2 pax) loads; an answer-only B save writes to event B only', async ({ page }) => {
    const s = await openAEdit(page);
    await expectAOpen(page);
    s.delay[EB] = 1500;
    await switchTo(page, 'B-MARK Birthday');
    await expect(page).toHaveURL(/\/app\/rsvps\/r-wong\/edit$/);
    // While B is loading, A's form (5 pax) must be gone and nothing editable shows.
    await page.waitForTimeout(500);
    await expect(page.getByLabel('Guest Name')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Save' })).toHaveCount(0);
    await expect(form(page).getByRole('spinbutton')).toHaveValue('2');
    await expect(form(page).getByLabel('Guest Name')).toHaveValue('Wong Family B');
    expect(s.detail.some((d) => d.event === EB)).toBe(true);

    await form(page).locator('#rsvp-modal-q-2').fill('Chocolate');
    await form(page).getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => s.updates.length).toBe(1);
    const body = s.updates[0].body;
    // The write names event B, strictly: missing or A fails.
    expect(body.eventId).toBe(EB);
    expect(body).toMatchObject({ rsvpGuid: 'r-wong', noOfPax: 2, guestName: 'Wong Family B', answers: [{ questionId: '2', text: 'Chocolate' }] });
    expect(s.updates.some((x) => x.body.eventId === EA || x.body.noOfPax === 5 || x.body.guestName === 'Wong Family A')).toBe(false);
    // Server state: A untouched, B keeps 2 and only its answer changed.
    expect(s.db[EA]['r-wong']).toMatchObject({ name: 'Wong Family A', pax: 5, answer: 'Chicken' });
    expect(s.db[EB]['r-wong']).toMatchObject({ name: 'Wong Family B', pax: 2, answer: 'Chocolate' });
  });

  test('B GET fails: error + Retry, no stale A form or Save; Retry loads B with 2', async ({ page }) => {
    const s = await openAEdit(page);
    await expectAOpen(page);
    s.delay[EB] = 600;
    s.fail[EB] = 1;
    await switchTo(page, 'B-MARK Birthday');
    await expect(page.getByTestId('rsvp-edit-load-error')).toBeVisible();
    await expect(page.getByLabel('Guest Name')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Save' })).toHaveCount(0);
    s.delay[EB] = 0;
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(form(page).getByRole('spinbutton')).toHaveValue('2');
    await expect(form(page).getByLabel('Guest Name')).toHaveValue('Wong Family B');
    expect(s.updates).toHaveLength(0);
  });

  test('switching back to A reloads A with 5, never B values', async ({ page }) => {
    const s = await openAEdit(page);
    await expectAOpen(page);
    await switchTo(page, 'B-MARK Birthday');
    await expect(form(page).getByLabel('Guest Name')).toHaveValue('Wong Family B');
    await switchTo(page, 'A-MARK Wedding');
    await expectAOpen(page);
    expect(s.updates).toHaveLength(0);
  });

  for (const outcome of ['succeeds', 'fails'] as const) {
    test(`A's held save ${outcome} after switching to B and typing in B: B stays open, keeps its input, no error, no Back`, async ({ page }) => {
      const s = await openAEdit(page);
      await expectAOpen(page);
      const h = await startHeldASave(page, s);

      await switchTo(page, 'B-MARK Birthday');
      await expect(form(page).getByLabel('Guest Name')).toHaveValue('Wong Family B');
      await form(page).getByLabel('Guest Name').fill('Typed in B');
      await form(page).locator('#rsvp-modal-q-2').fill('Vanilla');
      // A background refetch of B while A is still pending does not reset B either.
      const before = s.detail.length;
      await visibilityRefetch(page);
      await expect.poll(() => s.detail.length, { timeout: 5000 }).toBeGreaterThan(before);

      h.release(outcome === 'succeeds');
      await expect.poll(() => s.answered).toBe(1);
      expect(s.db[EA]['r-wong'].answer).toBe(outcome === 'succeeds' ? 'Beef' : 'Chicken');
      // Give any late close / navigation every chance to happen.
      await page.waitForLoadState('networkidle');
      await expect(page).toHaveURL(/\/app\/rsvps\/r-wong\/edit$/);
      await expect(form(page).getByLabel('Guest Name')).toHaveValue('Typed in B');
      await expect(form(page).locator('#rsvp-modal-q-2')).toHaveValue('Vanilla');
      await expect(form(page).getByRole('spinbutton')).toHaveValue('2');
      await expect(page.getByTestId('rsvp-modal-error')).toHaveCount(0);
      await expect(page.getByRole('alert')).toHaveCount(0);

      // B's own save still works, names B, and only B changes.
      await form(page).getByRole('button', { name: 'Save' }).click();
      await expect.poll(() => s.updates.length).toBe(2);
      expect(s.updates[1].body.eventId).toBe(EB);
      expect(s.updates[1].body).toMatchObject({ guestName: 'Typed in B', noOfPax: 2, answers: [{ questionId: '2', text: 'Vanilla' }] });
      await expect(page).toHaveURL(/\/app\/rsvps$/);
      expect(s.db[EA]['r-wong'].pax).toBe(5);
      expect(s.db[EB]['r-wong']).toMatchObject({ pax: 2, answer: 'Vanilla' });
    });
  }
});

test.describe('legacy edit page: a pending save and leaving the form', () => {
  test('Cancel is disabled while a save is pending; the save closes the form with exactly one Back', async ({ page }) => {
    const s = await openAEdit(page);
    await expectAOpen(page);
    const h = await startHeldASave(page, s);
    const cancel = form(page).getByRole('button', { name: 'Cancel' });
    await expect(cancel).toBeDisabled();
    await cancel.click({ force: true });
    await expect(page).toHaveURL(/\/app\/rsvps\/r-wong\/edit$/);
    h.release(true);
    await expect(page).toHaveURL(/\/app\/rsvps$/);
    await page.waitForLoadState('networkidle');
    // Exactly one Back: still on the list, not on the marker entry before it.
    await expect(page).toHaveURL(/\/app\/rsvps$/);
    expect(s.db[EA]['r-wong'].answer).toBe('Beef');
  });

  test('a failed pending save keeps the form, its input and the error; Cancel works again afterwards', async ({ page }) => {
    const s = await openAEdit(page);
    await expectAOpen(page);
    const h = await startHeldASave(page, s);
    h.release(false);
    await expect(page.getByTestId('rsvp-modal-error')).toBeVisible();
    await expect(form(page).locator('#rsvp-modal-q-1')).toHaveValue('Beef');
    await expect(page).toHaveURL(/\/app\/rsvps\/r-wong\/edit$/);
    await form(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(page).toHaveURL(/\/app\/rsvps$/);
    await page.waitForLoadState('networkidle');
    await expect(page).toHaveURL(/\/app\/rsvps$/);
  });

  test('switching to another reply of the same event while a save is pending: the late answer leaves the other reply alone', async ({ page }) => {
    const LEE: Reply = { guid: 'r-lee', name: 'Lee Family', pax: 3, answer: 'Lamb' };
    const s = await openAEdit(page, EDIT, [{ event: EA, reply: LEE }]);
    await expectAOpen(page);
    const h = await startHeldASave(page, s);

    await spaGo(page, '/app/rsvps/r-lee/edit');
    await expect(form(page).getByLabel('Guest Name')).toHaveValue('Lee Family');
    await form(page).getByRole('spinbutton').fill('4');
    h.release(true);
    await expect.poll(() => s.db[EA]['r-wong'].answer).toBe('Beef');
    await page.waitForLoadState('networkidle');
    await expect(page).toHaveURL(/\/app\/rsvps\/r-lee\/edit$/);
    await expect(form(page).getByLabel('Guest Name')).toHaveValue('Lee Family');
    await expect(form(page).getByRole('spinbutton')).toHaveValue('4');
    await expect(page.getByTestId('rsvp-modal-error')).toHaveCount(0);
    expect(s.db[EA]['r-lee'].pax).toBe(3);
    expect(s.updates).toHaveLength(1);
  });

  test('Back while a save is pending, then the save lands: no second Back; Forward reopens with the saved value', async ({ page }) => {
    const s = await openAEdit(page);
    await expectAOpen(page);
    const h = await startHeldASave(page, s);
    await page.goBack();
    await expect(page).toHaveURL(/\/app\/rsvps$/);
    h.release(true);
    await expect.poll(() => s.db[EA]['r-wong'].answer).toBe('Beef');
    await page.waitForLoadState('networkidle');
    await expect(page).toHaveURL(/\/app\/rsvps$/);

    await page.goForward();
    await expect(page).toHaveURL(/\/app\/rsvps\/r-wong\/edit$/);
    await expect(form(page).locator('#rsvp-modal-q-1')).toHaveValue('Beef');
    await expect(form(page).getByRole('spinbutton')).toHaveValue('5');
  });
});

test.describe('legacy edit page: real Guids in different case', () => {
  const RAW = '6F9619FF-8B86-D011-B42D-00C04FC964FF';
  const ROUTE = RAW.toLowerCase();

  test('route in lower case, server answers upper case: the save goes through and the reopened form shows it', async ({ page }) => {
    const s = await openAEdit(page, `/app/rsvps/${ROUTE}/edit`, [
      { event: EA, reply: { guid: RAW, name: 'Tan Family', pax: 4, answer: 'Fish' } },
    ]);
    await expect(form(page).getByLabel('Guest Name')).toHaveValue('Tan Family');
    await form(page).getByRole('spinbutton').fill('6');
    await form(page).getByRole('button', { name: 'Save' }).click();
    await expect(page).toHaveURL(/\/app\/rsvps$/);
    await expect(page.getByText(/selected event changed/i)).toHaveCount(0);
    expect(s.updates).toHaveLength(1);
    expect(s.updates[0].body).toMatchObject({ eventId: EA, rsvpGuid: RAW, noOfPax: 6 });
    expect(s.db[EA][ROUTE].pax).toBe(6);

    await page.goForward();
    await expect(form(page).getByRole('spinbutton')).toHaveValue('6');
  });
});
