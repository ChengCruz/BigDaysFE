/**
 * R-016 (final review): the check-in page belongs to one event at a time.
 *
 * The event switcher does not leave /app/checkin. Nothing from event A may
 * survive into B: no Recent row (and so no Undo for A's token), no toast, no
 * success panel, no error. A request that was sent in A and answers after the
 * switch must not show up in B, and must not make B send anything for A. B's
 * own check-in and Undo keep working and only touch B. Mocked API, desktop
 * (the switcher sits in the desktop navbar).
 *
 * Closure review B: scan and undo send the event on screen (eventGuid). The
 * mock answers like the server: a token of another event is refused with
 * WRONG_EVENT and nothing is written. So scanning A's QR on B checks no one in.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { RELEASES } from '../src/components/whatsNew/releases';
import { mockApi, mockApiMultipleEvents, MOCK_USER, MOCK_EVENT_GUID, MOCK_EVENT_2_GUID } from './helpers';

const EA = MOCK_EVENT_GUID;
const EB = MOCK_EVENT_2_GUID;
const TITLE_B = 'Second Member Birthday';
const TITLE_A = 'Test Wedding';

type Guest = { guestId: string; name: string; phoneNo: string; pax: number; flag: string };
const GUESTS: Record<string, Guest[]> = {
  [EA]: [{ guestId: 'ga-1', name: 'Alpha Family', phoneNo: '+60111111111', pax: 4, flag: 'Family' }],
  [EB]: [{ guestId: 'gb-1', name: 'Bravo Friend', phoneNo: '+60122222222', pax: 2, flag: 'Friend' }],
};
const TOKEN: Record<string, string> = { 'ga-1': 'tok-a-1', 'gb-1': 'tok-b-1' };
const EVENT_OF_TOKEN: Record<string, string> = { 'tok-a-1': EA, 'tok-b-1': EB };

type Hold = { arrived: Promise<void>; release: (ok: boolean) => void };

async function seed(page: Page) {
  const state = {
    checked: new Map<string, string>(),
    scans: [] as string[],
    undos: [] as string[],
    bodies: [] as { path: 'scan' | 'undo'; token: string; eventGuid?: string }[],
    listGets: { [EA]: 0, [EB]: 0 } as Record<string, number>,
    hold: null as null | { token: string; h: Hold; resolve?: (ok: boolean) => void },
  };

  await page.route(/html5-qrcode/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/javascript',
      body: `export class Html5Qrcode {
        constructor(id) { window.__qrElement = id; }
        async start(_cam, _cfg, onDecoded) { window.__scan = onDecoded; window.__cameraOn = true; }
        async stop() { window.__scan = undefined; window.__cameraOn = false; }
      }
      export default { Html5Qrcode };`,
    }),
  );

  await page.route('**/__mock_api__/**', async (route: Route) => {
    const req = route.request();
    const url = req.url();
    const method = req.method();
    const byEvent = url.match(/\/Guest\/ByEvent\/([0-9a-f-]+)/i);
    if (byEvent && method === 'GET') {
      return route.fulfill({ status: 200, json: { isSuccess: true, data: GUESTS[byEvent[1].toLowerCase()] ?? [] } });
    }
    const list = url.match(/\/qr\/list\/([0-9a-f-]+)/i);
    if (list && method === 'GET') {
      const ev = list[1].toLowerCase();
      state.listGets[ev] = (state.listGets[ev] ?? 0) + 1;
      const data = (GUESTS[ev] ?? []).map((g) => ({
        guestId: g.guestId, eventId: ev, token: TOKEN[g.guestId], generatedAt: '2026-12-01T00:00:00Z',
        isRevoked: false, checkedInAt: state.checked.get(TOKEN[g.guestId]) ?? null,
      }));
      return route.fulfill({ status: 200, json: { isSuccess: true, data } });
    }
    if (/\/checkin\/scan/i.test(url) && method === 'POST') {
      const { token, eventGuid } = req.postDataJSON() as { token: string; eventGuid?: string };
      state.bodies.push({ path: 'scan', token, eventGuid });
      if (eventGuid && eventGuid.toLowerCase() !== EVENT_OF_TOKEN[token]) {
        return route.fulfill({ status: 422, json: { isSuccess: false, statusCode: 422, errorCode: 'WRONG_EVENT', message: 'This QR code is for a different event.' } });
      }
      state.scans.push(token);
      let ok = true;
      if (state.hold && state.hold.token === token) {
        const held = state.hold;
        state.hold = null;
        ok = await new Promise<boolean>((res) => { held.resolve = res; (held.h as unknown as { _arrive: () => void })._arrive(); });
      }
      if (!ok) return route.fulfill({ status: 422, json: { isSuccess: false, errorCode: 'TOKEN_REVOKED', message: 'Token has been revoked.' } });
      const ev = EVENT_OF_TOKEN[token];
      const g = GUESTS[ev].find((x) => TOKEN[x.guestId] === token)!;
      state.checked.set(token, new Date().toISOString());
      return route.fulfill({ status: 200, json: { isSuccess: true, data: { guestName: g.name, noOfPax: g.pax } } });
    }
    if (/\/checkin\/undo/i.test(url) && method === 'POST') {
      const { token, eventGuid } = req.postDataJSON() as { token: string; eventGuid?: string };
      state.bodies.push({ path: 'undo', token, eventGuid });
      if (eventGuid && eventGuid.toLowerCase() !== EVENT_OF_TOKEN[token]) {
        return route.fulfill({ status: 422, json: { isSuccess: false, statusCode: 422, errorCode: 'WRONG_EVENT', message: 'This QR code is for a different event.' } });
      }
      state.undos.push(token);
      state.checked.delete(token);
      return route.fulfill({ status: 200, json: { isSuccess: true, data: { guestName: 'x', noOfPax: 0 } } });
    }
    return route.fallback();
  });
  return state;
}

type State = Awaited<ReturnType<typeof seed>>;

/** Hold the next scan of `token` at the server until release(ok). */
function holdScan(state: State, token: string): Hold {
  let arrive!: () => void;
  const arrived = new Promise<void>((r) => { arrive = r; });
  const slot = { token, h: { arrived, release: () => {}, _arrive: arrive } as unknown as Hold } as NonNullable<State['hold']>;
  slot.h.release = (ok: boolean) => slot.resolve?.(ok);
  state.hold = slot;
  return slot.h;
}

