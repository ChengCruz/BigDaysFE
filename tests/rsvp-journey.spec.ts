/**
 * RSVP user flow, cross-journey (P2): H01 event creation and selection, and the
 * S01 over-capacity label check.
 *
 * The events API is stateful here so a create can be followed by the real
 * refetch, which is what the "select the returned GUID" rule depends on. The
 * real backend answers Create with ApiResponse<Guid>: `data` is the bare GUID
 * string, not an event object.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import {
  gotoAuthenticated,
  mockApi,
  mockApiEmptyEvents,
  setMockAuth,
  MOCK_DASHBOARD,
  MOCK_EVENT,
  MOCK_EVENT_GUID,
  MOCK_EVENT_2,
} from './helpers';

const NEW_GUID = '33333333-3333-3333-3333-333333333333';

interface ApiEventRow {
  eventGuid: string;
  [k: string]: unknown;
}

interface EventsState {
  events: ApiEventRow[];
  createBodies: Record<string, unknown>[];
  createStatus: number;
  createDelayMs: number;
  /** Dashboard requests seen, by event GUID, to prove which event Home loaded. */
  dashboardFor: string[];
}

/** Stateful events + dashboard routes. Registered last, so they win over mockApi. */
async function installEventsApi(page: Page, state: EventsState) {
  await page.route('**/__mock_api__/**', async (route: Route) => {
    const url = route.request().url();
    const method = route.request().method();

    if (/\/event\/GetEventsListByUser/i.test(url) && method === 'GET') {
      return route.fulfill({ status: 200, json: { isSuccess: true, data: state.events } });
    }
    if (/\/event\/Create/i.test(url) && method === 'POST') {
      const body = JSON.parse(route.request().postData() ?? '{}');
      state.createBodies.push(body);
      if (state.createDelayMs) await new Promise((r) => setTimeout(r, state.createDelayMs));
      if (state.createStatus !== 200) {
        return route.fulfill({
          status: state.createStatus,
          json: { isSuccess: false, statusCode: state.createStatus, message: 'Could not create the event.' },
        });
      }
      state.events.push({
        eventGuid: NEW_GUID,
        userGuid: MOCK_EVENT.userGuid,
        eventName: body.name,
        eventDate: `${body.date}T00:00:00`,
        eventTime: `${body.time}:00`,
        eventLocation: body.location,
        eventDescription: body.description,
        noOfTable: Number(body.noOfTable),
        slug: 'garden-wedding',
        isDeleted: false,
      });
      // Real contract: data is the new event's GUID.
      return route.fulfill({
        status: 200,
        json: { isSuccess: true, statusCode: 200, message: 'Event created successfully.', data: NEW_GUID },
      });
    }
    const dash = url.match(/\/Dashboard\/Summary\/([0-9a-f-]+)/i);
    if (dash && method === 'GET') {
      state.dashboardFor.push(dash[1]);
      const ev = state.events.find((e) => e.eventGuid === dash[1]);
      return route.fulfill({
        status: 200,
        json: {
          isSuccess: true,
          data: {
            ...MOCK_DASHBOARD,
            eventStats: {
              ...MOCK_DASHBOARD.eventStats,
              eventName: ev?.eventName ?? 'Unknown',
              eventDate: String(ev?.eventDate ?? MOCK_DASHBOARD.eventStats.eventDate).slice(0, 10),
            },
          },
        },
      });
    }
    return route.fallback();
  });
}

function newState(events: ApiEventRow[] = [MOCK_EVENT]): EventsState {
  return {
    events: events.map((e) => ({ ...e })),
    createBodies: [],
    createStatus: 200,
    createDelayMs: 0,
    dashboardFor: [],
  };
}

async function useCoupleMode(page: Page) {
  await page.addInitScript(() => localStorage.setItem('uiMode', 'couple'));
}

async function fillNewEvent(page: Page, over: { date?: string } = {}) {
  await page.locator('input[type="text"]').first().fill('Garden Wedding');
  await page.fill('input[type="date"]', over.date ?? '2027-03-14');
  await page.locator('form select').first().selectOption('11');
  await page.locator('form select').nth(1).selectOption('30');
  await page.fill('input[type="number"]', '12');
  await page.locator('input[type="text"]').nth(2).fill('The Glasshouse');
}

