/**
 * R-016 (FE): one error mapping for both check-in entries on /app/checkin
 * (camera scan and the manual "Check in" button), with a mocked API.
 *
 * For every refusal the door must see the right reason and nothing may look
 * like a check-in: no success panel or toast, no Recent entry, no count change,
 * and the mutation's onSuccess (which fires the "checkin scanned" analytics and
 * refetches /qr/list) must not run. The refetch is the observable stand-in for
 * onSuccess here, because analytics is a no-op in test builds.
 *
 * Only an explicit ALREADY_CHECKED_IN reads as "Already checked in". A 422
 * without a code we know, or an HTTP 200 that says isSuccess:false, is a
 * refusal and is never guessed to be a duplicate.
 *
 * The stats case: a guest who checked in and was then removed or declined
 * (the backend soft-deletes the guest, so /Guest/ByEvent no longer lists them)
 * keeps the check-in on the token, but after a refresh no longer counts.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { RELEASES } from '../src/components/whatsNew/releases';
import { mockApi, MOCK_USER, MOCK_EVENT_GUID } from './helpers';

type Guest = { guestId: string; name: string; phoneNo: string; pax: number; flag: string };
const ALL_GUESTS: Guest[] = [
  { guestId: 'g-group', name: 'Group of Five', phoneNo: '+60111111111', pax: 5, flag: 'Family' },
  { guestId: 'g-solo', name: 'Solo Guest', phoneNo: '+60122222222', pax: 1, flag: 'Friend' },
  { guestId: 'g-pair', name: 'Pair Guest', phoneNo: '+60133333333', pax: 2, flag: 'Friend' },
];
const TOKENS: Record<string, string> = { 'g-group': 'tok-group', 'g-solo': 'tok-solo', 'g-pair': 'tok-pair' };

type Reply = { status: number; json: unknown };

const REFUSALS: { name: string; reply: Reply; text: RegExp }[] = [
  {
    name: 'guest removed (GUEST_INACTIVE)',
    reply: { status: 422, json: { isSuccess: false, errorCode: 'GUEST_INACTIVE', message: 'This guest is no longer on the guest list.' } },
    text: /no longer on the guest list\. Please check with the host/,
  },
  {
    name: 'already checked in',
    reply: { status: 422, json: { isSuccess: false, errorCode: 'ALREADY_CHECKED_IN', message: 'Already checked in' } },
    text: /^Already checked in\.?$/,
  },
  {
    name: 'revoked',
    reply: { status: 422, json: { isSuccess: false, errorCode: 'TOKEN_REVOKED', message: 'Token has been revoked.' } },
    text: /QR code has been revoked/,
  },
  {
    name: 'wrong day',
    reply: { status: 422, json: { isSuccess: false, errorCode: 'WRONG_DAY', message: 'Not today' } },
    text: /QR not valid today/,
  },
  {
    name: 'invalid code (404)',
    reply: { status: 404, json: { isSuccess: false, message: 'Token not found' } },
    text: /Unknown QR code/,
  },
  {
    name: 'unknown 422',
    reply: { status: 422, json: { isSuccess: false, errorCode: 'SOMETHING_NEW', message: 'Validation failed' } },
    text: /Check-in was refused\. Nothing was recorded/,
  },
  {
    name: 'HTTP 200 with isSuccess:false',
    reply: { status: 200, json: { isSuccess: false, errorCode: null, statusCode: 422, message: 'Refused' } },
    text: /Check-in was refused\. Nothing was recorded/,
  },
];

async function seed(page: Page) {
  const state = {
    guests: [...ALL_GUESTS],
    checked: new Map<string, string>(),
    /** When set, every scan gets this answer and writes nothing. */
    refuse: null as Reply | null,
    qrListGets: 0,
    scans: [] as string[],
  };

  await page.route(/html5-qrcode/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/javascript',
      body: `export class Html5Qrcode {
        constructor(id) { window.__qrElement = id; }
        async start(_cam, _cfg, onDecoded) { this.cb = onDecoded; window.__scan = onDecoded; window.__cameras = (window.__cameras || 0) + 1; }
        async stop() { if (window.__scan === this.cb) window.__scan = undefined; window.__cameras -= 1; }
      }
      export default { Html5Qrcode };`,
    }),
  );

  await page.route('**/__mock_api__/**', async (route: Route) => {
    const req = route.request();
    const url = req.url();
    const method = req.method();
    if (new RegExp(`/Guest/ByEvent/${MOCK_EVENT_GUID}`, 'i').test(url) && method === 'GET') {
      return route.fulfill({ status: 200, json: { isSuccess: true, data: state.guests } });
    }
    if (/\/qr\/list\//i.test(url) && method === 'GET') {
      state.qrListGets++;
      // Tokens outlive their guest: a removed guest's check-in history stays on the token.
      const data = ALL_GUESTS.map((g) => ({
        guestId: g.guestId,
        eventId: MOCK_EVENT_GUID,
        token: TOKENS[g.guestId],
        generatedAt: '2026-12-01T00:00:00Z',
        isRevoked: false,
        checkedInAt: state.checked.get(TOKENS[g.guestId]) ?? null,
      }));
      return route.fulfill({ status: 200, json: { isSuccess: true, data } });
    }
    if (/\/checkin\/scan/i.test(url) && method === 'POST') {
      const { token } = req.postDataJSON() as { token: string };
      state.scans.push(token);
      if (state.refuse) return route.fulfill(state.refuse);
      const g = ALL_GUESTS.find((x) => TOKENS[x.guestId] === token)!;
      state.checked.set(token, new Date().toISOString());
      return route.fulfill({ status: 200, json: { isSuccess: true, data: { guestName: g.name, noOfPax: g.pax } } });
    }
    return route.fallback();
  });
  return state;
}

