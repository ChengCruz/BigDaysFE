/**
 * R6 / H02: Couple Home states that tests/couple-home.spec.ts does not already
 * pin, plus the "failure never writes twice" checks for the two write flows a
 * couple reaches from Home (a checklist task, a budget payment).
 *
 * Already covered in couple-home.spec.ts (cited in the delivery doc):
 *   before the wedding  'leads with the event and a days/hours/minutes countdown'
 *   on the day          'switches to check-in on the day itself', 'today beats an empty guest list'
 *   after               'day passed beats every outstanding task'
 *   over budget         'flags being over budget when nothing else is outstanding'
 *   dashboard failure   'a failed dashboard keeps the hero and offers a section Retry'
 * Added here: no budget set, permission error (403), Home never writes, and
 * the double-write guards.
 */
import { test, expect, type Page } from '@playwright/test';
import { gotoAuthenticated, MOCK_DASHBOARD, MOCK_BUDGET } from './helpers';

const EVIDENCE = 'C:/Users/User/Desktop/MYBigDay RSVP Evidence/R6';

async function coupleHome(page: Page, patch?: (d: typeof MOCK_DASHBOARD) => unknown, status = 200) {
  await page.addInitScript(() => {
    localStorage.setItem('uiMode', 'couple');
    localStorage.setItem('mbd_help_bubble_hint_seen', '1');
  });
  await gotoAuthenticated(page, '/app/dashboard');
  await page.route('**/__mock_api__/**', async (route) => {
    if (/\/Dashboard\/Summary\//i.test(route.request().url())) {
      if (status !== 200) return route.fulfill({ status, json: { isSuccess: false, message: 'Forbidden' } });
      const d = patch ? patch(structuredClone(MOCK_DASHBOARD)) : MOCK_DASHBOARD;
      return route.fulfill({ status: 200, json: { isSuccess: true, data: d } });
    }
    return route.fallback();
  });
  await page.reload();
  await page.waitForLoadState('networkidle');
}

test.describe('H02 Couple Home: extra states', () => {
  test('no budget set (all zeros): Home renders, no budget warning, no NaN', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await coupleHome(page, (d) => {
      d.budgetStats = { totalBudget: 0, spentAmount: 0, remainingAmount: 0, spentPercentage: 0, status: 0 };
      d.rsvpStats.pendingCount = 0;
      d.tableStats.unassignedGuests = 0;
      return d;
    });
    await expect(page.locator('h1:has-text("Test Wedding")')).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("You're over budget")).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText('NaN');
    expect(pageErrors).toEqual([]);
    await page.screenshot({ path: `${EVIDENCE}/H02-home-no-budget.png`, fullPage: true });
  });

  test('backend sends no budgetStats at all: Home still renders', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await coupleHome(page, (d) => {
      const x = d as unknown as Record<string, unknown>;
      delete x.budgetStats;
      return x;
    });
    await expect(page.locator('h1:has-text("Test Wedding")')).toBeVisible({ timeout: 15000 });
    expect(pageErrors).toEqual([]);
  });

  test('permission error (403) on the dashboard keeps the hero and offers Retry, no crash', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await coupleHome(page, undefined, 403);
    await expect(page.locator('h1:has-text("Test Wedding")')).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('alert').getByRole('button', { name: 'Retry' })).toBeVisible();
    expect(pageErrors).toEqual([]);
    await page.screenshot({ path: `${EVIDENCE}/H02-home-permission-error.png`, fullPage: true });
  });

  for (const [label, date] of [
    ['before the wedding', '2030-06-01'],
    ['on the day', new Date().toISOString().slice(0, 10)],
    ['after the wedding', '2020-01-01'],
  ] as const) {
    test(`Home only reads: no write request while rendering ${label}`, async ({ page }) => {
      const writes: string[] = [];
      await page.addInitScript(() => {
        localStorage.setItem('uiMode', 'couple');
        localStorage.setItem('mbd_help_bubble_hint_seen', '1');
      });
      await gotoAuthenticated(page, '/app/dashboard');
      await page.route('**/__mock_api__/**', async (route) => {
        const r = route.request();
        if (/\/Dashboard\/Summary\//i.test(r.url())) {
          const d = structuredClone(MOCK_DASHBOARD);
          d.eventStats.eventDate = date;
          return route.fulfill({ status: 200, json: { isSuccess: true, data: d } });
        }
        // Session refresh on page load is auth plumbing, not a data write.
        if (r.method() !== 'GET' && !/\/User\/RefreshToken/i.test(r.url())) writes.push(`${r.method()} ${r.url()}`);
        return route.fallback();
      });
      await page.reload();
      await page.waitForLoadState('networkidle');
      await expect(page.locator('h1:has-text("Test Wedding")')).toBeVisible({ timeout: 15000 });
      await page.screenshot({ path: `${EVIDENCE}/H02-home-${label.replace(/ /g, '-')}.png`, fullPage: true });
      expect(writes).toEqual([]);
    });
  }
});