test.describe('H01: creating an event', () => {
  test('success selects the GUID the server returned and opens its Home', async ({ page }) => {
    const state = newState();
    await useCoupleMode(page);
    await gotoAuthenticated(page, '/app/events');
    await installEventsApi(page, state);
    await page.goto('/app/events/new');
    await expect(page.getByText('New Event', { exact: true })).toBeVisible();
    await fillNewEvent(page);
    await page.getByRole('button', { name: 'Create', exact: true }).click();

    await expect(page).toHaveURL(/\/app\/dashboard/);
    await expect(page.locator('h1:has-text("Garden Wedding")')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('eventId'))).toBe(NEW_GUID);
    // Home asked for the NEW event, and the previous event's name never leaks in.
    expect(state.dashboardFor).toContain(NEW_GUID);
    await expect(page.locator('h1:has-text("Test Wedding")')).toHaveCount(0);
  });

  test('a picked calendar date is sent and shown unchanged (no UTC off-by-one)', async ({ page }) => {
    const state = newState();
    await useCoupleMode(page);
    await gotoAuthenticated(page, '/app/events');
    await installEventsApi(page, state);
    await page.goto('/app/events/new');
    await fillNewEvent(page, { date: '2027-03-14' });
    await page.getByRole('button', { name: 'Create', exact: true }).click();

    await expect(page.locator('h1:has-text("Garden Wedding")')).toBeVisible();
    expect(state.createBodies).toHaveLength(1);
    expect(state.createBodies[0].date).toBe('2027-03-14');
    expect(state.createBodies[0].time).toBe('11:30');
    // The navbar date is `hidden lg:inline` on narrow screens (as on the base branch),
    // so check the rendered string rather than its visibility: the point is no UTC shift.
    await expect(page.getByText('14 Mar 2027').first()).toBeAttached();
    await expect(page.getByText('13 Mar 2027')).toHaveCount(0);
  });

  test('a double click creates exactly one event', async ({ page }) => {
    const state = newState();
    state.createDelayMs = 600;
    await gotoAuthenticated(page, '/app/events');
    await installEventsApi(page, state);
    await page.goto('/app/events/new');
    await fillNewEvent(page);
    await page.getByRole('button', { name: 'Create', exact: true }).dblclick();
    await expect(page).toHaveURL(/\/app\/dashboard/);
    expect(state.createBodies).toHaveLength(1);
  });

  test('a failed create keeps the form, shows the error and creates nothing', async ({ page }) => {
    const state = newState();
    state.createStatus = 500;
    await gotoAuthenticated(page, '/app/events');
    await installEventsApi(page, state);
    await page.goto('/app/events/new');
    await fillNewEvent(page);
    await page.getByRole('button', { name: 'Create', exact: true }).click();

    const alert = page.getByRole('alert');
    await expect(alert).toContainText('Could not create the event.');
    await expect(alert).toBeFocused();
    // Nothing the user typed is lost, and nothing was selected.
    await expect(page.locator('input[type="text"]').first()).toHaveValue('Garden Wedding');
    await expect(page.locator('input[type="date"]').first()).toHaveValue('2027-03-14');
    await expect(page).toHaveURL(/\/app\/events\/new/);
    expect(await page.evaluate(() => localStorage.getItem('eventId'))).toBe(MOCK_EVENT_GUID);
    // The button is usable again, so the user can retry.
    await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeEnabled();
  });

  test('opening /app/events/new directly then Cancel lands inside the app', async ({ page }) => {
    const state = newState();
    await gotoAuthenticated(page, '/app/events');
    await installEventsApi(page, state);
    // A fresh navigation leaves no in-app history to go back to.
    await page.goto('/app/events/new');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page).toHaveURL(/\/app\/events\/?$/);
    await expect(page.getByText('New Event', { exact: true })).toHaveCount(0);
  });
});

