/**
 * RSVPs page tests covering Figures, List view, Grid view, Filters, Search, Empty states,
 * CRUD modals, and API response value verification.
 */
import { test, expect, type Page } from '@playwright/test';
import {
  gotoAuthenticated,
  mockApi,
  setMockAuth,
  MOCK_RSVP,
} from './helpers';

// ── Read (list) ────────────────────────────────────────────────────────────────

test.describe('RSVPs: Read (list)', () => {
  test.beforeEach(async ({ page }) => {
    await gotoAuthenticated(page, '/app/rsvps');
  });

  test('shows "RSVPs" page heading', async ({ page }) => {
    await expect(page.getByRole('heading', { level: 1, name: 'RSVPs' })).toBeVisible();
  });

  test('figures: replies is a row count, people coming a pax sum (noOfPax=3)', async ({ page }) => {
    await expect(page.locator('[data-tour="rsvps-stats"] .st-metrics > div')).toContainText([
      '1Replies', `${MOCK_RSVP.noOfPax}People coming`, '0Declined',
    ]);
  });

  test('guest name from API appears in list', async ({ page }) => {
    await expect(page.locator(`text=${MOCK_RSVP.guestName}`).first()).toBeVisible();
  });

  test('phone number from API appears in list', async ({ page }) => {
    await expect(page.locator(`text=${MOCK_RSVP.phoneNo}`).first()).toBeVisible();
  });

  test('pax count from API appears in list', async ({ page }) => {
    await expect(page.locator(`text=${MOCK_RSVP.noOfPax}`).first()).toBeVisible();
  });

  test('remarks from API appear when the row is opened', async ({ page }) => {
    await page.getByRole('button', { name: new RegExp(MOCK_RSVP.guestName) }).click();
    await expect(page.getByText(MOCK_RSVP.remarks)).toBeVisible();
  });

  test('"+ New RSVP" button is visible', async ({ page }) => {
    await expect(page.locator('button:has-text("New RSVP")')).toBeVisible();
  });

  test('"Import" button is visible and enabled', async ({ page }) => {
    const importBtn = page.locator('button:has-text("Import")');
    await expect(importBtn).toBeVisible();
    await expect(importBtn).toBeEnabled();
  });

  test('"Export" offers XLSX and CSV', async ({ page }) => {
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    await expect(page.getByText('Export as XLSX')).toBeVisible();
    await expect(page.getByText('Export as CSV')).toBeVisible();
  });

  test('List is the default view', async ({ page }) => {
    await expect(page.getByRole('button', { name: 'List' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Grid' })).toHaveAttribute('aria-pressed', 'false');
  });
});

// ── Grid view ──────────────────────────────────────────────────────────────────

test.describe('RSVPs: Grid view', () => {
  test('switching to grid view keeps the guest, the pax and the detail', async ({ page }) => {
    await gotoAuthenticated(page, '/app/rsvps');
    await page.getByRole('button', { name: 'Grid' }).click();
    const row = page.getByRole('button', { name: new RegExp(MOCK_RSVP.guestName) });
    await expect(row).toContainText(`${MOCK_RSVP.noOfPax} pax`);
    await row.click();
    await expect(page.getByText(MOCK_RSVP.remarks)).toBeVisible();
  });
});

// ── Filters and search ─────────────────────────────────────────────────────────

test.describe('RSVPs: Search and attendance filters', () => {
  const reply = (id: string, name: string, pax: number) => ({ ...MOCK_RSVP, id, rsvpId: id, rsvpGuid: id, guestName: name, noOfPax: pax });

  test.beforeEach(async ({ page }) => {
    await gotoAuthenticated(page, '/app/rsvps');
    await page.route('**/__mock_api__/**', (route) =>
      /\/rsvp\/GetRsvp\/List\//i.test(route.request().url())
        ? route.fulfill({ status: 200, json: { isSuccess: true, data: [reply('a', 'Tan Coming', 2), reply('b', 'Tan Away', 0), reply('c', 'Lee Coming', 3)] } })
        : route.fallback());
    await page.reload();
    await page.waitForLoadState('networkidle');
  });

  const rows = (page: Page) => page.locator('li button[aria-expanded]');

  test('a decline reads "Declined", never "0 pax", and adds no people', async ({ page }) => {
    await expect(page.getByRole('button', { name: /Tan Away/ })).toContainText('Declined');
    await expect(page.locator('body')).not.toContainText(/\b0 pax/);
    await expect(page.locator('[data-tour="rsvps-stats"] .st-metrics > div')).toContainText(['3Replies', '5People coming', '1Declined']);
  });

  test('Coming and Declined work together with search', async ({ page }) => {
    const filters = page.getByRole('group', { name: 'Attendance' });
    await page.getByPlaceholder('Search by name').fill('tan');
    await expect(rows(page)).toHaveCount(2);
    await filters.getByRole('button', { name: 'Coming' }).click();
    await expect(rows(page)).toContainText(['Tan Coming']);
    await expect(rows(page)).toHaveCount(1);
    await filters.getByRole('button', { name: 'Declined' }).click();
    await expect(rows(page)).toContainText(['Tan Away']);
    await filters.getByRole('button', { name: 'All' }).click();
    await expect(rows(page)).toHaveCount(2);
  });

  test('no match offers to clear the filters', async ({ page }) => {
    await page.getByPlaceholder('Search by name').fill('zzz_no_match_999');
    await expect(page.getByRole('heading', { name: 'No matches' })).toBeVisible();
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(rows(page)).toHaveCount(3);
  });
});

// ── CRUD modals ────────────────────────────────────────────────────────────────

test.describe('RSVPs: New RSVP modal', () => {
  test.beforeEach(async ({ page }) => {
    await gotoAuthenticated(page, '/app/rsvps');
    await page.click('button:has-text("New RSVP")');
  });

  test('modal opens on "+ New RSVP" click', async ({ page }) => {
    await expect(page.locator('button:has-text("Cancel")')).toBeVisible({ timeout: 3000 });
  });

  test('"Cancel" button closes the modal', async ({ page }) => {
    await expect(page.locator('button:has-text("Cancel")')).toBeVisible({ timeout: 3000 });
    await page.click('button:has-text("Cancel")');
    await expect(page.locator('button:has-text("Cancel")')).not.toBeVisible({ timeout: 3000 });
  });
});

test.describe('RSVPs: Edit modal', () => {
  test.beforeEach(async ({ page }) => {
    await gotoAuthenticated(page, '/app/rsvps');
    await page.getByRole('button', { name: new RegExp(MOCK_RSVP.guestName) }).click();
  });

  test('"Edit RSVP" is inside an opened row', async ({ page }) => {
    await expect(page.locator('button:has-text("Edit")').first()).toBeVisible();
  });

  test('clicking "Edit" opens the RSVP form modal', async ({ page }) => {
    await page.locator('button:has-text("Edit")').first().click();
    await expect(page.locator('button:has-text("Cancel")')).toBeVisible({ timeout: 3000 });
  });
});

test.describe('RSVPs: Delete modal', () => {
  test.beforeEach(async ({ page }) => {
    await gotoAuthenticated(page, '/app/rsvps');
    await page.getByRole('button', { name: new RegExp(MOCK_RSVP.guestName) }).click();
  });

  test('"Delete RSVP" is inside an opened row', async ({ page }) => {
    await expect(page.getByRole('button', { name: 'Delete RSVP' }).first()).toBeVisible();
  });

  test('clicking "Delete" opens confirmation modal', async ({ page }) => {
    await page.getByRole('button', { name: 'Delete RSVP' }).first().click();
    await expect(page.getByRole('heading', { name: 'Delete RSVP?' })).toBeVisible({ timeout: 3000 });
  });

  test('confirmation modal shows guest name', async ({ page }) => {
    await page.getByRole('button', { name: 'Delete RSVP' }).first().click();
    await expect(page.getByRole('heading', { name: 'Delete RSVP?' })).toBeVisible({ timeout: 3000 });
    await expect(page.locator(`text=${MOCK_RSVP.guestName}`).first()).toBeVisible();
  });

  test('"Cancel" closes the delete confirmation modal', async ({ page }) => {
    await page.getByRole('button', { name: 'Delete RSVP' }).first().click();
    await expect(page.getByRole('heading', { name: 'Delete RSVP?' })).toBeVisible({ timeout: 3000 });
    await page.locator('button:has-text("Cancel")').click();
    await expect(page.getByRole('heading', { name: 'Delete RSVP?' })).not.toBeVisible({ timeout: 3000 });
  });
});

// ── Empty state ────────────────────────────────────────────────────────────────

test.describe('RSVPs: Empty state (no RSVPs)', () => {
  test.beforeEach(async ({ page }) => {
    await mockApi(page);
    // Override RSVPs GET to return empty list
    await page.route('**/__mock_api__/**', async route => {
      if (/\/rsvp\/GetRsvp\/List\//i.test(route.request().url()) && route.request().method() === 'GET') {
        return route.fulfill({ status: 200, json: { isSuccess: true, data: [] } });
      }
      return route.fallback();
    });
    await page.goto('/login');
    await setMockAuth(page);
    await page.goto('/app/events');
    await page.waitForLoadState('load');
    await page.goto('/app/rsvps');
    await page.waitForLoadState('load');
  });

  test('shows "No replies yet" with Import, and no zero figures', async ({ page }) => {
    await expect(page.getByRole('heading', { name: 'No replies yet' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Import' })).toBeVisible();
    await expect(page.getByRole('button', { name: '+ New RSVP' })).toBeVisible();
    await expect(page.locator('.st-metrics')).toHaveCount(0);
  });
});

// ── Error state ────────────────────────────────────────────────────────────────

test.describe('RSVPs: Error state', () => {
  test('shows error message when RSVPs API fails', async ({ page }) => {
    await mockApi(page);
    await page.route('**/__mock_api__/**', async route => {
      if (/\/rsvp\/GetRsvp\/List\//i.test(route.request().url()) && route.request().method() === 'GET') {
        return route.fulfill({ status: 500, json: { isSuccess: false, message: 'Server error' } });
      }
      return route.fallback();
    });
    await page.goto('/login');
    await setMockAuth(page);
    await page.goto('/app/events');
    await page.waitForLoadState('load');
    await page.goto('/app/rsvps');
    await page.waitForLoadState('load');
    await expect(page.locator('text=Failed to load RSVPs.')).toBeVisible({ timeout: 20000 });
  });
});

// ── No event state ─────────────────────────────────────────────────────────────

test.describe('RSVPs: No event state', () => {
  test('shows the no-events state when no event selected', async ({ page }) => {
    await mockApi(page);
    await page.route('**/__mock_api__/**', async route => {
      if (/\/event\//i.test(route.request().url()) && route.request().method() === 'GET') {
        return route.fulfill({ status: 200, json: { isSuccess: true, data: [] } });
      }
      return route.fallback();
    });
    await page.goto('/login');
    await page.evaluate(() => {
      localStorage.setItem('has_session', '1');
      localStorage.removeItem('eventId');
    });
    await page.goto('/app/rsvps');
    await page.waitForLoadState('load');
    await expect(page.getByRole('heading', { name: 'No Events Yet' })).toBeVisible({ timeout: 5000 });
  });
});

test('RSVPs: an open reply does not guess the seat when the guest list failed', async ({ page }) => {
  await gotoAuthenticated(page, '/app/dashboard');
  await page.route('**/Guest/ByEvent/**', (route) => route.fulfill({ status: 403, json: { isSuccess: false } }));
  await page.goto('/app/rsvps');
  await page.getByRole('button', { name: new RegExp(MOCK_RSVP.guestName) }).click();
  await expect(page.getByText(/^Coming · \d+ pax$/)).toBeVisible();
  await expect(page.getByText(/No table yet/)).toHaveCount(0);
});
