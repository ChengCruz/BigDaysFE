/**
 * Dual workspace: Couple and Planner are two views of ONE event.
 *
 * What this file protects:
 *   - the switch changes the view only: route, active event and palette stay put
 *   - both homes show the same figure for the same thing (CLAUDE.md, "Planner
 *     and couple mode must agree")
 *   - seat figures are pax sums, party figures are row counts
 *   - Home and overview actions write through the real endpoints
 */
import { test, expect, type Page } from '@playwright/test';
import {
  gotoAuthenticated,
  gotoAuthenticatedAsStaff,
  mockApiMultipleEvents,
  MOCK_DASHBOARD,
  MOCK_EVENT,
  MOCK_EVENT_2,
  MOCK_EVENT_2_GUID,
  MOCK_EVENT_GUID,
} from './helpers';

const T1 = 'table-1';
const T2 = 'table-2';
const task = (id: string, title: string, isCompleted: boolean) => ({
  id, title, isCompleted, eventId: 1, eventGuid: MOCK_EVENT_GUID, category: null, dueDate: null,
  notes: null, sortOrder: 0, createdDate: '2026-01-01', lastUpdated: '2026-01-01',
});

/** Table 1 holds 5 pax on 4 seats; one party of 3 has no table. 9 seats in all. */
async function seed(page: Page, mode: 'couple' | 'planner', path = '/app/dashboard') {
  const state = {
    guests: [
      { guestId: 'g1', name: 'The Wongs', pax: 5, tableId: T1 as string | null, eventGuid: MOCK_EVENT_GUID },
      { guestId: 'g2', name: 'Priya', pax: 1, tableId: T2 as string | null, eventGuid: MOCK_EVENT_GUID },
      { guestId: 'g3', name: 'Kavitha', pax: 3, tableId: null as string | null, eventGuid: MOCK_EVENT_GUID },
    ],
    tasks: [task('t1', 'Book the band', false), task('t2', 'Venue deposit', true), task('t3', 'Order cake', false)],
    writes: [] as string[],
  };
  await gotoAuthenticated(page, '/app/events');
  await mockApiMultipleEvents(page);
  await page.route('**/__mock_api__/**', async (route) => {
    const req = route.request();
    const url = req.url();
    const ok = (data: unknown) => route.fulfill({ status: 200, json: { isSuccess: true, data } });
    if (req.method() !== 'GET' && !/\/User\//i.test(url)) state.writes.push(`${req.method()} ${url.replace(/^.*__mock_api__/, '')}`);
    if (/\/Guest\/ByEvent\//i.test(url)) return ok(state.guests);
    if (/\/TableArrangement\/Summary/i.test(url))
      return ok([
        { tableId: T1, tableName: 'Wong Family', maxSeats: 4 },
        { tableId: T2, tableName: 'Friends', maxSeats: 5 },
      ]);
    const assign = /\/Guest\/([^/]+)\/AssignTable\/([^/?]+)/i.exec(url);
    if (assign) {
      state.guests.find((g) => g.guestId === assign[1])!.tableId = assign[2];
      return ok(true);
    }
    if (/\/Checklist\/ByEvent\//i.test(url)) return ok(state.tasks);
    if (/\/Checklist\/Update/i.test(url)) {
      const body = req.postDataJSON() as { id: string; isCompleted: boolean };
      state.tasks = state.tasks.map((t) => (t.id === body.id ? { ...t, isCompleted: body.isCompleted } : t));
      return ok(true);
    }
    if (/\/qr\/list\//i.test(url))
      return ok([{ guestId: 'g2', eventId: MOCK_EVENT_GUID, token: 'x', generatedAt: '', isRevoked: false, checkedInAt: '2026-12-01T10:00:00' }]);
    if (new RegExp(`/Dashboard/Summary/${MOCK_EVENT_2_GUID}`, 'i').test(url))
      return ok({ ...MOCK_DASHBOARD, eventStats: { ...MOCK_DASHBOARD.eventStats, eventName: MOCK_EVENT_2.eventName } });
    return route.fallback();
  });
  await page.evaluate((m) => {
    localStorage.setItem('uiMode', m);
    localStorage.setItem('mbd_help_bubble_hint_seen', '1');
  }, mode);
  await page.goto(path);
  await expect(page.locator('main')).toBeVisible();
  return state;
}

const view = (page: Page, name: 'Couple' | 'Planner') =>
  page.getByRole('group', { name: 'Workspace view' }).getByRole('button', { name, exact: true });
const kpi = (page: Page, label: string) => page.locator('main a').filter({ hasText: label }).first();

test.describe('View switch', () => {
  test('keeps the route, the active event and the palette', async ({ page }) => {
    await seed(page, 'couple');
    await page.evaluate(() => localStorage.setItem('palette', 'slate'));
    await page.reload();
    await page.locator('button[aria-haspopup="listbox"]').click();
    await page.getByRole('option', { name: new RegExp(MOCK_EVENT_2.eventName) }).getByRole('button').click();
    await expect(page.getByRole('heading', { level: 1, name: MOCK_EVENT_2.eventName })).toBeVisible();

    await view(page, 'Planner').click();
    await expect(view(page, 'Planner')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('heading', { level: 1, name: MOCK_EVENT_2.eventName })).toBeVisible();
    await expect(page).toHaveURL(/\/app\/dashboard$/);
    expect(await page.evaluate(() => localStorage.getItem('eventId'))).toBe(MOCK_EVENT_2_GUID);
    await expect(page.locator('html')).toHaveClass(/slate/);

    await page.goto('/app/guests');
    await view(page, 'Couple').click();
    await expect(page).toHaveURL(/\/app\/guests$/);
    expect(await page.evaluate(() => localStorage.getItem('eventId'))).toBe(MOCK_EVENT_2_GUID);
  });

  test('Floor Plan opens with the rail collapsed in both views, and after switching', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === 'mobile', 'The rail is desktop only');
    const expand = page.getByRole('button', { name: 'Expand sidebar' });
    const collapse = page.getByRole('button', { name: 'Collapse sidebar' });
    const nav = page.locator('[data-tour="sidebar-nav"]');
    const heading = page.getByRole('heading', { name: 'Floor Plan', level: 1 });
    // The URL changes before the page does, so wait for the page itself.
    const goHome = async () => {
      await nav.locator('a[href="/app/dashboard"]').click();
      await expect(heading).toHaveCount(0);
    };
    // An in-app route change, so the shell keeps its state.
    const goFloorPlan = async () => {
      await page.goBack();
      await expect(heading).toBeVisible();
    };

    // Couple: collapsed on a direct load, and expandable for this visit.
    await seed(page, 'couple', '/app/tables/floorplan');
    await expect(expand).toBeVisible();
    await expand.click();
    await expect(collapse).toBeVisible();

    // The rail is expanded elsewhere, and collapsed again on the way back.
    await goHome();
    await expect(collapse).toBeVisible();
    await goFloorPlan();
    await expect(expand).toBeVisible();

    // Switching view on Floor Plan keeps the route and starts collapsed, both ways.
    await expand.click();
    await view(page, 'Planner').click();
    await expect(page).toHaveURL(/floorplan/);
    await expect(expand).toBeVisible();
    await expand.click();
    await view(page, 'Couple').click();
    await expect(expand).toBeVisible();

    // A collapsed preference elsewhere survives expanding on Floor Plan.
    await goHome();
    await collapse.click();
    await goFloorPlan();
    await expand.click();
    await goHome();
    await expect(expand).toBeVisible();
  });

  test('crew get neither the switch nor couple tabs, even with couple saved', async ({ page }) => {
    await page.addInitScript((guid) => {
      localStorage.setItem('uiMode', 'couple');
      sessionStorage.setItem('crew_event_guid', guid);
    }, MOCK_EVENT_GUID);
    await gotoAuthenticatedAsStaff(page, '/app/checkin');
    await expect(page.getByRole('button', { name: 'Start live check-in' })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Workspace view' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Money' })).toHaveCount(0);
  });
});