test.describe('H01: zero, one and many events', () => {
  test('zero events: Home offers to create the wedding', async ({ page }) => {
    await useCoupleMode(page);
    await mockApiEmptyEvents(page);
    await page.goto('/login');
    await setMockAuth(page);
    await page.goto('/app/dashboard');
    // The app shell shows its own empty state first; its label is pinned by dashboard.spec.
    await page.getByRole('button', { name: 'Create Your First Event' }).click();
    await expect(page).toHaveURL(/\/app\/events/);
    await expect(page.getByText('New Event', { exact: true })).toBeVisible();
  });

  test('one event: title and date are shown and the manage entry stays reachable', async ({ page }) => {
    await gotoAuthenticated(page, '/app/dashboard');
    const trigger = page.getByRole('button', { name: /Test Wedding/ }).first();
    await expect(trigger).toBeVisible();
    await expect(trigger).toContainText('01 Dec 2026');
    await trigger.click();
    await expect(page.getByRole('button', { name: 'Create new event' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Manage all events' })).toBeVisible();
  });

  test('many events with the same title are told apart by date', async ({ page }) => {
    const twin = { ...MOCK_EVENT_2, eventGuid: NEW_GUID, eventName: 'Test Wedding', eventDate: '2027-05-20', title: 'Test Wedding' };
    const state = newState([MOCK_EVENT, twin]);
    await gotoAuthenticated(page, '/app/dashboard');
    await installEventsApi(page, state);
    await page.reload();
    const trigger = page.getByRole('button', { name: /Test Wedding/ }).first();
    await expect(trigger).toContainText('01 Dec 2026');
    await trigger.click();
    const options = page.getByRole('listbox').getByRole('option');
    await expect(options).toHaveCount(2);
    await expect(options.nth(0)).toContainText(/01 Dec 2026|20 May 2027/);
    await expect(options.filter({ hasText: '20 May 2027' })).toHaveCount(1);
    await expect(options.filter({ hasText: '01 Dec 2026' })).toHaveCount(1);
  });

  test('switching event loads the other event and keeps nothing of the first', async ({ page }) => {
    const second = { ...MOCK_EVENT_2, eventGuid: NEW_GUID, eventName: 'Rooftop Vows', eventDate: '2027-05-20', title: 'Rooftop Vows' };
    const state = newState([MOCK_EVENT, second]);
    await useCoupleMode(page);
    await gotoAuthenticated(page, '/app/dashboard');
    await installEventsApi(page, state);
    await page.reload();
    await expect(page.locator('h1:has-text("Test Wedding")')).toBeVisible();
    await page.getByRole('button', { name: /Test Wedding/ }).first().click();
    await page.getByRole('listbox').getByRole('option', { name: /Rooftop Vows/ }).click();
    await expect(page.locator('h1:has-text("Rooftop Vows")')).toBeVisible();
    await expect(page.locator('h1:has-text("Test Wedding")')).toHaveCount(0);
  });
});

test.describe('S01: over capacity is a warning, not a block, and is never colour only', () => {
  const table = (id: string, name: string, maxSeats: number) => ({
    tableId: id,
    tableName: name,
    maxSeats,
    assignedCount: 0,
    guests: [],
  });
  const guest = (id: string, name: string, pax: number, tableId: string | null) => ({
    guestGuid: id,
    id,
    guestName: name,
    name,
    pax,
    noOfPax: pax,
    tableId,
    remarks: '',
  });

  for (const palette of ['rose', 'slate'] as const) {
    test(`Couple seating labels 5/4 as over and 4/4 as full (${palette})`, async ({ page }) => {
      await page.addInitScript((p) => {
        localStorage.setItem('uiMode', 'couple');
        localStorage.setItem('palette', p);
      }, palette);
      await mockApi(page);
      await page.route('**/__mock_api__/**', async (route) => {
        const url = route.request().url();
        if (/\/TableArrangement\/Summary\//i.test(url)) {
          return route.fulfill({
            status: 200,
            json: { isSuccess: true, data: [table('t-over', 'Over Table', 4), table('t-full', 'Full Table', 4)] },
          });
        }
        if (/\/Guest\/ByEvent\//i.test(url)) {
          return route.fulfill({
            status: 200,
            json: {
              isSuccess: true,
              data: [guest('g-5', 'Big Party', 5, 't-over'), guest('g-4', 'Four Party', 4, 't-full')],
            },
          });
        }
        return route.fallback();
      });
      await page.goto('/login');
      await setMockAuth(page);
      await page.goto('/app/tables/v3');

      const over = page.getByRole('button', { name: /Over Table/ });
      await expect(over).toContainText('Over capacity');
      await expect(over).toContainText('5/4');
      const full = page.getByRole('button', { name: /Full Table/ });
      await expect(full).toContainText('Full');
      await expect(full).not.toContainText('Over capacity');
    });
  }
});