test.describe('H02 failed writes are issued once per action', () => {
  // gotoAuthenticated installs its own mockApi (later routes win), so sign in first, then override and reload.
  test('a failing budget payment is POSTed once even when Save is hit twice quickly', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('mbd_help_bubble_hint_seen', '1'));
    await gotoAuthenticated(page, '/app/budget');
    const posts: string[] = [];
    await page.route('**/__mock_api__/**', async (route) => {
      const r = route.request();
      if (/\/Transaction\/Create/i.test(r.url()) && r.method() === 'POST') {
        posts.push(r.url());
        await new Promise((res) => setTimeout(res, 600));
        return route.fulfill({ status: 500, json: { isSuccess: false, message: 'Server error' } });
      }
      // The shared mock answers /Wallet with an object; the page reads an array (same on baseline).
      if (/\/Wallet\/GetWalletByEvent\//i.test(r.url()) && r.method() === 'GET') {
        return route.fulfill({ status: 200, json: { isSuccess: true, data: [MOCK_BUDGET] } });
      }
      return route.fallback();
    });
    await page.reload();
    await page.waitForLoadState('networkidle');
    await page.click('button:has-text("Add Transaction")');
    await page.fill('input[placeholder="e.g. Venue Deposit Payment"]', 'Venue Deposit');
    await page.fill('input[placeholder="0.00"]', '5000');
    await page.fill('input[type="date"]', '2026-06-01');
    await page.locator('select').first().selectOption({ index: 1 });
    // While loading the label is replaced by a spinner, so find the button by type.
    const save = page.locator('form button[type="submit"]');
    await save.click();
    // In flight: the button is disabled/loading, and Enter in a field must not re-submit.
    await expect(save).toBeDisabled();
    const name = page.locator('input[placeholder="e.g. Venue Deposit Payment"]');
    await name.press('Enter');
    await name.press('Enter');
    await expect.poll(() => posts.length).toBeGreaterThanOrEqual(1);
    await page.waitForTimeout(1200); // past the 600ms failure
    expect(posts).toHaveLength(1);
    // The modal stays open so nothing the couple typed is lost.
    await expect(save).toBeVisible();
  });

  test('a failing checklist task is POSTed once even when Add is hit twice quickly', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('mbd_help_bubble_hint_seen', '1'));
    await gotoAuthenticated(page, '/app/checklist');
    const posts: string[] = [];
    await page.route('**/__mock_api__/**', async (route) => {
      const r = route.request();
      if (/\/Checklist\/Create/i.test(r.url()) && r.method() === 'POST') {
        posts.push(r.url());
        await new Promise((res) => setTimeout(res, 600));
        return route.fulfill({ status: 500, json: { isSuccess: false, message: 'Server error' } });
      }
      if (/\/Checklist\/ByEvent\//i.test(r.url())) {
        return route.fulfill({ status: 200, json: { isSuccess: true, data: [] } });
      }
      return route.fallback();
    });
    await page.reload();
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: /\+ Add Item/ }).first().click();
    await page.getByPlaceholder('e.g. Book the venue').fill('Book the florist');
    const title = page.getByPlaceholder('e.g. Book the venue');
    await page.getByRole('button', { name: 'Add Item', exact: true }).click();
    // While the request is in flight the submit button is disabled ("Adding…"); Enter must not re-submit.
    await expect(page.getByRole('button', { name: /Adding/ })).toBeDisabled();
    await title.press('Enter');
    await title.press('Enter');
    await expect.poll(() => posts.length).toBeGreaterThanOrEqual(1);
    await page.waitForTimeout(1200); // past the 600ms failure
    expect(posts).toHaveLength(1);
    await expect(page.getByText('Something went wrong. Please try again.')).toBeVisible();
  });
});