async function open(page: Page) {
  await page.addInitScript(() => localStorage.setItem('mbd_help_bubble_hint_seen', '1'));
  await page.addInitScript(
    (ids) => localStorage.setItem('bigdays.whatsNew.v1', JSON.stringify({ firstSeenAt: 0, seen: ids })),
    RELEASES.map((r) => r.id),
  );
  await mockApi(page);
  await mockApiMultipleEvents(page);
  const state = await seed(page);
  await page.goto('/login');
  await page.waitForLoadState('domcontentloaded');
  await page.fill('input[type="email"]', MOCK_USER.email);
  await page.fill('input[type="password"]', 'password');
  await page.click('button[type="submit"]');
  await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 5000 });
  await page.evaluate((g) => localStorage.setItem('eventId', g), EA);
  await page.goto('/app/checkin');
  await page.waitForLoadState('networkidle');
  await expect(page.locator('h1:has-text("Guest Check-in")')).toBeVisible();
  await expect(manualRow(page, 'Alpha Family')).toBeVisible();
  return state;
}

const manualRow = (page: Page, name: string) =>
  page.locator('[data-tour="checkin-manual"] .px-4.py-3').filter({ hasText: name });
const recent = (page: Page) => page.getByText(/^Recent:/);

async function switchTo(page: Page, title: string) {
  await page.locator('button[aria-haspopup="listbox"]').first().click();
  await page.getByRole('option').filter({ hasText: title }).getByRole('button').click();
}

