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
async function seedCheckin(page: Page, eventGuid = MOCK_EVENT_GUID) {
  const checked = new Map<string, string>(); // token -> iso time
  const writes: Writes = { scan: [], undo: [], other: [] };
  const guestByToken = new Map(GUESTS.map((g) => [TOKENS[g.guestId], g]));

  await page.route(/html5-qrcode/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/javascript',
      body: `export class Html5Qrcode {
        constructor(id) { window.__qrElement = id; }
        async start(_cam, _cfg, onDecoded) { window.__scan = onDecoded; }
        async stop() { window.__scan = undefined; }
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
      const data = GUESTS.map((g) => ({
        guestId: g.guestId,
        eventId: eventGuid,
        token: TOKENS[g.guestId],
        generatedAt: '2026-12-01T00:00:00Z',
        isRevoked: false,
        checkedInAt: checked.get(TOKENS[g.guestId]) ?? null,
      }));
      return route.fulfill({ status: 200, json: { isSuccess: true, data } });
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

async function openCheckin(page: Page) {
  await page.addInitScript(() => localStorage.setItem('mbd_help_bubble_hint_seen', '1'));
  await mockApi(page);
  const state = await seedCheckin(page);
  await loginAdmin(page, '/app/checkin');
  // Crew practice nudge / what's new must not cover the page.
  await expect(page.locator('h1:has-text("Guest Check-in")')).toBeVisible();
  return state;
}

const checkedStat = (page: Page) => page.locator('[data-tour="checkin-stats"]');

test.describe('C01 check-in', () => {
  test('scan a 5-guest group: counted once as 5 pax; an immediate repeat and a later repeat do not add', async ({ page }) => {
    const { writes } = await openCheckin(page);
    await expect(checkedStat(page)).toContainText('0 / 8 pax');
    await page.getByRole('button', { name: /Start Camera/i }).click();
    await expect.poll(() => page.evaluate(() => typeof (window as unknown as { __scan?: unknown }).__scan)).toBe('function');

    // Camera decoders fire the callback many times per second for one QR: three
    // back to back must produce one write (in-flight guard).
    await page.evaluate((t) => {
      const f = (window as unknown as { __scan: (s: string) => void }).__scan;
      f(t); f(t); f(t);
    }, TOKENS['g-group']);
    await expect(page.getByText('Group of Five').first()).toBeVisible();
    await expect(page.getByText('5 pax').first()).toBeVisible();
    await expect(checkedStat(page)).toContainText('5 / 8 pax');
    await expect(checkedStat(page)).toContainText('1');
    expect(writes.scan).toEqual(['tok-group']);

    // After the 2s result window the scanner is live again; the same QR is a repeat.
    await expect(page.getByText('Clearing in 2s')).toHaveCount(0, { timeout: 5000 });
    await scan(page, TOKENS['g-group']);
    await expect(page.getByText('Already checked in').first()).toBeVisible();
    expect(writes.scan).toEqual(['tok-group', 'tok-group']);
    await expect(checkedStat(page)).toContainText('5 / 8 pax');
    await expect(page.locator('h3:has-text("Recent: 1")')).toBeVisible();
    await page.screenshot({ path: 'C:/Users/User/Desktop/MYBigDay RSVP Evidence/R6/C01-checkin-repeat-scan-no-double-count.png' });
  });

  test('wrong-event / unknown QR shows "Unknown QR code" and changes nothing', async ({ page }) => {
    const { writes } = await openCheckin(page);
    await page.getByRole('button', { name: /Start Camera/i }).click();
    await expect.poll(() => page.evaluate(() => typeof (window as unknown as { __scan?: unknown }).__scan)).toBe('function');
    await scan(page, 'token-from-another-event');
    await expect(page.getByText('Unknown QR code')).toBeVisible();
    await expect(checkedStat(page)).toContainText('0 / 8 pax');
    expect(writes.scan).toEqual(['token-from-another-event']);
    await expect(page.getByText(/^Recent:/)).toHaveCount(0);
  });

  test('manual lookup by name, check in, then Undo from the guest row', async ({ page }) => {
    const { writes } = await openCheckin(page);
    await page.getByPlaceholder('Search by name or phone…').fill('pair');
    await expect(page.getByText('Solo Guest')).toHaveCount(0);
    const row = page.locator('div.px-4.py-3', { hasText: 'Pair Guest' });
    await row.getByRole('button', { name: 'Check in' }).click();
    await expect(page.getByText('Pair Guest · 2 pax checked in')).toBeVisible();
    await expect(checkedStat(page)).toContainText('2 / 8 pax');
    expect(writes.scan).toEqual(['tok-pair']);
    await page.screenshot({ path: 'C:/Users/User/Desktop/MYBigDay RSVP Evidence/R6/C01-checkin-manual-lookup.png' });

    await row.getByRole('button', { name: 'Undo' }).click();
    await expect(row.getByRole('button', { name: 'Check in' })).toBeVisible();
    await expect(checkedStat(page)).toContainText('0 / 8 pax');
    expect(writes.undo).toEqual(['tok-pair']);
  });

  test('undo from the Recent list reverses a scan', async ({ page }) => {
    const { writes } = await openCheckin(page);
    await page.getByRole('button', { name: /Start Camera/i }).click();
    await expect.poll(() => page.evaluate(() => typeof (window as unknown as { __scan?: unknown }).__scan)).toBe('function');
    await scan(page, TOKENS['g-group']);
    await expect(checkedStat(page)).toContainText('5 / 8 pax');
    await page.locator('li', { hasText: 'Group of Five' }).getByRole('button', { name: 'Undo' }).click();
    await expect(checkedStat(page)).toContainText('0 / 8 pax');
    await expect(page.getByText(/^Recent:/)).toHaveCount(0);
    expect(writes.undo).toEqual(['tok-group']);
  });

  test('Practice mode never writes: simulate scan, manual check-in, real QR rejected, zero non-GET requests', async ({ page }) => {
    const { writes } = await openCheckin(page);
    const writesBefore = writes.other.length; // sign-in traffic is not a practice write
    await page.getByRole('button', { name: /^Practice$/ }).click();
    await expect(page.getByText('Practice Check-in')).toBeVisible();
    // Manual tab first (the modal opens on it): check a demo guest in.
    await page.getByRole('button', { name: 'Check in' }).last().click();
    await expect(page.getByText('1 / 3 checked in')).toBeVisible();
    // QR tab: simulate a scan of another demo guest.
    await page.getByRole('button', { name: /QR scan/ }).click();
    await page.getByRole('button', { name: /Priya Kumar/ }).click();
    await page.getByRole('button', { name: /Simulate scan/i }).click();
    await expect(page.getByText(/Priya Kumar \(demo\)/).first()).toBeVisible();
    // A REAL guest QR through the practice camera is refused locally.
    await page.getByRole('button', { name: /Start Camera/i }).last().click();
    await expect.poll(() => page.evaluate(() => typeof (window as unknown as { __scan?: unknown }).__scan)).toBe('function');
    await scan(page, TOKENS['g-group']);
    await expect(page.getByText(/not a demo QR/i)).toBeVisible();
    await page.screenshot({ path: 'C:/Users/User/Desktop/MYBigDay RSVP Evidence/R6/C01-practice-mode-no-writes.png' });
    // Real stats untouched, and no request left the browser except GETs.
    await expect(checkedStat(page)).toContainText('0 / 8 pax');
    expect(writes.scan).toEqual([]);
    expect(writes.undo).toEqual([]);
    expect(writes.other.slice(writesBefore)).toEqual([]);
    const sandbox = await page.evaluate(() => localStorage.getItem('bigdays.practiceCheckIn.v1'));
    expect(sandbox).not.toBeNull();
  });
});

test.describe('C02 crew + normal user views', () => {
  test('crew login stores its event guid, loads that event only, checks a group in (FE mock)', async ({ page }) => {
    await mockApi(page);
    await page.addInitScript(() => {
      localStorage.setItem('mbd_help_bubble_hint_seen', '1');
      // Skip the once-per-session practice nudge so it does not cover the page.
      sessionStorage.setItem('bigdays.practiceCheckIn.crewSeen', '1');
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
    await expect(page.locator('h1:has-text("Guest Check-in")')).toBeVisible();

    expect(await page.evaluate(() => sessionStorage.getItem('crew_event_guid'))).toBe(CREW_EVENT);
    await expect(page.getByText('Group of Five')).toBeVisible();
    expect(seen.some((s) => s === `GET /Guest/ByEvent/${CREW_EVENT}`)).toBe(true);
    // Crew never calls the organiser's events-list endpoints.
    expect(seen.filter((s) => /GetEventsList/i.test(s))).toEqual([]);

    await page.getByRole('button', { name: /Start Camera/i }).click();
    await expect.poll(() => page.evaluate(() => typeof (window as unknown as { __scan?: unknown }).__scan)).toBe('function');
    await scan(page, TOKENS['g-group']);
    await expect(checkedStat(page)).toContainText('5 / 8 pax');
    expect(seen).toContain('POST /checkin/scan');
    expect(writes.scan).toEqual(['tok-group']);
    await page.screenshot({ path: 'C:/Users/User/Desktop/MYBigDay RSVP Evidence/R6/C02-crew-checkin-bound-event.png' });
  });

  const narrow = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;

  /** Planner view -> simple view. Below md the planner sidebar is a drawer behind "Toggle sidebar". */
  async function goSimple(page: Page) {
    if (narrow(page)) await page.getByLabel('Toggle sidebar').click();
    await page.getByRole('button', { name: 'Switch to simple view' }).click();
  }
  /** True when the page is in the simple view. Below md the switch lives in the Account menu. */
  async function inSimple(page: Page) {
    if (narrow(page)) {
      // The planner shell has no Account menu; only the simple shell does.
      if ((await page.getByLabel('Account').count()) === 0) return false;
      await page.getByLabel('Account').click();
      const there = await page.getByRole('button', { name: 'Switch to advanced view' }).isVisible();
      await page.keyboard.press('Escape');
      return there;
    }
    return page.getByRole('button', { name: /Switch to advanced view/i }).first().isVisible();
  }
  async function goAdvanced(page: Page) {
    if (narrow(page)) {
      const item = page.getByRole('button', { name: 'Switch to advanced view' });
      if (!(await item.isVisible())) await page.getByLabel('Account').click(); // menu may still be open
      await item.click();
    } else {
      await page.getByRole('button', { name: /Switch to advanced view/i }).first().click();
    }
  }
  async function expectSimple(page: Page, simple: boolean) {
    await expect.poll(() => inSimple(page)).toBe(simple);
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
