/**
 * R6 / S01: REAL HTML5 drag and drop on the Floor Plan (Playwright dragTo, no
 * internal calls) of a 5-guest party onto a 4-seat table, then a 5-seat table,
 * then unassign. Also checks the seat count is counted once on each page that
 * shows it: Floor Plan, Couple seating page, Couple guests summary.
 * Runs in both palettes (Rose and Slate); screenshots go to the R6 evidence folder.
 */
import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { mockApi, setMockAuth, MOCK_EVENT_GUID } from './helpers';

const EVIDENCE = 'C:/Users/User/Desktop/MYBigDay RSVP Evidence/R6';
const T4 = 'table-guid-0004';
const T5 = 'table-guid-0005';
const GID = 'guest-guid-oc01';

type Calls = { assign: string[]; unassign: number };

async function seed(page: Page, palette: 'rose' | 'slate', mode: 'planner' | 'couple') {
  await mockApi(page);
  await page.addInitScript(
    ([p, m]) => {
      localStorage.setItem('palette', p);
      localStorage.setItem('uiMode', m);
      localStorage.setItem('mbd_help_bubble_hint_seen', '1');
    },
    [palette, mode],
  );
  let tableId: string | null = null;
  const calls: Calls = { assign: [], unassign: 0 };
  const guest = () => ({
    guestId: GID,
    name: 'Big Party',
    guestName: 'Big Party',
    phoneNo: '+1234567890',
    pax: 5,
    flag: 'Family',
    notes: '',
    tableId,
    eventGuid: MOCK_EVENT_GUID,
  });
  const tbl = (id: string, name: string, maxSeats: number) => ({
    tableId: id,
    tableName: name,
    maxSeats,
    guests: [],
    assignedCount: 0,
  });
  await page.route('**/__mock_api__/**', async (route) => {
    const url = route.request().url();
    const method = route.request().method();
    if (/tablearrangement\/summary/i.test(url) && method === 'GET') {
      return route.fulfill({
        status: 200,
        json: { isSuccess: true, data: [tbl(T4, 'Table 3', 4), tbl(T5, 'Table 5', 5)] },
      });
    }
    const assign = url.match(/\/Guest\/.*\/AssignTable\/([^/?]+)/i);
    if (assign && method === 'POST') {
      tableId = assign[1];
      calls.assign.push(assign[1]);
      return route.fulfill({ status: 200, json: { isSuccess: true, data: guest() } });
    }
    if (/\/Guest\/.*\/UnassignTable/i.test(url) && method === 'POST') {
      tableId = null;
      calls.unassign++;
      return route.fulfill({ status: 200, json: { isSuccess: true, data: guest() } });
    }
    if (/\/rsvp\/GetRsvp\/List\//i.test(url)) {
      return route.fulfill({ status: 200, json: { isSuccess: true, data: [] } });
    }
    if (/\/Guest\//i.test(url) && method === 'GET') {
      return route.fulfill({ status: 200, json: { isSuccess: true, data: [guest()] } });
    }
    return route.fallback();
  });
  await page.goto('/login');
  await setMockAuth(page);
  return calls;
}


/**
 * Move the party to a table the way the viewport allows. At lg+ (>=1024px) the
 * guest panel is on screen and this is a REAL HTML5 drag (dragTo). Below lg the
 * panel is a drawer and a touch device has no HTML5 drag, so the page offers
 * tap-the-party then pick-a-table; that is the flow used there.
 */
async function moveParty(page: Page, tableName: string) {
  const width = page.viewportSize()?.width ?? 1280;
  if (width >= 1024) {
    await page.locator(`[data-id="${GID}"]`).dragTo(page.locator(`[data-table="${tableName}"]`));
    return 'drag';
  }
  await page.getByRole('button', { name: /^Guests/ }).click();
  await page.locator(`[data-id="${GID}"]:visible`).click();
  await page
    .getByRole('dialog', { name: 'Choose a table' })
    .getByRole('button', { name: new RegExp(tableName) })
    .click();
  return 'tap';
}

async function open(page: Page, url: string) {
  await page.goto(url);
  await page.waitForLoadState('networkidle');
}

