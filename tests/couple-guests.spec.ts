/**
 * Couple guest list in the Studio look: header add, invitation setup, three figures
 * with a breakdown, and guests on the first phone screen. MOCKED responses.
 */
import { test, expect, type Page } from '@playwright/test';
import { gotoAuthenticated, MOCK_EVENT_GUID } from './helpers';

type Json = Record<string, unknown>;

const rsvp = (id: string, name: string, pax: number): Json => ({
  rsvpGuid: id, eventGuid: MOCK_EVENT_GUID, guestName: name, noOfPax: pax, phoneNo: '60123456789', remarks: '', answers: [],
});
const guest = (id: string, name: string, pax: number, rsvpId?: string): Json => ({
  guestId: id, name, pax, rsvpId, tableId: null, eventGuid: MOCK_EVENT_GUID, guestIndex: 1,
});

const RSVPS = [1, 2, 3, 4, 5].map((n) => rsvp(`r${n}`, `Family ${n}`, 2));
const GUESTS = RSVPS.map((r, i) => guest(`g${i}`, `Family ${i + 1}`, 2, r.rsvpGuid as string));

interface Server { rsvps: Json[]; guests: Json[]; design: 'published' | 'draft' | 'none' | 'error'; creates: Json[] }

async function open(page: Page, over: Partial<Server> = {}): Promise<Server> {
  const s: Server = { rsvps: RSVPS, guests: GUESTS, design: 'published', creates: [], ...over };
  await page.addInitScript(() => localStorage.setItem('uiMode', 'couple'));
  await gotoAuthenticated(page, '/app/guests');
  await page.route('**/__mock_api__/**', async (route) => {
    const url = route.request().url();
    if (route.request().method() === 'POST' && /\/rsvp\/Create$/i.test(url)) {
      const body = JSON.parse(route.request().postData() ?? '{}') as Json;
      s.creates.push(body);
      s.rsvps = [...s.rsvps, rsvp('r-new', String(body.guestName), Number(body.noOfPax))];
      return route.fulfill({ status: 200, json: { isSuccess: true, statusCode: 200, data: 'r-new' } });
    }
    if (route.request().method() !== 'GET') return route.fallback();
    if (/\/rsvp\/GetRsvp\/List\//i.test(url)) return route.fulfill({ status: 200, json: { isSuccess: true, data: s.rsvps } });
    if (/\/Guest\/ByEvent\//i.test(url)) return route.fulfill({ status: 200, json: { isSuccess: true, data: s.guests } });
    if (/\/RsvpDesign\//i.test(url)) {
      if (s.design === 'error') return route.fulfill({ status: 500, json: { isSuccess: false } });
      if (s.design === 'none') return route.fulfill({ status: 404, json: { isSuccess: false } });
      return route.fulfill({
        status: 200,
        json: {
          isSuccess: true,
          data: {
            rsvpDesignId: 1, eventId: 1, eventGuid: MOCK_EVENT_GUID, version: 1, isDraft: s.design !== 'published', isPublished: s.design === 'published',
            design: { blocks: [], flowPreset: 'serene', theme: { background: { type: 'color', color: '#fff' } }, layout: {} },
          },
        },
      });
    }
    return route.fallback();
  });
  await page.reload();
  await page.waitForLoadState('networkidle');
  return s;
}

const manage = (page: Page) => page.getByRole('button', { name: 'Manage invitation' });
const setup = (page: Page) => page.getByTestId('invitation-setup');

test.describe('Couple guests: invitation setup follows the confirmed publish state', () => {
  test('published: one Manage invitation link opens every option', async ({ page }) => {
    await open(page);
    await expect(setup(page)).toHaveCount(0);
    await manage(page).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Published');
    for (const name of ['Design invite', 'Edit questions', /Guest details/, 'Preview, publish and share']) {
      await expect(dialog.getByRole(name === 'Edit questions' || name instanceof RegExp ? 'button' : 'link', { name })).toBeVisible();
    }
  });

  for (const design of ['draft', 'none'] as const) {
    test(`${design}: only the setup card`, async ({ page }) => {
      await open(page, { design });
      await expect(setup(page)).toBeVisible();
      await expect(manage(page)).toHaveCount(0);
    });
  }

  test('a design that failed to load claims neither', async ({ page }) => {
    await open(page, { design: 'error' });
    await expect(manage(page)).toBeVisible({ timeout: 15_000 });
    await expect(setup(page)).toHaveCount(0);
    await manage(page).click();
    await expect(page.getByRole('dialog')).not.toContainText(/Published|Draft/);
  });
});

test('Add someone creates a reply with a Coming / Declined choice', async ({ page }) => {
  const s = await open(page);
  await page.getByRole('button', { name: '+ Add someone' }).click();
  await expect(page.getByText('Adds a reply for them. Anyone coming joins your guest list.')).toBeVisible();
  const form = page.locator('form').filter({ hasText: 'Guest Name' });
  await expect(form.getByRole('radio', { name: 'Coming' })).toBeChecked();
  await expect(form.getByRole('radio', { name: 'Declined' })).toBeVisible();
  await form.getByLabel('Guest Name').fill('New Person');
  await form.getByPlaceholder('e.g. 123456789').fill('123456789');
  await form.getByRole('button', { name: 'Create' }).click();
  await expect.poll(() => s.creates.length).toBe(1);
  expect(s.creates[0]).toMatchObject({ guestName: 'New Person', noOfPax: 1, isAttending: true });
  await expect(page.getByRole('button', { name: /New Person/ })).toBeVisible();
});

test('a guest without an RSVP is listed, counted in the seats and in the breakdown', async ({ page }) => {
  await open(page, { rsvps: [rsvp('r1', 'Family 1', 2), rsvp('r2', 'Family 2', 0)], guests: [GUESTS[0], guest('old', 'Old Entry', 3)] });
  await expect(page.getByRole('button', { name: /Old Entry/ })).toContainText('No RSVP');
  const stats = page.getByTestId('guest-stats');
  await expect(stats).not.toContainText('Added by you');
  await expect(stats.locator('.st-metrics > div')).toContainText(['5Seats needed', '5Without a table', '2Replies']);
  await stats.getByText('See breakdown').click();
  await expect(stats).toContainText('1 reply coming · 2 seats · 1 declined.');
  await expect(stats).toContainText('1 guest without an RSVP · 3 seats.');
  await expect(stats).toContainText('0 seated · 5 without a table.');
});

test('three guest rows fit on the first 390x844 screen when published', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await expect(manage(page)).toBeVisible();
  const third = await page.getByRole('button', { name: /Family 3/ }).boundingBox();
  const tabs = await page.locator('nav').last().boundingBox();
  expect(third!.y + third!.height).toBeLessThanOrEqual(tabs!.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