test.describe('Both homes agree on the same event', () => {
  test('people, seats and over-capacity read the same in either view', async ({ page }) => {
    await seed(page, 'couple');
    // 5 + 1 pax seated of 4 + 5 seats: a pax sum, never the 2 seated parties.
    await expect(page.getByRole('link', { name: /Seating plan/ })).toContainText('6 of 9 seats taken');
    await expect(page.getByRole('link', { name: /Seating plan/ })).toContainText('1 table over capacity');
    await expect(kpi(page, 'People coming')).toContainText(String(MOCK_DASHBOARD.rsvpStats.totalGuestsConfirmed));
    const days = await page.getByText('Days', { exact: true }).locator('xpath=preceding-sibling::*[1]').innerText();

    await view(page, 'Planner').click();
    await expect(kpi(page, 'Seats assigned (pax)')).toContainText('6 / 9');
    await expect(kpi(page, 'Seats assigned (pax)')).toContainText('3 pax waiting');
    await expect(kpi(page, 'Attending (pax)')).toContainText(String(MOCK_DASHBOARD.rsvpStats.totalGuestsConfirmed));
    await expect(page.getByRole('link', { name: /1\s*Tables over capacity/ })).toBeVisible();
    // Parties are rows: one unseated party, though it is 3 people.
    await expect(page.getByRole('link', { name: /1\s*Unassigned parties/ })).toBeVisible();
    await expect(kpi(page, 'Checked in')).toContainText('1 / 3');
    await expect(page.getByText(`${days} days to go`, { exact: true })).toBeVisible();
  });
});

