/**
 * /app/crew and /crew-login: the phone and desktop rows, couple wording,
 * reset PIN & reinvite, and the sign-in form staying clear of the cookie card.
 */
import { test, expect, type Page } from '@playwright/test';
import { gotoAuthenticated, mockApi, MOCK_EVENT_GUID } from './helpers';

const CREW = [
  { crewGuid: 'crew-1', crewCode: 'C01', name: 'Aunty Chan', isActive: true, eventGuid: MOCK_EVENT_GUID, createdDate: '2026-05-01T00:00:00' },
  { crewGuid: 'crew-2', crewCode: 'C02', name: 'Priya', isActive: false, eventGuid: MOCK_EVENT_GUID, createdDate: '2026-05-02T00:00:00' },
];

interface Options { crew?: typeof CREW; failUpdate?: boolean; mode?: 'couple' | 'planner' }

async function open(page: Page, { crew = CREW, failUpdate = false, mode = 'planner' }: Options = {}) {
  const state = { updates: [] as Record<string, unknown>[] };
  await page.addInitScript((m) => {
    localStorage.setItem('mbd_help_bubble_hint_seen', '1');
    localStorage.setItem('uiMode', m);
  }, mode);
  await gotoAuthenticated(page, '/app/dashboard');
  await page.route('**/__mock_api__/**', async (route) => {
    const req = route.request();
    const ok = (data: unknown) => route.fulfill({ status: 200, json: { isSuccess: true, data } });
    if (/\/Crew\/ByEvent\//i.test(req.url())) return ok(crew);
    if (/\/Crew\/Create/i.test(req.url())) return ok({ ...CREW[0], crewGuid: 'crew-9', crewCode: 'CR-NEW1', name: req.postDataJSON().name });
    if (/\/Crew\/Update/i.test(req.url())) {
      state.updates.push(req.postDataJSON());
      if (failUpdate) return route.fulfill({ status: 500, json: { isSuccess: false, message: 'Could not save.' } });
      return ok(true);
    }
    return route.fallback();
  });
  await page.goto('/app/crew');
  return state;
}

const dialog = (page: Page) => page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Close' }) });

async function resetPin(page: Page, name: string) {
  await page.getByRole('button', { name: `Manage ${name}` }).click();
  await page.getByRole('button', { name: 'Reset PIN & reinvite' }).click();
  await page.getByLabel('New PIN (4 to 6 digits)').fill('4821');
  await page.getByLabel('Confirm PIN').fill('4821');
  await page.getByRole('button', { name: 'Reset PIN & prepare invite' }).click();
}

test('every member shows name, ID, status and a menu without sideways scrolling', async ({ page }) => {
  const isMobile = page.viewportSize()!.width < 1024;
  await open(page);
  const row = page.getByRole('row').filter({ hasText: 'Aunty Chan' });
  await expect(row).toContainText('C01');
  await expect(row).toContainText('Active');
  await expect(page.getByRole('button', { name: 'Edit Aunty Chan' })).toBeVisible({ visible: !isMobile });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);

  const menu = page.getByRole('button', { name: 'Manage Aunty Chan' });
  if (page.viewportSize()!.width < 640) expect((await menu.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await menu.click();
  await expect(dialog(page)).toContainText('C01 · Active · Created 01 May 2026');
  for (const action of ['Edit', 'Reset PIN & reinvite', 'Delete']) {
    await expect(dialog(page).getByRole('button', { name: action, exact: true })).toBeVisible();
  }
});

test('couple mode says Helpers', async ({ page }) => {
  await open(page, { mode: 'couple', crew: [] });
  await expect(page.getByRole('heading', { name: 'Helpers', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '+ Add helper' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Who can help on the day?' })).toBeVisible();
});

test('adding someone leads to an invite that can be copied', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page);
  await page.getByRole('button', { name: '+ Add crew' }).click();
  await page.getByLabel('Name').fill('Uncle Tan');
  await page.getByLabel('New PIN (4 to 6 digits)').fill('1234');
  await page.getByLabel('Confirm PIN').fill('1234');
  await page.getByRole('button', { name: 'Create & prepare invite' }).click();
  await expect(dialog(page)).toContainText('Invite Uncle Tan');
  await page.getByRole('button', { name: 'Copy invite message' }).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain('Crew ID CR-NEW1 and PIN 1234.');
  expect(text).toContain('/crew-login with event code');
});

test('reset PIN keeps an inactive member inactive and says so', async ({ page }) => {
  const state = await open(page);
  await resetPin(page, 'Priya');
  await expect(dialog(page)).toContainText('Invite Priya');
  await expect(dialog(page)).toContainText('Priya is inactive and cannot sign in.');
  expect(state.updates).toEqual([{ crewGuid: 'crew-2', name: 'Priya', isActive: false, pin: '4821' }]);
});

test('a failed reset shows the error and no invite', async ({ page }) => {
  await open(page, { failUpdate: true });
  await resetPin(page, 'Aunty Chan');
  await expect(page.getByRole('alert')).toHaveText('Could not save.');
  await expect(page.getByRole('button', { name: 'Copy invite message' })).toHaveCount(0);
});

test('crew sign-in: the cookie card covers no field and still works', async ({ page }) => {
  await mockApi(page);
  // mockApi answers the cookie question in advance; take that back.
  await page.addInitScript(() => localStorage.removeItem('bigdays.cookieConsent.v1'));
  await page.route('**/__mock_api__/**', (route) =>
    /\/User\/Refresh/i.test(route.request().url()) ? route.fulfill({ status: 401, json: {} }) : route.fallback()
  );
  await page.goto('/crew-login');
  const card = page.getByRole('dialog', { name: 'We use cookies' });
  await expect(card).toBeVisible();
  const cardBox = (await card.boundingBox())!;
  for (const control of [
    page.getByLabel('Event code'),
    page.getByLabel('Crew ID'),
    page.getByRole('textbox', { name: 'PIN' }).or(page.locator('#crew-pin')),
    page.getByRole('button', { name: 'Sign in' }),
  ]) {
    const box = (await control.boundingBox())!;
    const apart = box.y + box.height <= cardBox.y || box.x + box.width <= cardBox.x || box.y >= cardBox.y + cardBox.height;
    expect(apart).toBe(true);
  }
  await page.getByRole('button', { name: 'Reject analytics' }).click();
  await expect(card).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('bigdays.cookieConsent.v1'))).toContain('denied');
});

test('crew sign-in: a wrong PIN stays on the page and says so', async ({ page }) => {
  await mockApi(page);
  await page.route(/\/(Crew\/Login|User\/Refresh)/i, (route) =>
    route.fulfill({ status: 401, json: { isSuccess: false, message: 'Invalid crew credentials.' } }));
  await page.goto('/crew-login');
  await page.getByLabel('Event code').fill('ABC123');
  await page.getByLabel('Crew ID').fill('C01');
  await page.getByLabel('PIN', { exact: true }).fill('0000');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText('Invalid crew credentials.')).toBeVisible();
  await expect(page).toHaveURL(/crew-login/);
});
