/**
 * Guests page (planner) tests: read, filter, actions menu, edit, assign/unassign, empty states.
 * Wide screens show a table, 1150px and under show rows that open in place.
 */
import { test, expect, type Page } from '@playwright/test';
import {
  gotoAuthenticated,
  mockApi,
  setMockAuth,
  MOCK_GUEST,
  MOCK_GUEST_ASSIGNED,
  gotoAuthenticatedAsStaff,
  MOCK_TABLE,
  MOCK_TABLE_GUID,
  MOCK_EVENT_GUID,
  MOCK_BUDGET,
} from './helpers';

const row = (page: Page, name: string) => page.getByTestId('guest-row').filter({ hasText: name });

/** Phone and tablet rows open in place; the table has everything on show already. */
async function openRow(page: Page, name: string) {
  await expect(row(page, name)).toBeVisible();
  const toggle = row(page, name).locator('button[aria-expanded]');
  if (await toggle.count()) await toggle.click();
}

const openMenu = async (page: Page, name: string) => {
  await openRow(page, name);
  await page.getByRole('button', { name: `Actions for ${name}` }).click();
};

const assignButton = (page: Page, name: string) => page.getByRole('button', { name: `assign table for ${name}` });

/** Overrides one mocked GET; registered after mockApi, so it wins. */
const mockGet = (page: Page, pattern: RegExp, json: unknown, status = 200) =>
  page.route('**/__mock_api__/**', async route => {
    if (pattern.test(route.request().url()) && route.request().method() === 'GET') {
      return route.fulfill({ status, json });
    }
    return route.fallback();
  });

