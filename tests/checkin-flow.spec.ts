/**
 * R6 / C01 + C02: check-in behaviour and crew binding, FE with a mocked API.
 *
 * Real camera/hardware is NOT exercised. The camera is replaced by a stub of the
 * dynamically imported `html5-qrcode` module whose start() hands the page's own
 * decode callback to window.__scan, so a "scan" runs the exact code the camera
 * decoder calls (CheckInPage -> POST /checkin/scan).
 *
 * Backend note: the wrong-event and crew-authorization decisions are made by the
 * backend. Here the mock plays those answers (404 / 422) and the spec proves the
 * FE shows the right feedback and never counts a rejected scan.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { RELEASES } from '../src/components/whatsNew/releases';
import {
  mockApi,
  setMockAuth,
  gotoAuthenticated,
  MOCK_USER,
  gotoAuthenticatedAsMember,
  MOCK_EVENT_GUID,
  MOCK_JWT_STAFF,
  MOCK_STAFF_USER,
} from './helpers';

const CREW_EVENT = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

const GUESTS = [
  { guestId: 'g-group', name: 'Group of Five', phoneNo: '+60111111111', pax: 5, flag: 'Family' },
  { guestId: 'g-solo', name: 'Solo Guest', phoneNo: '+60122222222', pax: 1, flag: 'Friend' },
  { guestId: 'g-pair', name: 'Pair Guest', phoneNo: '+60133333333', pax: 2, flag: 'Friend' },
];
const TOKENS: Record<string, string> = { 'g-group': 'tok-group', 'g-solo': 'tok-solo', 'g-pair': 'tok-pair' };

type Writes = { scan: string[]; undo: string[]; other: string[] };

/** Stub the camera library and make /checkin + /qr stateful. */
async function seedCheckin(page: Page, eventGuid = MOCK_EVENT_GUID, opts: { withoutQr?: string; blocked?: boolean } = {}) {
  let withoutQr = opts.withoutQr;
  const checked = new Map<string, string>(); // token -> iso time
  const writes: Writes = { scan: [], undo: [], other: [] };
  const guestByToken = new Map(GUESTS.map((g) => [TOKENS[g.guestId], g]));

  await page.route(/html5-qrcode/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/javascript',
      body: `export class Html5Qrcode {
        constructor(id) { window.__qrElement = id; }
        async start(_cam, _cfg, onDecoded) {
          if (${!!opts.blocked}) throw 'NotAllowedError: Permission denied';
          this.cb = onDecoded; window.__scan = onDecoded; window.__cameras = (window.__cameras || 0) + 1;
        }
        async stop() { if (window.__scan === this.cb) window.__scan = undefined; window.__cameras -= 1; }
      }
      export default { Html5Qrcode };`,
    }),
  );

  await page.route('**/__mock_api__/**', async (route: Route) => {
    const req = route.request();
    const url = req.url();
    const method = req.method();
    if (method !== 'GET') writes.other.push(`${method} ${url.replace(/^.*__mock_api__/, '')}`);
    if (new RegExp(`/Guest/ByEvent/${eventGuid}`, 'i').test(url) && method === 'GET') {
      return route.fulfill({ status: 200, json: { isSuccess: true, data: GUESTS } });
    }
    if (/\/qr\/list\//i.test(url) && method === 'GET') {
      const data = GUESTS.filter((g) => g.guestId !== withoutQr).map((g) => ({
        guestId: g.guestId,
        eventId: eventGuid,
        token: TOKENS[g.guestId],
        generatedAt: '2026-12-01T00:00:00Z',
        isRevoked: false,
        checkedInAt: checked.get(TOKENS[g.guestId]) ?? null,
      }));
      return route.fulfill({ status: 200, json: { isSuccess: true, data } });
    }
    if (/\/qr\/generate/i.test(url) && method === 'POST') {
      withoutQr = undefined;
      return route.fulfill({ status: 200, json: { isSuccess: true, data: { generated: 1, skipped: 2 } } });
    }
    if (/\/checkin\/scan/i.test(url) && method === 'POST') {
      const { token } = req.postDataJSON() as { token: string };
      writes.scan.push(token);
      const g = guestByToken.get(token);
      if (!g) return route.fulfill({ status: 404, json: { isSuccess: false, message: 'Token not found' } });
      if (checked.has(token)) {
        return route.fulfill({ status: 422, json: { isSuccess: false, errorCode: 'ALREADY_CHECKED_IN', message: 'Already checked in' } });
      }
      checked.set(token, new Date().toISOString());
      return route.fulfill({ status: 200, json: { isSuccess: true, data: { guestName: g.name, noOfPax: g.pax } } });
    }
    if (/\/checkin\/undo/i.test(url) && method === 'POST') {
      const { token } = req.postDataJSON() as { token: string };
      writes.undo.push(token);
      checked.delete(token);
      const g = guestByToken.get(token)!;
      return route.fulfill({ status: 200, json: { isSuccess: true, data: { guestName: g.name, noOfPax: g.pax } } });
    }
    return route.fallback();
  });
  return { writes, checked };
}

