/**
 * Floor Plan over-capacity seating: /app/tables/floorplan
 * Over-capacity is ALLOWED (a party is never split). It is warned, not blocked.
 */
import { test, expect } from '@playwright/test';
import { mockApi, setMockAuth, MOCK_EVENT_GUID } from './helpers';

const T4 = 'table-guid-0004';
const T5 = 'table-guid-0005';

function mkTable(id: string, name: string, maxSeats: number) {
  return { tableId: id, tableName: name, maxSeats, guests: [], assignedCount: 0 };
}

/** Seed Table 3 (4 seats) + Table 5 (5 seats) and one unassigned party; AssignTable is stateful. */
async function gotoSeeded(page: Parameters<typeof mockApi>[0], pax: number) {
  await mockApi(page);
  await page.addInitScript(() => localStorage.setItem('mbd_help_bubble_hint_seen', '1'));
  let tableId: string | null = null;
  const guest = () => ({
    guestId: 'guest-guid-oc01',
    name: 'Big Party',
    phoneNo: '+1234567890',
    pax,
    flag: 'Family',
    notes: '',
    tableId,
    eventGuid: MOCK_EVENT_GUID,
  });
  await page.route('**/__mock_api__/**', async (route) => {
    const url = route.request().url();
    const method = route.request().method();
    if (/tablearrangement\/summary/i.test(url) && method === 'GET') {
      return route.fulfill({
        status: 200,
        json: { isSuccess: true, data: [mkTable(T4, 'Table 3', 4), mkTable(T5, 'Table 5', 5)] },
      });
    }
    const assign = url.match(/\/Guest\/.*\/AssignTable\/([^/?]+)/i);
    if (assign && method === 'POST') {
      tableId = assign[1];
      return route.fulfill({ status: 200, json: { isSuccess: true, data: guest() } });
    }
    if (/\/Guest\//i.test(url) && method === 'GET') {
      return route.fulfill({ status: 200, json: { isSuccess: true, data: [guest()] } });
    }
    return route.fallback();
  });
  await page.goto('/login');
  await setMockAuth(page);
  await page.goto('/app/events');
  await page.waitForLoadState('networkidle');
  await page.goto('/app/tables/floorplan');
  await page.waitForLoadState('networkidle');
}

/** Below lg the guest panel is a drawer behind a "Guests" button; open it, then click the visible party. */
async function pickParty(page: Parameters<typeof mockApi>[0]) {
  if ((page.viewportSize()?.width ?? 1280) < 1024) {
    await page.getByRole('button', { name: /^Guests/ }).click();
  }
  await page.locator('[data-id="guest-guid-oc01"]:visible').click();
}

async function seatAt(page: Parameters<typeof mockApi>[0], tableName: string) {
  await pickParty(page);
  await page.getByRole('dialog', { name: 'Choose a table' }).getByRole('button', { name: new RegExp(tableName) }).click();
}

test.describe('Floor Plan: over-capacity seating', () => {
  test('5-pax party onto a 4-seat table is accepted with a 5/4 warning', async ({ page }) => {
    await gotoSeeded(page, 5);
    await pickParty(page);
    const chooser = page.getByRole('dialog', { name: 'Choose a table' });
    const option = chooser.getByRole('button', { name: /Table 3/ });
    await expect(option).toBeEnabled();
    await expect(option).toContainText('Over capacity (5/4)');
    await option.click();

    await expect(page.getByText('Table 3 is over capacity (5/4)')).toBeVisible();
    await expect(page.getByText('Not enough seats')).toHaveCount(0);
    const table = page.locator('[data-table="Table 3"]');
    await expect(table).toContainText('5/4');
    await expect(table).toContainText('Over by 1');
    await expect(table).not.toContainText('-1');
  });

  test('4-pax party onto a 4-seat table shows Full and no over warning', async ({ page }) => {
    await gotoSeeded(page, 4);
    await seatAt(page, 'Table 3');
    const table = page.locator('[data-table="Table 3"]');
    await expect(table).toContainText('4/4');
    await expect(table).toContainText('Full');
    await expect(table).not.toContainText('Over');
    await expect(page.getByText(/over capacity/i)).toHaveCount(0);
  });

  test('moving the party to a 5-seat table clears the warning and the count moves once', async ({ page }) => {
    await gotoSeeded(page, 5);
    await seatAt(page, 'Table 3');
    await expect(page.locator('[data-table="Table 3"]')).toContainText('Over by 1');

    await seatAt(page, 'Table 5');
    const t3 = page.locator('[data-table="Table 3"]');
    const t5 = page.locator('[data-table="Table 5"]');
    await expect(t5).toContainText('5/5');
    await expect(t5).toContainText('Full');
    await expect(t5).not.toContainText('Over');
    await expect(t3).toContainText('0/4');
    await expect(t3).not.toContainText('Over');
    await expect(page.getByText('Table 5 is over capacity')).toHaveCount(0);
  });
});