test.describe('Couple Home', () => {
  test('puts an overfull table first and links to seating', async ({ page }) => {
    await seed(page, 'couple');
    await expect(page.getByText('Wong Family is over capacity')).toBeVisible();
    await expect(page.getByText('Wong Family needs 5 seats and has 4.')).toBeVisible();
    await page.getByRole('button', { name: /Review seating/ }).click();
    await expect(page).toHaveURL(/\/app\/tables\/v3/);
  });

  test('ticking a task saves it and moves the journey', async ({ page }) => {
    const state = await seed(page, 'couple');
    await expect(page.getByText('1/3 tasks done')).toBeVisible();
    await page.getByRole('checkbox', { name: 'Book the band' }).click();
    await expect(page.getByText('2/3 tasks done')).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Book the band' })).toHaveCount(0);
    expect(state.writes.filter((w) => /Checklist\/Update/i.test(w))).toHaveLength(1);
  });

  test('the invitation opens the real designer in a new tab', async ({ page }) => {
    await seed(page, 'couple');
    const card = page.locator('main').getByRole('link', { name: /Wedding invite/ });
    await expect(card).toHaveAttribute('href', '/app/rsvps/designer');
    await expect(card).toHaveAttribute('target', '_blank');
    await expect(card).toContainText('Not started');
  });

  test('a failed checklist leaves the rest of Home working', async ({ page }) => {
    await seed(page, 'couple');
    let fail = true;
    await page.route('**/__mock_api__/**', (route) =>
      fail && /\/Checklist\/ByEvent\//i.test(route.request().url())
        ? route.fulfill({ status: 500, json: { isSuccess: false } })
        : route.fallback()
    );
    await page.reload();
    await expect(page.getByRole('button', { name: 'Reload tasks' })).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('People coming')).toBeVisible();
    fail = false;
    await page.getByRole('button', { name: 'Reload tasks' }).click();
    await expect(page.getByRole('checkbox', { name: 'Book the band' })).toBeVisible();
  });
});