const scan = (page: Page, token: string) => page.evaluate((t) => (window as unknown as { __scan: (s: string) => void }).__scan(t), token);

async function silenceWhatsNew(page: Page) {
  await page.addInitScript(
    (ids) => localStorage.setItem('bigdays.whatsNew.v1', JSON.stringify({ firstSeenAt: 0, seen: ids })),
    RELEASES.map((r) => r.id),
  );
}

/** gotoAuthenticated calls mockApi itself (and later routes win), so sign in by hand after seeding. */
async function loginAdmin(page: Page, path: string) {
  await silenceWhatsNew(page);
  await page.goto('/login');
  await page.waitForLoadState('domcontentloaded');
  await page.fill('input[type="email"]', MOCK_USER.email);
  await page.fill('input[type="password"]', 'password');
  await page.click('button[type="submit"]');
  await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 5000 });
  await page.evaluate((g) => localStorage.setItem('eventId', g), MOCK_EVENT_GUID);
  await page.goto(path);
  await page.waitForLoadState('networkidle');
}

async function openCheckin(page: Page, opts: { withoutQr?: string; blocked?: boolean } = {}) {
  await page.addInitScript(() => localStorage.setItem('mbd_help_bubble_hint_seen', '1'));
  await mockApi(page);
  const state = await seedCheckin(page, MOCK_EVENT_GUID, opts);
  await loginAdmin(page, '/app/checkin');
  await expect(checkedStat(page)).toContainText('pax in');
  return state;
}

const checkedStat = (page: Page) => page.locator('[data-tour="checkin-stats"]');
const result = (page: Page) => page.getByTestId('scan-result');
const searchRows = (page: Page) => page.getByTestId('checkin-search').getByTestId('guest-row');
const recentRows = (page: Page) => page.getByTestId('recent-activity').getByTestId('guest-row');
const openSearch = (page: Page) => page.getByRole('button', { name: 'Search', exact: true }).click();
const cameraReady = (page: Page) =>
  expect.poll(() => page.evaluate(() => typeof (window as unknown as { __scan?: unknown }).__scan)).toBe('function');