test.describe('Guests: Read (list)', () => {
  test.beforeEach(async ({ page }) => {
    await gotoAuthenticated(page, '/app/guests');
  });

  test('shows the heading and where guests come from, with no add button', async ({ page }) => {
    await expect(page.getByRole('heading', { level: 1, name: 'Guests' })).toBeVisible();
    await expect(page.getByText('Guests appear here when an RSVP is coming. Missing someone?')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Add an RSVP' })).toHaveAttribute('href', '/app/rsvps');
    await expect(page.getByRole('button', { name: /add (guest|someone)/i })).toHaveCount(0);
  });

  test('metrics show parties and pax for total, assigned and unassigned', async ({ page }) => {
    // Alice (2 pax, no table) and Bob (1 pax, seated): 2 parties, 3 pax.
    const metrics = page.locator('[data-tour="guests-stats"] .st-metrics > div');
    await expect(metrics).toHaveText(['2Total parties3 pax', '1Assigned parties1 pax', '1Unassigned parties2 pax']);
  });

  test('a party shows its category, pax and table', async ({ page }) => {
    await expect(row(page, MOCK_GUEST.name)).toContainText('Family');
    await expect(row(page, MOCK_GUEST.name)).toContainText(String(MOCK_GUEST.pax));
    await expect(row(page, MOCK_GUEST.name)).toContainText('Assign table');
    await expect(row(page, MOCK_GUEST_ASSIGNED.name)).toContainText('VIP');
    await expect(row(page, MOCK_GUEST_ASSIGNED.name)).toContainText(MOCK_TABLE.tableName);
  });

  test('phone number and QR state are on the row', async ({ page }) => {
    await openRow(page, MOCK_GUEST.name);
    await expect(row(page, MOCK_GUEST.name)).toContainText(MOCK_GUEST.phoneNo);
    await expect(row(page, MOCK_GUEST.name)).toContainText('Not generated');
  });

  test('page does not scroll sideways', async ({ page }) => {
    await expect(row(page, MOCK_GUEST.name)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  });
});

test.describe('Guests: Error state', () => {
  test('shows error message when guests API fails', async ({ page }) => {
    await mockApi(page);
    await page.route('**/__mock_api__/**', async route => {
      if (/\/Guest\/ByEvent\//i.test(route.request().url()) && route.request().method() === 'GET') {
        return route.fulfill({ status: 500, json: { isSuccess: false, message: 'Server error' } });
      }
      return route.fallback();
    });
    await page.goto('/login');
    await setMockAuth(page);
    await page.goto('/app/events');
    await page.waitForLoadState('load');
    await page.goto('/app/guests');
    await page.waitForLoadState('load');
    await expect(page.locator('text=Failed to load guests.')).toBeVisible({ timeout: 20000 });
  });
});

test.describe('Guests: Filters', () => {
  test.beforeEach(async ({ page }) => {
    await gotoAuthenticated(page, '/app/guests');
  });

  test('category dropdown is visible and has expected options', async ({ page }) => {
    const select = page.getByLabel('Category');
    await expect(select).toBeVisible();
    for (const opt of ['All categories', 'Family', 'VIP', 'Friend', 'Other']) {
      await expect(select.locator(`option:has-text("${opt}")`)).toHaveCount(1);
    }
  });

  test('search input is visible and accepts input', async ({ page }) => {
    const search = page.locator('input[placeholder="Search by name"]');
    await expect(search).toBeVisible();
    await search.fill('Alice');
    await expect(search).toHaveValue('Alice');
  });

  test('filtering by VIP hides non-VIP guests', async ({ page }) => {
    await page.selectOption('select', 'VIP');
    // MOCK_GUEST_ASSIGNED has flag='VIP', MOCK_GUEST has flag='Family'
    await expect(page.locator(`text=${MOCK_GUEST_ASSIGNED.name}`).first()).toBeVisible();
    await expect(page.locator(`text=${MOCK_GUEST.name}`)).not.toBeVisible();
  });

  test('filtering by Family hides non-Family guests', async ({ page }) => {
    await page.selectOption('select', 'Family');
    await expect(page.locator(`text=${MOCK_GUEST.name}`).first()).toBeVisible();
    await expect(page.locator(`text=${MOCK_GUEST_ASSIGNED.name}`)).not.toBeVisible();
  });

  test('search filters guests by name', async ({ page }) => {
    await page.fill('input[placeholder="Search by name"]', MOCK_GUEST.name);
    await expect(page.locator(`text=${MOCK_GUEST.name}`).first()).toBeVisible();
    await expect(page.locator(`text=${MOCK_GUEST_ASSIGNED.name}`)).not.toBeVisible();
  });

  test('seating filter keeps only parties without a table', async ({ page }) => {
    await page.getByLabel('Seating').selectOption({ label: 'No table yet' });
    await expect(page.getByTestId('guest-row')).toHaveCount(1);
    await expect(row(page, MOCK_GUEST.name)).toBeVisible();
  });

  test('a filter with no match says so and can be cleared', async ({ page }) => {
    await page.fill('input[placeholder="Search by name"]', 'zzz_no_match_zzz');
    await expect(page.getByRole('heading', { name: 'No matches' })).toBeVisible();
    await expect(page.getByText('No guests yet')).toHaveCount(0);
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(page.getByTestId('guest-row')).toHaveCount(2);
  });
});

test.describe('Guests: Actions menu', () => {
  test.beforeEach(async ({ page }) => {
    await gotoAuthenticated(page, '/app/guests');
  });

  test('opens by keyboard, closes on Escape and gives focus back', async ({ page }) => {
    await openRow(page, MOCK_GUEST_ASSIGNED.name);
    const trigger = page.getByRole('button', { name: `Actions for ${MOCK_GUEST_ASSIGNED.name}` });
    await trigger.focus();
    await page.keyboard.press('Enter');
    const menu = page.getByRole('dialog', { name: MOCK_GUEST_ASSIGNED.name });
    await expect(menu.getByRole('button', { name: 'Edit guest' })).toBeVisible();
    await expect(menu.getByRole('button', { name: 'Remove from table' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });

  test('closes on a click outside', async ({ page }) => {
    await openMenu(page, MOCK_GUEST.name);
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('records a gift through the menu', async ({ page }) => {
    await mockGet(page, /\/Wallet\//i, { isSuccess: true, data: [MOCK_BUDGET] });
    await page.reload();
    await openMenu(page, MOCK_GUEST.name);
    await page.getByRole('button', { name: 'Record gift' }).click();
    await expect(page.getByRole('heading', { name: 'Record Gift' })).toBeVisible();
  });

  test('"Edit guest" opens the form and saving sends the change', async ({ page }) => {
    await openMenu(page, MOCK_GUEST.name);
    await page.getByRole('button', { name: 'Edit guest' }).click();
    await expect(page.getByRole('heading', { name: 'Edit Guest' })).toBeVisible();
    const saved = page.waitForRequest(r => /\/Guest\/Update/i.test(r.url()) && r.method() === 'PUT');
    await page.getByRole('button', { name: 'Save Changes' }).click();
    expect((await saved).postDataJSON()).toMatchObject({ guestId: MOCK_GUEST.guestId, name: MOCK_GUEST.name, pax: 2, flag: 'Family' });
  });

  test('QR codes can be viewed and revoked once generated', async ({ page }) => {
    await mockGet(page, /\/qr\/list\//i, { isSuccess: true, data: [{ guestId: MOCK_GUEST.guestId, token: 'tok-1', isRevoked: false }] });
    await page.reload();
    await openRow(page, MOCK_GUEST.name);
    await expect(row(page, MOCK_GUEST.name)).toContainText('Ready');
    await page.getByRole('button', { name: `Actions for ${MOCK_GUEST.name}` }).click();
    await page.getByRole('button', { name: 'Revoke QR' }).click();
    await expect(page.getByText('Revoke QR code for')).toBeVisible();
  });

  test('WhatsApp opens the invite text for that guest', async ({ page }) => {
    await openRow(page, MOCK_GUEST.name);
    await page.getByRole('button', { name: `WhatsApp ${MOCK_GUEST.name}` }).click();
    await expect(page.locator('textarea')).toHaveValue(new RegExp(`Hi ${MOCK_GUEST.name}`));
  });
});

test.describe('Guests: Assign table', () => {
  test.beforeEach(async ({ page }) => {
    await gotoAuthenticated(page, '/app/guests');
  });

  test('lists tables with free seats and assigns in one step', async ({ page }) => {
    await assignButton(page, MOCK_GUEST.name).click();
    const dialog = page.getByRole('dialog', { name: 'Assign table' });
    await expect(dialog).toContainText(`${MOCK_GUEST.name} \u00b7 2 pax`);
    const call = page.waitForRequest(r => r.url().includes(`/Guest/${MOCK_GUEST.guestId}/AssignTable/${MOCK_TABLE_GUID}`));
    await dialog.getByRole('button', { name: `${MOCK_TABLE.tableName} \u00b7 7 seats free` }).click();
    await call;
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText(`${MOCK_GUEST.name} assigned to table successfully`)).toBeVisible();
  });

  test('a table without room is still allowed, with a warning afterwards', async ({ page }) => {
    await mockGet(page, /\/TableArrangement\//i, { isSuccess: true, data: { tables: [{ ...MOCK_TABLE, maxSeats: 2 }] } });
    await page.reload();
    await assignButton(page, MOCK_GUEST.name).click();
    await page.getByRole('button', { name: `${MOCK_TABLE.tableName} \u00b7 1 seat free \u00b7 Not enough seats` }).click();
    await expect(page.getByText('is over capacity (3/2). Guest assigned anyway.')).toBeVisible();
  });

  test('marks the current table and asks before removing from it', async ({ page }) => {
    await assignButton(page, MOCK_GUEST_ASSIGNED.name).click();
    await expect(page.getByRole('button', { name: /Current/ })).toBeDisabled();
    await page.getByRole('button', { name: 'Remove from table' }).click();
    const confirm = page.getByRole('dialog', { name: 'Remove from table?' });
    await expect(confirm).toContainText(`Remove ${MOCK_GUEST_ASSIGNED.name} from ${MOCK_TABLE.tableName}?`);
    const call = page.waitForRequest(r => r.url().includes(`/Guest/${MOCK_GUEST_ASSIGNED.guestId}/UnassignTable`));
    await confirm.getByRole('button', { name: 'Remove from table' }).click();
    await call;
    await expect(confirm).toHaveCount(0);
  });

  test('a failed assign keeps the dialog open and says so', async ({ page }) => {
    await page.route('**/__mock_api__/**', async route => {
      if (/\/AssignTable\//i.test(route.request().url())) return route.fulfill({ status: 500, json: { isSuccess: false } });
      return route.fallback();
    });
    await assignButton(page, MOCK_GUEST.name).click();
    const dialog = page.getByRole('dialog', { name: 'Assign table' });
    await dialog.getByRole('button', { name: /seats free/ }).click();
    await expect(dialog.getByRole('alert')).toContainText('Failed to assign guest to table');
    await expect(row(page, MOCK_GUEST.name)).toContainText('Assign table');
  });
});

test.describe('Guests: Empty state (no guests)', () => {
  test('points to RSVPs, and offers no list tools', async ({ page }) => {
    await gotoAuthenticated(page, '/app/guests');
    await mockGet(page, /\/Guest\/ByEvent\//i, { isSuccess: true, data: [] });
    await page.reload();
    await expect(page.getByRole('heading', { name: 'No guests yet' })).toBeVisible();
    await expect(page.getByText('Everyone who is coming appears here once they reply.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'View RSVPs' })).toHaveAttribute('href', '/app/rsvps');
    await expect(page.locator('input[placeholder="Search by name"]')).toHaveCount(0);
  });
});

test.describe('Guests: read-only crew', () => {
  test('can read, export and reach check-in, but change nothing', async ({ page }) => {
    await gotoAuthenticatedAsStaff(page, '/app/guests');
    // Crew take their event from the sign-in, not from the events list.
    await page.evaluate(guid => sessionStorage.setItem('crew_event_guid', guid), MOCK_EVENT_GUID);
    await page.reload();
    await expect(row(page, MOCK_GUEST.name)).toBeVisible();
    await openRow(page, MOCK_GUEST.name);
    await expect(page.getByRole('button', { name: /assign table|Actions for|WhatsApp/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Generate QR' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Add an RSVP' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Export' })).toBeVisible();
    await expect(page.locator('.st-page').getByRole('link', { name: 'Check-in' })).toBeVisible();
  });
});

test.describe('Guests: No event selected', () => {
  test.beforeEach(async ({ page }) => {
    await mockApi(page);
    await page.route('**/__mock_api__/**', async route => {
      if (/\/event\//i.test(route.request().url()) && route.request().method() === 'GET') {
        return route.fulfill({ status: 200, json: { isSuccess: true, data: [] } });
      }
      return route.fallback();
    });
    await page.goto('/login');
    // Set session but NO eventId
    await page.evaluate(() => {
      localStorage.setItem('has_session', '1');
      localStorage.removeItem('eventId');
    });
    await page.goto('/app/guests');
    await page.waitForLoadState('load');
  });

  test('shows "No Events" state when no event is selected', async ({ page }) => {
    await expect(page.locator('text=No Events Yet')).toBeVisible({ timeout: 5000 });
  });
});
