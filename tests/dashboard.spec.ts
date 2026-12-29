/**
 * Dashboard page tests, covering quick actions navigation and page rendering.
 */
import { test, expect } from '@playwright/test';
import { gotoAuthenticated, mockApi, mockApiEmptyEvents, setMockAuth, MOCK_DASHBOARD } from './helpers';

test.describe('Dashboard: rendering', () => {
  test.beforeEach(async ({ page }) => {
    await gotoAuthenticated(page, '/app/dashboard');
  });

  test('shows event name in spotlight', async ({ page }) => {
    await expect(page.getByRole('heading', { name: 'Test Wedding' })).toBeVisible();
  });

  test('shows Quick Actions section', async ({ page }) => {
    await expect(page.locator('text=Quick Actions')).toBeVisible();
  });

  test('shows Recent Activity section', async ({ page }) => {
    await expect(page.locator('text=Recent Activity')).toBeVisible();
  });

  test('shows the attending stats card', async ({ page }) => {
    await expect(page.getByText('Attending (pax)', { exact: true })).toBeVisible();
  });

  test('shows Budget stats card', async ({ page }) => {
    await expect(page.getByText('Budget spent', { exact: true })).toBeVisible();
  });

  test('shows the seats card and the table capacity panel', async ({ page }) => {
    await expect(page.getByText('Seats assigned (pax)', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Table capacity' })).toBeVisible();
  });

  // ── API value verification ──────────────────────────────────────────────────

  test('attending is a pax sum, with replies and declines as row counts', async ({ page }) => {
    const card = page.locator('main a').filter({ hasText: 'Attending (pax)' });
    const { totalGuestsConfirmed, totalRsvpsReceived, notComingCount } = MOCK_DASHBOARD.rsvpStats;
    await expect(card).toContainText(String(totalGuestsConfirmed));
    await expect(card).toContainText(`${totalRsvpsReceived} replies · ${notComingCount} declined`);
  });

  test('total budget value matches API response', async ({ page }) => {
    // MOCK_DASHBOARD.budgetStats.totalBudget = 50000 → displayed as "50,000"
    await expect(page.locator('text=/50[,.]?000/').first()).toBeVisible();
  });

  test('spent amount matches API response', async ({ page }) => {
    // MOCK_DASHBOARD.budgetStats.spentAmount = 12500 → displayed as "12,500"
    await expect(page.locator('text=/12[,.]?500/').first()).toBeVisible();
  });

  test('recent activity entry matches API response', async ({ page }) => {
    // MOCK_DASHBOARD.recentActivity[0].description = 'Alice Smith confirmed attendance'
    await expect(page.locator(`text=${MOCK_DASHBOARD.recentActivity[0].description}`).first()).toBeVisible();
  });

  test('event name in spotlight matches API response', async ({ page }) => {
    // MOCK_DASHBOARD.eventStats.eventName = 'Test Wedding'
    await expect(page.locator(`text=${MOCK_DASHBOARD.eventStats.eventName}`).first()).toBeVisible();
  });

  test('event location in spotlight matches API response', async ({ page }) => {
    // MOCK_DASHBOARD.eventStats.eventLocation = 'Test Venue'
    await expect(page.locator(`text=${MOCK_DASHBOARD.eventStats.eventLocation}`).first()).toBeVisible();
  });

  test('Budget card shows spent percentage badge from API', async ({ page }) => {
    // MOCK_DASHBOARD.budgetStats.spentPercentage = 25 → "25%"
    await expect(page.locator(`text=${MOCK_DASHBOARD.budgetStats.spentPercentage}%`).first()).toBeVisible();
  });

  test('recent activity details sub-text matches API response', async ({ page }) => {
    // MOCK_DASHBOARD.recentActivity[0].details = 'Coming with 2 guests'
    await expect(page.locator(`text=${MOCK_DASHBOARD.recentActivity[0].details}`).first()).toBeVisible();
  });

  test('recent activity icon matches API response', async ({ page }) => {
    // MOCK_DASHBOARD.recentActivity[0].icon = '✅'
    await expect(page.locator(`text=${MOCK_DASHBOARD.recentActivity[0].icon}`).first()).toBeVisible();
  });

  test('says how many days are left', async ({ page }) => {
    // MOCK_DASHBOARD.eventStats.eventDate is in the future
    await expect(page.getByText(/^\d+ days? to go$/).first()).toBeVisible();
  });

  test('"Send Invites" opens the guest list, where invites are sent', async ({ page }) => {
    await page.getByRole('button', { name: 'Send Invites' }).click();
    await expect(page).toHaveURL(/\/app\/guests/);
  });
});

test.describe('Dashboard: quick actions navigation', () => {
  test.beforeEach(async ({ page }) => {
    await gotoAuthenticated(page, '/app/dashboard');
  });

  test('"Add RSVP" navigates to /app/rsvps', async ({ page }) => {
    await page.locator('button:has-text("Add RSVP")').click();
    await expect(page).toHaveURL(/\/app\/rsvps/);
  });

  test('"Design RSVP" opens the designer in a new tab', async ({ page }) => {
    const link = page.locator('main').getByRole('link', { name: /Design RSVP/ });
    await expect(link).toHaveAttribute('href', '/app/rsvps/designer');
    await expect(link).toHaveAttribute('target', '_blank');
  });

  test('"Arrange Seats" navigates to /app/tables', async ({ page }) => {
    await page.locator('button:has-text("Arrange Seats")').click();
    await expect(page).toHaveURL(/\/app\/tables/);
  });

  test('"Add Expense" navigates to /app/budget', async ({ page }) => {
    await page.locator('button:has-text("Add Expense")').click();
    await expect(page).toHaveURL(/\/app\/budget/);
  });
});

test.describe('Dashboard: stat card navigation', () => {
  test.beforeEach(async ({ page }) => {
    await gotoAuthenticated(page, '/app/dashboard');
  });

  test('the attending card navigates to /app/rsvps', async ({ page }) => {
    await page.locator('main a').filter({ hasText: 'Attending (pax)' }).click();
    await expect(page).toHaveURL(/\/app\/rsvps/);
  });

  test('the budget card navigates to /app/budget', async ({ page }) => {
    await page.locator('main a').filter({ hasText: 'Budget spent' }).click();
    await expect(page).toHaveURL(/\/app\/budget/);
  });

  test('"Manage Tables" navigates to /app/tables', async ({ page }) => {
    await page.getByRole('link', { name: /Manage Tables/ }).click();
    await expect(page).toHaveURL(/\/app\/tables/);
  });
});

test.describe('Dashboard: no activity state', () => {
  test('shows "No activity yet" when recentActivity is empty', async ({ page }) => {
    await mockApi(page);
    // Override Dashboard Summary to return empty recentActivity
    await page.route('**/__mock_api__/**', async route => {
      if (/\/Dashboard\/Summary\//i.test(route.request().url()) && route.request().method() === 'GET') {
        return route.fulfill({
          status: 200,
          json: {
            isSuccess: true,
            data: {
              eventStats: MOCK_DASHBOARD.eventStats,
              rsvpStats: MOCK_DASHBOARD.rsvpStats,
              tableStats: MOCK_DASHBOARD.tableStats,
              budgetStats: MOCK_DASHBOARD.budgetStats,
              recentActivity: [],
            },
          },
        });
      }
      return route.fallback();
    });
    await page.goto('/login');
    await setMockAuth(page);
    await page.goto('/app/events');
    await page.waitForLoadState('networkidle');
    await page.goto('/app/dashboard');
    await page.waitForLoadState('networkidle');
    const emptyState = page.locator('text=No activity yet');
    await emptyState.scrollIntoViewIfNeeded();
    await expect(emptyState).toBeVisible({ timeout: 5000 });
  });
});

test.describe('Dashboard: no events exist', () => {
  test.beforeEach(async ({ page }) => {
    await mockApiEmptyEvents(page);
    await page.goto('/login');
    await setMockAuth(page);
    await page.goto('/app/dashboard');
    await page.waitForLoadState('networkidle');
  });

  test('shows "No Events Yet" when account has no events', async ({ page }) => {
    const emptyState = page.locator('text=No Events Yet');
    await emptyState.scrollIntoViewIfNeeded();
    await expect(emptyState).toBeVisible();
  });

  test('"Create Your First Event" navigates to /app/events and opens new-event modal', async ({ page }) => {
    const btn = page.locator('button:has-text("Create Your First Event")');
    await btn.scrollIntoViewIfNeeded();
    await btn.click();
    await expect(page).toHaveURL(/\/app\/events/);
    await expect(page.getByText('New Event', { exact: true })).toBeVisible();
  });
});