for (const palette of ['rose', 'slate'] as const) {
  test.describe(`S01 drag and drop over-capacity (${palette})`, () => {
    test(`real drag: 5 pax onto 4 seats shows 5/4 + warning + toast, then 5 seats is Full, then unassign (${palette})`, async ({ page }, info) => {
      const calls = await seed(page, palette, 'planner');
      await open(page, '/app/tables/floorplan');
      await expect(page.locator('html')).toHaveClass(palette === 'slate' ? /slate/ : /^(?!.*slate).*$/);

      const t3 = page.locator('[data-table="Table 3"]');
      const t5 = page.locator('[data-table="Table 5"]');
      await expect(t3).toContainText('0/4');

      // 1. Real drag onto the 4-seat table.
      await moveParty(page, 'Table 3');
      await expect(t3).toContainText('5/4');
      await expect(t3).toContainText('Over by 1');
      await expect(page.getByText('Table 3 is over capacity (5/4)')).toBeVisible();
      expect(calls.assign).toEqual([T4]);
      // Red warning state: the linen carries the crowded class and a red background.
      const linen = t3.locator('.linen');
      await expect(linen).toHaveClass(/crowded/);
      const bg = await linen.evaluate((el) => getComputedStyle(el).backgroundColor);
      const [r, g, b] = bg.match(/\d+/g)!.map(Number);
      expect(r).toBeGreaterThan(150);
      expect(g).toBeLessThan(80);
      expect(b).toBeLessThan(80);
      await expect(page.locator('.numbers')).toContainText('5/9');
      await page.screenshot({
        path: path.join(EVIDENCE, `S01-floorplan-5of4-over-${palette}-${info.project.name}.png`),
      });

      // 2. Real drag from the assigned list to the 5-seat table.
      await moveParty(page, 'Table 5');
      await expect(t5).toContainText('5/5');
      await expect(t5).toContainText('Full');
      await expect(t5).not.toContainText('Over');
      await expect(t3).toContainText('0/4');
      await expect(t3).not.toContainText('Over');
      await expect(page.getByText('Table 5 is over capacity')).toHaveCount(0);
      expect(calls.assign).toEqual([T4, T5]);
      await page.screenshot({
        path: path.join(EVIDENCE, `S01-floorplan-5of5-full-${palette}-${info.project.name}.png`),
      });

      // 3. Unassign through the UI (click a seat of the seated party, Unassign).
      await t5.locator('.place[data-party]').first().click();
      await page.getByRole('button', { name: /Unassign from table/ }).click();
      await expect(t5).toContainText('0/5');
      expect(calls.unassign).toBe(1);
      await expect(page.locator('.numbers')).toContainText('0/9');
    });

    test(`seat count is counted once on Floor Plan, Couple seating and Couple guests (${palette})`, async ({ page }, info) => {
      const calls = await seed(page, palette, 'couple');

      // Seat the party at the 4-seat table via the Floor Plan (real drag).
      await open(page, '/app/tables/floorplan');
      await moveParty(page, 'Table 3');
      await expect(page.locator('[data-table="Table 3"]')).toContainText('5/4');
      expect(calls.assign).toEqual([T4]);

      // Couple seating: client-side navigation keeps the mocked server state.
      await open(page, '/app/tables/v3');
      await expect(page.getByText(/Over capacity \(5\/4\)/)).toHaveCount(1);
      await expect(page.getByText('Table 3: 5 of 4 seats filled')).toHaveCount(1);
      await expect(page.getByText('Table 5: 0 of 5 seats filled')).toHaveCount(1);
      // 5 seated of 9 seats, counted once (not 10, not 5 twice).
      await expect(page.getByText('5 of 9 seats taken.')).toBeVisible();
      await page.screenshot({
        path: path.join(EVIDENCE, `S01-couple-seating-5of4-over-${palette}-${info.project.name}.png`),
        fullPage: true,
      });

      // Couple guests summary: seated party is no longer "no table yet".
      await open(page, '/app/guests');
      const stats = page.getByTestId('guest-stats');
      await expect(stats).toContainText('Seats needed (people)');
      await expect(stats.locator('xpath=.//*[contains(text(),"Seats needed")]/ancestor::*[self::div][2]')).toContainText('5');
      await expect(stats.locator('xpath=.//*[contains(text(),"No table yet")]/ancestor::*[self::div][2]')).toContainText('0');
      await expect(page.getByText('Table 3').first()).toBeVisible();
      await page.screenshot({
        path: path.join(EVIDENCE, `S01-couple-guests-seated-${palette}-${info.project.name}.png`),
        fullPage: true,
      });
    });
  });
}

test('reassigning a party dismisses its stale Unassign undo', async ({ page }) => {
  const calls = await seed(page, 'rose', 'planner');
  await open(page, '/app/tables/floorplan');
  await moveParty(page, 'Table 5');
  const table = page.locator('[data-table="Table 5"]');
  await expect(table).toContainText('5/5');
  await table.locator('.place[data-party]').first().click();
  await page.getByRole('button', { name: /Unassign from table/ }).click();
  await expect(table).toContainText('0/5');
  await expect(page.getByText('Unassigned Big Party')).toBeVisible();

  await moveParty(page, 'Table 3');
  await expect(page.locator('[data-table="Table 3"]')).toContainText('5/4');
  await expect(page.getByText('Unassigned Big Party')).toHaveCount(0);
  expect(calls.assign).toEqual([T5, T4]);
});