/** On B: nothing of A anywhere on the page. */
async function expectNothingOfA(page: Page) {
  await expect(manualRow(page, 'Bravo Friend')).toBeVisible();
  await expect(page.getByText('Alpha Family')).toHaveCount(0);
  await expect(recent(page)).toHaveCount(0);
  await expect(page.getByText(/pax checked in/)).toHaveCount(0);
  await expect(page.getByText('Clearing in 2s')).toHaveCount(0);
  await expect(page.getByText(/revoked|refused|failed/i)).toHaveCount(0);
  await expect(page.locator('[data-tour="checkin-stats"]')).toContainText('0 / 2 pax');
}

async function startCamera(page: Page) {
  await page.getByRole('button', { name: /Start Camera/i }).click();
  await expect.poll(() => page.evaluate(() => typeof (window as unknown as { __scan?: unknown }).__scan)).toBe('function');
}

test.describe('R-016: check-in is scoped to the selected event', () => {
  test.beforeEach(({ page }) => test.skip((page.viewportSize()?.width ?? 0) < 1024, 'the event switcher sits in the desktop navbar'));

  test('A manual check-in, then switch to B: no Recent row, no Undo for A, nothing sent for A', async ({ page }) => {
    const s = await open(page);
    await manualRow(page, 'Alpha Family').getByRole('button', { name: 'Check in' }).click();
    await expect(recent(page)).toHaveText('Recent: 1');
    await expect(page.getByRole('listitem').filter({ hasText: 'Alpha Family' }).getByRole('button', { name: 'Undo' })).toBeVisible();

    await switchTo(page, TITLE_B);
    await expectNothingOfA(page);
    expect(s.undos).toEqual([]);

    // Back to A: the check-in is on the server, shown from A's own fresh list.
    await switchTo(page, TITLE_A);
    await expect(manualRow(page, 'Alpha Family')).toContainText('In ✓');
    await expect(recent(page)).toHaveCount(0);
    expect(s.undos).toEqual([]);
  });

  test("A's slow manual check-in answers after the switch to B: B shows nothing of it", async ({ page }) => {
    const s = await open(page);
    const h = holdScan(s, 'tok-a-1');
    await manualRow(page, 'Alpha Family').getByRole('button', { name: 'Check in' }).click();
    await h.arrived;
    await switchTo(page, TITLE_B);
    await expect(manualRow(page, 'Bravo Friend')).toBeVisible();

    h.release(true);
    await expect.poll(() => s.checked.has('tok-a-1')).toBe(true);
    await page.waitForTimeout(500);
    await expectNothingOfA(page);
    expect(s.undos).toEqual([]);

    // A's refresh was not lost: A shows the check-in when reopened.
    await switchTo(page, TITLE_A);
    await expect(manualRow(page, 'Alpha Family')).toContainText('In ✓');
  });

  test("A's slow manual check-in fails after the switch to B: no error in B", async ({ page }) => {
    const s = await open(page);
    const h = holdScan(s, 'tok-a-1');
    await manualRow(page, 'Alpha Family').getByRole('button', { name: 'Check in' }).click();
    await h.arrived;
    await switchTo(page, TITLE_B);
    await expect(manualRow(page, 'Bravo Friend')).toBeVisible();
    h.release(false);
    await page.waitForTimeout(500);
    await expectNothingOfA(page);
    await expect(page.getByText(/QR code has been revoked/)).toHaveCount(0);
    expect(s.undos).toEqual([]);
    expect(s.bodies.filter((b) => b.path === 'undo')).toEqual([]);
  });

  test("A's camera scan answers after the switch: the camera is stopped and B shows nothing of it", async ({ page }) => {
    const s = await open(page);
    await startCamera(page);
    const h = holdScan(s, 'tok-a-1');
    // Fire and forget: the scan stays pending at the server until released.
    await page.evaluate(() => { void (window as unknown as { __scan: (t: string) => Promise<void> }).__scan('tok-a-1'); });
    await h.arrived;
    await switchTo(page, TITLE_B);
    await expect(manualRow(page, 'Bravo Friend')).toBeVisible();
    // The old session's camera was stopped, and B did not start one.
    await expect.poll(() => page.evaluate(() => (window as unknown as { __cameraOn?: boolean }).__cameraOn)).toBe(false);
    await expect(page.getByRole('button', { name: /Start Camera/i })).toBeVisible();

    h.release(true);
    await expect.poll(() => s.checked.has('tok-a-1')).toBe(true);
    await page.waitForTimeout(500);
    await expectNothingOfA(page);
    await expect(page.getByText('Alpha Family')).toHaveCount(0);
    expect(s.undos).toEqual([]);
    expect(s.bodies.filter((b) => b.path === 'undo')).toEqual([]);
  });

  test("A's name toast is cleared on the switch, not left over B", async ({ page }) => {
    await open(page);
    await manualRow(page, 'Alpha Family').getByRole('button', { name: 'Check in' }).click();
    const toastA = page.getByText('Alpha Family · 4 pax checked in');
    await expect(toastA).toBeVisible();
    await switchTo(page, TITLE_B);
    // Well before the toast's own 2s would run out (plus its exit).
    await expect(toastA).toHaveCount(0, { timeout: 1500 });
  });

  test("B: scanning A's QR is refused for the wrong event, A is not checked in, nothing is added", async ({ page }) => {
    const s = await open(page);
    await switchTo(page, TITLE_B);
    await expectNothingOfA(page);
    await startCamera(page);
    const listA = s.listGets[EA];
    const listB = s.listGets[EB];

    await page.evaluate(() => (window as unknown as { __scan: (t: string) => Promise<void> }).__scan('tok-a-1'));
    await expect(page.getByText(/This QR code is for another of your events/)).toBeVisible();
    expect(s.bodies).toEqual([{ path: 'scan', token: 'tok-a-1', eventGuid: EB }]);
    // Nothing written for A, nothing shown or counted for B.
    expect(s.checked.has('tok-a-1')).toBe(false);
    expect(s.scans).toEqual([]);
    await expect(recent(page)).toHaveCount(0);
    await expect(page.getByText(/pax checked in/)).toHaveCount(0);
    await expect(page.locator('[data-tour="checkin-stats"]')).toContainText('0 / 2 pax');
    await page.waitForTimeout(500);
    expect(s.listGets[EA]).toBe(listA);
    expect(s.listGets[EB]).toBe(listB);

    // B's own QR still checks in, for B.
    await expect(page.getByText(/This QR code is for another of your events/)).toHaveCount(0, { timeout: 3000 });
    await page.evaluate(() => (window as unknown as { __scan: (t: string) => Promise<void> }).__scan('tok-b-1'));
    await expect(recent(page)).toHaveText('Recent: 1');
    expect(s.bodies.at(-1)).toEqual({ path: 'scan', token: 'tok-b-1', eventGuid: EB });
    expect(s.checked.has('tok-b-1')).toBe(true);
    expect(s.checked.has('tok-a-1')).toBe(false);
  });

  test("B's own check-in and Undo only touch B", async ({ page }) => {
    const s = await open(page);
    await manualRow(page, 'Alpha Family').getByRole('button', { name: 'Check in' }).click();
    await expect(recent(page)).toHaveText('Recent: 1');
    await switchTo(page, TITLE_B);
    await expectNothingOfA(page);

    await manualRow(page, 'Bravo Friend').getByRole('button', { name: 'Check in' }).click();
    await expect(recent(page)).toHaveText('Recent: 1');
    const listB = s.listGets[EB];
    await page.getByRole('listitem').filter({ hasText: 'Bravo Friend' }).getByRole('button', { name: 'Undo' }).click();
    await expect(recent(page)).toHaveCount(0);
    expect(s.undos).toEqual(['tok-b-1']);
    expect(s.bodies.filter((b) => b.path === 'undo')).toEqual([{ path: 'undo', token: 'tok-b-1', eventGuid: EB }]);
    expect(s.bodies.filter((b) => b.path === 'scan').map((b) => [b.token, b.eventGuid])).toEqual([['tok-a-1', EA], ['tok-b-1', EB]]);
    await expect.poll(() => s.listGets[EB]).toBeGreaterThan(listB);
    // A's check-in is untouched.
    expect(s.checked.has('tok-a-1')).toBe(true);
    expect(s.checked.has('tok-b-1')).toBe(false);
  });
});