async function open(page: Page) {
  await page.addInitScript(() => localStorage.setItem('mbd_help_bubble_hint_seen', '1'));
  await page.addInitScript(
    (ids) => localStorage.setItem('bigdays.whatsNew.v1', JSON.stringify({ firstSeenAt: 0, seen: ids })),
    RELEASES.map((r) => r.id),
  );
  await mockApi(page);
  const state = await seed(page);
  await page.goto('/login');
  await page.waitForLoadState('domcontentloaded');
  await page.fill('input[type="email"]', MOCK_USER.email);
  await page.fill('input[type="password"]', 'password');
  await page.click('button[type="submit"]');
  await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 5000 });
  await page.evaluate((g) => localStorage.setItem('eventId', g), MOCK_EVENT_GUID);
  await page.goto('/app/checkin');
  await page.waitForLoadState('networkidle');
  await expect(page.getByTestId('checkin-stats')).toContainText('0 / 8 pax in');
  return state;
}

const stats = (page: Page) => page.getByTestId('checkin-stats');
const result = (page: Page) => page.getByTestId('scan-result');
const searchRow = (page: Page, name: string) => page.getByTestId('checkin-search').getByTestId('guest-row').filter({ hasText: name });
const openSearch = (page: Page) => page.getByRole('button', { name: 'Search', exact: true }).click();
const checkedCard = (page: Page) => stats(page).locator('> div').first();
const remainingCard = (page: Page) => stats(page).locator('> div').nth(1);

/** The camera starts by itself in Scan mode. */
async function startCamera(page: Page) {
  await expect.poll(() => page.evaluate(() => typeof (window as unknown as { __scan?: unknown }).__scan)).toBe('function');
}

/** Nothing about the failed attempt may look like a check-in. */
async function expectNothingRecorded(page: Page, state: Awaited<ReturnType<typeof seed>>, listGetsBefore: number) {
  await expect(stats(page)).toContainText('0 / 8 pax');
  await expect(page.getByTestId('recent-activity')).toContainText('No arrivals yet.');
  await expect(page.getByText('✓ Checked in')).toHaveCount(0);
  // onSuccess (analytics + /qr/list refetch) did not run.
  await page.waitForTimeout(300);
  expect(state.qrListGets).toBe(listGetsBefore);
}

/** "Already checked in" reloads the list once, to learn when. Every other refusal reloads nothing. */
const getsAfter = (before: number, name: string) => before + (name === 'already checked in' ? 1 : 0);

test.describe('R-016 check-in refusals, camera scan', () => {
  for (const c of REFUSALS) {
    test(`scan: ${c.name}`, async ({ page }) => {
      const state = await open(page);
      state.refuse = c.reply;
      await startCamera(page);
      const before = state.qrListGets;
      await page.evaluate((t) => (window as unknown as { __scan: (s: string) => void }).__scan(t), 'tok-solo');
      await expect(result(page).getByText(c.text)).toBeVisible();
      if (!/already/i.test(c.name)) await expect(page.getByText(/Already checked in/)).toHaveCount(0);
      expect(state.scans).toEqual(['tok-solo']);
      await expectNothingRecorded(page, state, getsAfter(before, c.name));
    });
  }
});

test.describe('R-016 check-in refusals, manual Check in', () => {
  for (const c of REFUSALS) {
    test(`manual: ${c.name}`, async ({ page }) => {
      const state = await open(page);
      state.refuse = c.reply;
      const before = state.qrListGets;
      await openSearch(page);
      const row = searchRow(page, 'Solo Guest');
      await row.getByRole('button', { name: 'Check in' }).click();
      await expect(result(page).getByText(c.text)).toBeVisible();
      if (!/already/i.test(c.name)) await expect(page.getByText(/Already checked in/)).toHaveCount(0);
      expect(state.scans).toEqual(['tok-solo']);
      await expectNothingRecorded(page, state, getsAfter(before, c.name));
      // The row is still not checked in.
      await openSearch(page);
      await expect(row.getByRole('button', { name: 'Check in' })).toBeVisible();
    });
  }
});

test.describe('R-016 stats count only the current guest list', () => {
  for (const how of ['removed', 'declined'] as const) {
    test(`a guest checked in and then ${how} drops out of the counts after a refresh`, async ({ page }) => {
      const state = await open(page);
      await openSearch(page);
      await searchRow(page, 'Pair Guest').getByRole('button', { name: 'Check in' }).click();
      await expect(result(page)).toContainText('✓ Checked in');
      await expect(result(page)).toContainText('Pair Guest');
      await expect(checkedCard(page)).toContainText(/1\s*\/\s*3/);
      await expect(checkedCard(page)).toContainText('2 / 8 pax');

      // Removed by the host, or declined in an RSVP edit: either way the backend
      // soft-deletes the guest and /Guest/ByEvent stops listing it. The token
      // keeps its checkedInAt (history is not erased).
      state.guests = ALL_GUESTS.filter((g) => g.guestId !== 'g-pair');
      expect(state.checked.has('tok-pair')).toBe(true);
      await page.reload();
      await page.waitForLoadState('networkidle');

      await expect(checkedCard(page)).toContainText(/0\s*\/\s*2 parties/);
      await expect(checkedCard(page)).toContainText('0 / 6 pax');
      await expect(remainingCard(page)).toContainText(/2 parties left/);
      await expect(remainingCard(page)).toContainText('6 pax left');
      expect(state.checked.get('tok-pair')).toBeTruthy();
    });
  }
});