test.describe('Planner overview', () => {
  test('assigning a table writes once and updates seats and the to-do list', async ({ page }) => {
    const state = await seed(page, 'planner');
    await page.getByLabel('Table for Kavitha').selectOption(T2);
    await expect(kpi(page, 'Seats assigned (pax)')).toContainText('9 / 9');
    await expect(page.getByRole('link', { name: /Unassigned parties/ })).toHaveCount(0);
    expect(state.writes.filter((w) => /AssignTable/i.test(w))).toEqual([`POST /Guest/g3/AssignTable/${T2}`]);
  });

  test('a failed summary keeps the event name and the live panels', async ({ page }) => {
    await seed(page, 'planner');
    await page.route('**/__mock_api__/**', (route) =>
      /\/Dashboard\/Summary\//i.test(route.request().url())
        ? route.fulfill({ status: 500, json: { isSuccess: false } })
        : route.fallback()
    );
    await page.reload();
    await expect(page.getByRole('alert').getByRole('button', { name: 'Retry' })).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole('heading', { level: 1, name: MOCK_EVENT.eventName })).toBeVisible();
    await expect(kpi(page, 'Seats assigned (pax)')).toContainText('6 / 9');
  });

  // Everything that does load is clear, so a failure read as zero would show
  // the all-clear.
  for (const [what, pattern] of [
    ['seating', /\/TableArrangement\/Summary/i],
    ['payments', /\/Wallet\//i],
    ['invite replies', /\/Dashboard\/Summary\//i],
  ] as const) {
    test(`a failed ${what} request is never reported as nothing to do`, async ({ page }) => {
      const state = await seed(page, 'planner');
      state.guests = [{ guestId: 'g2', name: 'Priya', pax: 1, tableId: T2, eventGuid: MOCK_EVENT_GUID }];
      state.tasks = [task('t2', 'Venue deposit', true)];
      let fail = true;
      await page.route('**/__mock_api__/**', (route) => {
        const url = route.request().url();
        if (fail && pattern.test(url)) return route.fulfill({ status: 500, json: { isSuccess: false } });
        if (/\/Wallet\//i.test(url)) return route.fulfill({ status: 200, json: { isSuccess: true, data: [] } });
        if (/\/Dashboard\/Summary\//i.test(url))
          return route.fulfill({
            status: 200,
            json: { isSuccess: true, data: { ...MOCK_DASHBOARD, rsvpStats: { ...MOCK_DASHBOARD.rsvpStats, pendingCount: 0 } } },
          });
        return route.fallback();
      });
      await page.reload();
      const attention = page.getByRole('region', { name: 'Needs attention' });
      await expect(attention.getByText(`We couldn’t check: ${what}.`)).toBeVisible({ timeout: 20000 });
      await expect(attention.getByText('Nothing needs you right now.')).toHaveCount(0);
      fail = false;
      await attention.getByRole('button', { name: 'Check again' }).click();
      await expect(attention.getByText('Nothing needs you right now.')).toBeVisible();
    });
  }
});

test.describe('Big Day follows the calendar', () => {
  const withDate = async (page: Page, offset: number) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    const eventDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    await seed(page, 'couple', '/app/events');
    await page.route('**/__mock_api__/**', (route) =>
      /\/event\//i.test(route.request().url()) && route.request().method() === 'GET'
        ? route.fulfill({ status: 200, json: { isSuccess: true, data: [{ ...MOCK_EVENT, eventDate }] } })
        : route.fallback()
    );
    await page.goto('/app/checkin');
  };
  const scanner = (page: Page) => page.getByRole('group', { name: 'Scan or search' });

  test('before the day it opens on Get ready, with check-in one tap away', async ({ page }) => {
    await withDate(page, 30);
    // 29 once the event's start time has passed today: whole days, as on Home.
    await expect(page.getByText(/(29|30) days to go/)).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Order cake' })).toBeVisible();
    await expect(scanner(page)).toHaveCount(0);
    await expect(page.getByRole('link', { name: /Manage helpers/ })).toBeVisible();
    await page.getByRole('button', { name: 'Start live check-in' }).click();
    await expect(scanner(page)).toBeVisible();
    // The choice is in the URL, so a refresh at the door stays on the scanner.
    await page.reload();
    await expect(scanner(page)).toBeVisible();
  });

  test('on the day it opens on check-in', async ({ page }) => {
    await withDate(page, 0);
    await expect(scanner(page)).toBeVisible();
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await page.getByRole('button', { name: 'Get ready' }).click();
    await expect(page.getByRole('checkbox', { name: 'Order cake' })).toBeVisible();
  });
});

for (const mode of ['couple', 'planner'] as const) {
  test(`${mode} home does not scroll sideways at 320, 375, 768 or 1280`, async ({ page }) => {
    await seed(page, mode);
    for (const width of [320, 375, 768, 1280]) {
      await page.setViewportSize({ width, height: 812 });
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const { page: px, main } = await page.evaluate(() => {
        const m = document.querySelector('main')!;
        return {
          page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          main: m.scrollWidth - m.clientWidth,
        };
      });
      expect(px, `page overflow at ${width}`).toBeLessThanOrEqual(1);
      expect(main, `main overflow at ${width}`).toBeLessThanOrEqual(1);
      await expect(view(page, 'Couple')).toBeInViewport();
      await expect(view(page, 'Planner')).toBeInViewport();
    }
  });
}