test.describe('C01 check-in', () => {
  test('scan a 5-guest group: counted once as 5 pax; an immediate repeat and a later repeat do not add', async ({ page }) => {
    const { writes } = await openCheckin(page);
    await expect(checkedStat(page)).toContainText('0 / 8 pax');
    await cameraReady(page);

    // Camera decoders fire the callback many times per second for one QR.
    await page.evaluate((t) => {
      const f = (window as unknown as { __scan: (s: string) => void }).__scan;
      f(t); f(t); f(t);
    }, TOKENS['g-group']);
    await expect(result(page)).toContainText('✓ Checked in');
    await expect(result(page)).toContainText('Group of Five');
    await expect(result(page)).toContainText('5 pax · No table yet');
    await expect(result(page)).toContainText(/Checked in at \d/);
    await expect(checkedStat(page)).toContainText('5 / 8 pax');
    await expect(checkedStat(page)).toContainText('1 / 3 parties');
    expect(writes.scan).toEqual(['tok-group']);

    // Still in view for longer than the hold: never read again, and the result never times out.
    for (let i = 0; i < 9; i++) {
      await page.waitForTimeout(500);
      await scan(page, TOKENS['g-group']);
    }
    expect(writes.scan).toEqual(['tok-group']);
    await expect(result(page)).toContainText('✓ Checked in');

    // Out of view, then shown again: a new scan.
    await page.waitForTimeout(3300);
    await scan(page, TOKENS['g-group']);
    await expect(result(page)).toContainText('Already checked in');
    await expect(result(page)).toContainText(/Checked in at \d/);
    expect(writes.scan).toEqual(['tok-group', 'tok-group']);
    await expect(checkedStat(page)).toContainText('5 / 8 pax');
    await expect(recentRows(page)).toHaveCount(1);
  });

  test('another guest is accepted at once, and two codes in view do not take turns', async ({ page }) => {
    const { writes } = await openCheckin(page);
    await cameraReady(page);
    await scan(page, TOKENS['g-group']);
    await expect(result(page)).toContainText('Group of Five');
    await scan(page, TOKENS['g-solo']);
    await expect(result(page)).toContainText('Solo Guest');
    for (let i = 0; i < 10; i++) {
      await scan(page, TOKENS[i % 2 ? 'g-solo' : 'g-group']);
      await page.waitForTimeout(100);
    }
    await expect(result(page)).toContainText('Solo Guest');
    expect(writes.scan).toEqual(['tok-group', 'tok-solo']);
  });

  test('Undo for a guest another phone already undid tells the truth and corrects the list', async ({ page }) => {
    const { checked } = await openCheckin(page);
    await cameraReady(page);
    await scan(page, TOKENS['g-group']);
    await expect(checkedStat(page)).toContainText('5 / 8 pax');
    checked.clear();
    await page.route(/\/checkin\/undo/i, (route) =>
      route.fulfill({ status: 422, json: { isSuccess: false, errorCode: 'NOT_CHECKED_IN', message: 'Guest is not checked in.' } }));
    await result(page).getByRole('button', { name: 'Undo' }).click();
    await expect(result(page)).toContainText('already undone. They are not checked in');
    await expect(checkedStat(page)).toContainText('0 / 8 pax');
  });

  test('a good result shrinks to a strip that frees the camera view; a refusal stays until dismissed', async ({ page }) => {
    await openCheckin(page);
    await cameraReady(page);
    await scan(page, TOKENS['g-group']);
    await expect(result(page)).toContainText('Ready for the next scan');
    await expect(result(page)).not.toContainText('Ready for the next scan', { timeout: 5000 });
    await expect(result(page)).toContainText('Group of Five');
    await expect(result(page)).toContainText('✓ Checked in');
    await expect(result(page).getByRole('button', { name: 'Undo' })).toBeVisible();

    await scan(page, 'not-a-guest');
    await page.waitForTimeout(3500);
    await expect(result(page)).toContainText('Not found');
    await result(page).getByRole('button', { name: 'Dismiss' }).click();
    await expect(result(page)).toContainText('Ready to scan');
  });

  test('two quick scans send one request at a time; the second is read on a later frame', async ({ page }) => {
    const { writes } = await openCheckin(page);
    await cameraReady(page);
    await page.evaluate(([a, b]) => {
      const f = (window as unknown as { __scan: (s: string) => void }).__scan;
      f(a); f(b);
    }, [TOKENS['g-group'], TOKENS['g-solo']]);
    await expect(result(page)).toContainText('Group of Five');
    expect(writes.scan).toEqual(['tok-group']);
    await scan(page, TOKENS['g-solo']);
    await expect(result(page)).toContainText('Solo Guest');
    expect(writes.scan).toEqual(['tok-group', 'tok-solo']);
  });

  test('Undo on the result card does not check the code still in view back in', async ({ page }) => {
    const { writes } = await openCheckin(page);
    await cameraReady(page);
    await scan(page, TOKENS['g-group']);
    await result(page).getByRole('button', { name: 'Undo' }).click();
    await expect(result(page)).toContainText('Check-in undone');
    await scan(page, TOKENS['g-group']);
    await expect(checkedStat(page)).toContainText('0 / 8 pax');
    expect(writes.scan).toEqual(['tok-group']);
    await result(page).getByRole('button', { name: 'Check in' }).click();
    await expect(checkedStat(page)).toContainText('5 / 8 pax');
  });

  test('Search stops the camera, Scan starts it again, leaving the page releases it', async ({ page }) => {
    await openCheckin(page);
    await cameraReady(page);
    const cameras = () => page.evaluate(() => (window as unknown as { __cameras: number }).__cameras);
    await openSearch(page);
    await expect.poll(cameras).toBe(0);
    await page.getByRole('button', { name: 'Scan', exact: true }).click();
    await expect.poll(cameras).toBe(1);
    // Client-side navigation: a reload would release the camera whatever the page does.
    await page.evaluate(() => { history.pushState({}, '', '/app/dashboard'); dispatchEvent(new PopStateEvent('popstate')); });
    await expect(page).toHaveURL(/dashboard/);
    await expect.poll(cameras).toBe(0);
  });

  test('wrong-event / unknown QR shows "Unknown QR code" and changes nothing', async ({ page }) => {
    const { writes } = await openCheckin(page);
    await cameraReady(page);
    await scan(page, 'token-from-another-event');
    await expect(result(page)).toContainText('Unknown QR code');
    await expect(checkedStat(page)).toContainText('0 / 8 pax');
    expect(writes.scan).toEqual(['token-from-another-event']);
    await expect(page.getByText(/^Recent:/)).toHaveCount(0);
  });

  test('a result on screen never hides the way to restart the camera', async ({ page }) => {
    await openCheckin(page);
    await cameraReady(page);
    await scan(page, TOKENS['g-group']);
    await page.getByRole('button', { name: 'Stop camera' }).click();
    await expect(result(page)).toContainText('Group of Five');
    await result(page).getByRole('button', { name: 'Start Camera' }).click();
    await cameraReady(page);
    await expect(result(page)).toContainText('Ready for the next scan');
  });

  test('manual lookup by name, check in, then Undo from the guest row', async ({ page }) => {
    const { writes } = await openCheckin(page);
    await openSearch(page);
    await page.getByRole('searchbox').fill('pair');
    await expect(searchRows(page)).toHaveCount(1);
    await searchRows(page).getByRole('button', { name: 'Check in' }).click();
    // The result shows over the camera, as for a scan.
    await expect(result(page)).toContainText('Pair Guest');
    await expect(checkedStat(page)).toContainText('2 / 8 pax');
    expect(writes.scan).toEqual(['tok-pair']);

    await openSearch(page);
    await searchRows(page).filter({ hasText: 'Pair Guest' }).getByRole('button', { name: 'Undo' }).click();
    await expect(result(page)).toContainText('Check-in undone');
    await expect(checkedStat(page)).toContainText('0 / 8 pax');
    expect(writes.undo).toEqual(['tok-pair']);
  });

  test('undo from Recent activity reverses a scan', async ({ page }) => {
    const { writes } = await openCheckin(page);
    await cameraReady(page);
    await scan(page, TOKENS['g-group']);
    await expect(checkedStat(page)).toContainText('5 / 8 pax');
    await recentRows(page).filter({ hasText: 'Group of Five' }).getByRole('button', { name: 'Undo' }).dblclick();
    await expect(checkedStat(page)).toContainText('0 / 8 pax');
    await expect(page.getByTestId('recent-activity')).toContainText('No arrivals yet.');
    expect(writes.undo).toEqual(['tok-group']);
  });

  test('a guest without a QR needs a confirmation, then generates the pass and checks in', async ({ page }) => {
    const { writes } = await openCheckin(page, { withoutQr: 'g-solo' });
    await openSearch(page);
    const row = searchRows(page).filter({ hasText: 'Solo Guest' });
    await expect(row).toContainText('No QR code');
    await row.getByRole('button', { name: 'Check in without QR' }).click();
    await expect(page.getByRole('dialog')).toContainText('Confirm Solo Guest is here');
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    expect(writes.scan).toEqual([]);
    expect(writes.other.filter((w) => /generate/i.test(w))).toEqual([]);

    await row.getByRole('button', { name: 'Check in without QR' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Check in' }).click();
    await expect(result(page)).toContainText('✓ Checked in');
    expect(writes.other.filter((w) => /generate/i.test(w))).toHaveLength(1);
    expect(writes.scan).toEqual(['tok-solo']);
  });

  for (const failure of [
    { name: 'server error', act: (route: Route) => route.fulfill({ status: 500, json: {} }), text: 'The server had a problem' },
    { name: 'no answer', act: (route: Route) => route.abort('failed'), text: 'No answer from the server' },
  ]) {
    test(`${failure.name}: not confirmed, nothing shown as done, retry reads the same code`, async ({ page }) => {
      await openCheckin(page);
      await cameraReady(page);
      let calls = 0;
      await page.route(/\/checkin\/scan/i, (route) => { calls++; return failure.act(route); });
      await scan(page, TOKENS['g-group']);
      await expect(result(page)).toContainText('Not confirmed');
      await expect(result(page)).toContainText(failure.text);
      await expect(checkedStat(page)).toContainText('0 / 8 pax');
      await expect(page.getByText('✓ Checked in')).toHaveCount(0);
      await scan(page, TOKENS['g-group']);
      expect(calls).toBe(1);
      await result(page).getByRole('button', { name: 'Scan again' }).click();
      await scan(page, TOKENS['g-group']);
      await expect.poll(() => calls).toBe(2);
    });
  }

  test('a request that never answers is reported as not confirmed', async ({ page }) => {
    await page.clock.install();
    await openCheckin(page);
    await cameraReady(page);
    await page.route(/\/checkin\/scan/i, () => {});
    await scan(page, TOKENS['g-group']);
    await expect(result(page)).toContainText('Checking');
    await page.clock.fastForward(16_000);
    await expect(result(page)).toContainText('Not confirmed');
  });

  test('offline: says so, releases the camera, offers no action, and recovers', async ({ page, context }) => {
    const { writes } = await openCheckin(page);
    await cameraReady(page);
    await context.setOffline(true);
    await expect(result(page)).toContainText('Offline');
    await expect.poll(() => page.evaluate(() => (window as unknown as { __cameras: number }).__cameras)).toBe(0);
    await openSearch(page);
    await expect(page.getByRole('dialog')).toContainText('Reconnect');
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    expect(writes.scan).toEqual([]);
    await context.setOffline(false);
    await cameraReady(page);
    await expect(result(page)).toContainText('Ready to scan');
  });

  test('camera blocked: says what to do and offers search', async ({ page }) => {
    await openCheckin(page, { blocked: true });
    await expect(result(page)).toContainText('Camera blocked');
    await result(page).getByRole('button', { name: 'Search by name' }).click();
    await expect(searchRows(page)).toHaveCount(3);
  });

  test('Practice never writes: demo scans, search, undo, a real QR refused, zero non-GET requests', async ({ page }) => {
    const { writes } = await openCheckin(page);
    await cameraReady(page);
    const writesBefore = writes.other.length; // sign-in traffic is not a practice write
    await page.getByRole('button', { name: /^Practice$/ }).click();
    await expect(page.getByText('Practice · No live changes')).toBeVisible();
    await expect(checkedStat(page)).toContainText('0 / 7 pax');
    await cameraReady(page);

    // A REAL guest QR is refused locally.
    await scan(page, TOKENS['g-group']);
    await expect(result(page)).toContainText('not a demo QR');
    await page.getByText('Practice QR codes').click();
    await page.getByRole('button', { name: 'Simulate scan' }).first().click();
    await expect(result(page)).toContainText('Alex Tan (demo)');
    await openSearch(page);
    await searchRows(page).filter({ hasText: 'Priya Kumar' }).getByRole('button', { name: 'Check in' }).click();
    await expect(checkedStat(page)).toContainText('3 / 7 pax');
    await recentRows(page).filter({ hasText: 'Priya Kumar' }).getByRole('button', { name: 'Undo' }).click();
    await expect(checkedStat(page)).toContainText('2 / 7 pax');

    expect(writes.scan).toEqual([]);
    expect(writes.undo).toEqual([]);
    expect(writes.other.slice(writesBefore)).toEqual([]);

    await page.getByRole('button', { name: 'End practice' }).click();
    await expect(checkedStat(page)).toContainText('0 / 8 pax');
    await expect(page.getByTestId('recent-activity')).toContainText('No arrivals yet.');
  });

  test('phone, tablet and desktop: no sideways scroll, no help bubble', async ({ page }) => {
    await openCheckin(page);
    await cameraReady(page);
    await scan(page, TOKENS['g-group']);
    for (const width of [390, 768, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    }
    await expect(page.locator('[data-tour="help-bubble"]')).toHaveCount(0);
  });
});

test.describe('C02 crew + normal user views', () => {
  test('crew login stores its event guid, loads that event only, checks a group in (FE mock)', async ({ page }) => {
    await mockApi(page);
    await page.addInitScript(() => {
      localStorage.setItem('mbd_help_bubble_hint_seen', '1');
    });
    const { writes } = await seedCheckin(page, CREW_EVENT);
    const seen: string[] = [];
    await page.route('**/__mock_api__/**', async (route) => {
      const url = route.request().url();
      seen.push(`${route.request().method()} ${url.replace(/^.*__mock_api__/, '')}`);
      if (/\/Crew\/Login/i.test(url)) {
        return route.fulfill({ status: 200, json: { isSuccess: true, data: { accessToken: MOCK_JWT_STAFF, eventGuid: CREW_EVENT } } });
      }
      if (/\/User\/Refresh/i.test(url)) return route.fulfill({ status: 200, json: { accessToken: MOCK_JWT_STAFF } });
      if (/\/User\//i.test(url) && route.request().method() === 'GET') {
        return route.fulfill({ status: 200, json: { isSuccess: true, data: MOCK_STAFF_USER } });
      }
      return route.fallback();
    });

    await page.goto('/crew-login');
    await page.getByPlaceholder('Event Code from your organiser').fill('EVT123');
    await page.getByPlaceholder('e.g. CR-001').fill('CR-001');
    await page.getByPlaceholder('4–6 digit PIN').fill('123456');
    await page.getByRole('button', { name: /sign in|log in|enter/i }).first().click();
    await expect(page).toHaveURL(/\/app\/checkin/);
    // First run: one screen, two choices, and the choice is remembered for the session.
    await expect(page.getByRole('heading', { name: 'Welcome to check-in' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Practice', exact: true })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('button', { name: 'Start live check-in' }).click();

    expect(await page.evaluate(() => sessionStorage.getItem('crew_event_guid'))).toBe(CREW_EVENT);
    await expect(checkedStat(page)).toContainText('0 / 8 pax');
    expect(seen.some((s) => s === `GET /Guest/ByEvent/${CREW_EVENT}`)).toBe(true);
    // Crew never calls the organiser's events-list endpoints.
    expect(seen.filter((s) => /GetEventsList/i.test(s))).toEqual([]);

    await cameraReady(page);
    await scan(page, TOKENS['g-group']);
    await expect(checkedStat(page)).toContainText('5 / 8 pax');
    expect(seen).toContain('POST /checkin/scan');
    expect(writes.scan).toEqual(['tok-group']);
  });

  /** The Couple | Planner control in the header, the same at every width. */
  const viewButton = (page: Page, name: 'Couple' | 'Planner') =>
    page.getByRole('group', { name: 'Workspace view' }).getByRole('button', { name, exact: true });
  const goSimple = (page: Page) => viewButton(page, 'Couple').click();
  const goAdvanced = (page: Page) => viewButton(page, 'Planner').click();
  async function expectSimple(page: Page, simple: boolean) {
    await expect(viewButton(page, 'Couple')).toHaveAttribute('aria-pressed', String(simple));
    await expect(viewButton(page, 'Planner')).toHaveAttribute('aria-pressed', String(!simple));
    // The pressed state must match the shell on screen: only couple mode has a Money tab.
    await expect(page.getByRole('link', { name: 'Money' })).toHaveCount(simple ? 1 : 0);
  }

  test('normal user has two views and the choice persists across reload and navigation', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('mbd_help_bubble_hint_seen', '1'));
    await gotoAuthenticated(page, '/app/dashboard');
    // Admin default is the planner (advanced) view, with no saved preference.
    await expectSimple(page, false);
    expect(await page.evaluate(() => localStorage.getItem('uiMode'))).toBeNull();

    await goSimple(page);
    await expectSimple(page, true);
    expect(await page.evaluate(() => localStorage.getItem('uiMode'))).toBe('couple');

    await page.reload();
    await page.waitForLoadState('networkidle');
    await expectSimple(page, true);
    await page.goto('/app/guests');
    await expectSimple(page, true);

    await goAdvanced(page);
    await expectSimple(page, false);
    await page.reload();
    await page.waitForLoadState('networkidle');
    await expectSimple(page, false);
    expect(await page.evaluate(() => localStorage.getItem('uiMode'))).toBe('planner');
  });

  test('a Member (role 3) defaults to the simple view with no saved preference', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('mbd_help_bubble_hint_seen', '1'));
    await gotoAuthenticatedAsMember(page, '/app/dashboard');
    await expectSimple(page, true);
    expect(await page.evaluate(() => localStorage.getItem('uiMode'))).toBeNull();
  });
});

void setMockAuth;
