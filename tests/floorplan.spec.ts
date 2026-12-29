/**
 * Floor Plan page tests: /app/tables/floorplan
 * Covers: render, toolbar controls, header actions, zoom, snap, and table modal.
 */
import { test, expect } from '@playwright/test';
import {
  gotoAuthenticated,
  mockApiEmptyEvents,
  mockApi,
  setMockAuth,
  MOCK_TABLE,
  MOCK_GUEST,
  MOCK_GUEST_ASSIGNED,
} from './helpers';

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Navigate to the floor plan page as Admin with default mocks. */
async function gotoFloorPlan(page: Parameters<typeof gotoAuthenticated>[0]) {
  await gotoAuthenticated(page, '/app/tables/floorplan');
}

/** Navigate to floor plan with tables + guests seeded in mock API. */
async function gotoFloorPlanWithData(page: Parameters<typeof gotoAuthenticated>[0]) {
  await mockApi(page);
  // Override tables and guests endpoints (LIFO, so this runs first)
  await page.route('**/__mock_api__/**', async (route) => {
    const url = route.request().url();
    const method = route.request().method();
    if (/tablearrangement\/summary/i.test(url) && method === 'GET') {
      return route.fulfill({ status: 200, json: { isSuccess: true, data: [MOCK_TABLE] } });
    }
    if (/\/Guest\//i.test(url) && method === 'GET') {
      return route.fulfill({
        status: 200,
        json: { isSuccess: true, data: [MOCK_GUEST, MOCK_GUEST_ASSIGNED] },
      });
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

// ── Read (render) ─────────────────────────────────────────────────────────────

test.describe('Floor Plan: Render', () => {
  test.beforeEach(async ({ page }) => {
    await gotoFloorPlan(page);
  });

  test('shows "Floor Plan" heading', async ({ page }) => {
    await expect(page.locator('h1:has-text("Floor Plan")')).toBeVisible();
  });

  test('shows tables count badge', async ({ page }) => {
    await expect(page.locator('.numbers')).toContainText('tables');
  });

  test('shows seated count badge', async ({ page }) => {
    await expect(page.locator('.numbers')).toContainText(/\d+\/\d+ seated/);
  });

  test('canvas element is present', async ({ page }) => {
    await expect(page.locator('.floor-canvas')).toBeVisible();
  });
});

// ── Header action buttons ─────────────────────────────────────────────────────

test.describe('Floor Plan: Header buttons', () => {
  test.beforeEach(async ({ page }) => {
    await gotoFloorPlan(page);
  });

  test('"Auto-Arrange" button is visible', async ({ page }) => {
    await expect(page.locator('button[title^="Auto-arrange"]')).toBeVisible();
  });

  test('"Save Layout" button is visible', async ({ page }) => {
    await expect(page.locator('button:has-text("Save Layout")')).toBeVisible();
  });

  test('"New Table" button is visible', async ({ page }) => {
    await expect(page.locator('button:has-text("New Table")')).toBeVisible();
  });

  test('"New Table" button opens the table form modal', async ({ page }) => {
    await page.click('button:has-text("New Table")');
    // Modal should appear; look for a heading or label inside it
    await expect(page.locator('[role="dialog"], .modal, form').first()).toBeVisible({ timeout: 3000 });
  });

  test('"Save Layout" button triggers save (no error toast)', async ({ page }) => {
    await page.click('button:has-text("Save Layout")');
    await page.waitForTimeout(500);
    await expect(page.locator('text=Failed to save layout')).not.toBeVisible();
  });
});

// ── Toolbar ───────────────────────────────────────────────────────────────────

test.describe('Floor Plan: Toolbar', () => {
  test.beforeEach(async ({ page }) => {
    await gotoFloorPlan(page);
  });

  test('round table tool button is visible', async ({ page }) => {
    await expect(page.locator('button[title="Round table"]')).toBeVisible();
  });

  test('long table tool button is visible', async ({ page }) => {
    await expect(page.locator('button[title="Long table"]')).toBeVisible();
  });

  test('square table tool button is visible', async ({ page }) => {
    await expect(page.locator('button[title="Square table"]')).toBeVisible();
  });

  test('stage decoration button is visible', async ({ page }) => {
    await page.getByTitle('Add decoration').click();
    await expect(page.locator('[data-piece="stage"]')).toBeVisible();
  });

  test('dance floor decoration button is visible', async ({ page }) => {
    await page.getByTitle('Add decoration').click();
    await expect(page.locator('[data-piece="danceFloor"]')).toBeVisible();
  });

  test('wall decoration button is visible', async ({ page }) => {
    await page.getByTitle('Add decoration').click();
    await expect(page.locator('[data-piece="wall"]')).toBeVisible();
  });

  test('pillar decoration button is visible', async ({ page }) => {
    await page.getByTitle('Add decoration').click();
    await expect(page.locator('[data-piece="pillar"]')).toBeVisible();
  });
});

// ── Zoom & view controls ──────────────────────────────────────────────────────

test.describe('Floor Plan: Zoom & view controls', () => {
  test.beforeEach(async ({ page }) => {
    await gotoFloorPlan(page);
  });

  test('fit gives a positive zoom for the seeded layout', async ({ page }) => {
    await page.getByTitle('Fit all tables to view').click();
    await expect(page.locator('.toolrow')).toContainText(/[1-9]\d*%/);
  });
  for (const step of [-10, 10]) {
    test(`zoom changes by ${step} percentage points`, async ({ page }) => {
      await page.getByTitle('Fit all tables to view').click();
      const zoom = page.locator('.toolrow').getByText(/^\d+%$/);
      const start = parseInt(await zoom.innerText());
      await page
        .locator('.toolrow')
        .getByRole('button', { name: step > 0 ? '+' : '−', exact: true })
        .click();
      await expect(zoom).toHaveText(start + step + '%');
      await page.getByTitle('Fit all tables to view').click();
      await expect(zoom).toHaveText(start + '%');
    });
  }

  test('places and undoes a decoration', async ({ page }) => {
    await page.getByTitle('Add decoration').click();
    await page.locator('[data-piece="palm"]').click();
    await page.locator('.stamp').click();
    await expect(page.locator('[data-art="palm"]')).toHaveCount(1);
    await page.getByTitle('Undo layout change').click();
    await expect(page.locator('[data-art="palm"]')).toHaveCount(0);
  });

  test('Snap button is visible and toggleable', async ({ page }) => {
    const snapBtn = page.locator('button[title^="Snap to grid"]');
    await expect(snapBtn).toBeVisible();
    // Initially ON, click to toggle OFF
    await snapBtn.click();
    await expect(page.locator('button[title="Snap to grid: OFF"]')).toBeVisible();
    // Click again to restore ON
    await snapBtn.click();
    await expect(page.locator('button[title="Snap to grid: ON"]')).toBeVisible();
  });

  test('reset view button is visible', async ({ page }) => {
    await expect(page.locator('button[title="Fit all tables to view"]')).toBeVisible();
  });

  test('print button is visible', async ({ page }) => {
    await expect(page.locator('button[title="Print layout"]')).toBeVisible();
  });
});

// ── With seeded data ──────────────────────────────────────────────────────────

test.describe('Floor Plan: With table & guest data', () => {
  test.beforeEach(async ({ page }) => {
    await gotoFloorPlanWithData(page);
  });

  test('tables count badge reflects seeded table', async ({ page }) => {
    // MOCK_TABLE is the single table returned; badge shows "1 tables"
    await expect(page.locator('.numbers')).toContainText(/1 tables?/);
  });

  test('unassigned guest badge is visible when guests are unassigned', async ({ page }) => {
    // MOCK_GUEST has tableId: null → unassigned
    await expect(page.locator('.numbers')).toContainText(/\d+ unassigned/);
  });

  test('one unassigned party needs two seats', async ({ page }) => {
    // 1 guest (MOCK_GUEST) has tableId: null
    await expect(page.locator('.numbers')).toContainText(/2 unassigned/);
  });

  test('seated count shows 1 assigned guest (matching MOCK_GUEST_ASSIGNED)', async ({ page }) => {
    // MOCK_GUEST_ASSIGNED has tableId set, so 1 assigned out of 2 guests
    await expect(page.locator('.numbers')).toContainText(/1\/\d+ seated/);
  });

  test('event name in header matches MOCK_EVENT', async ({ page }) => {
    // The floor plan header shows the current event name
    await expect(page.locator('text=Test Wedding').first()).toBeVisible();
  });
});

// ── No event selected ─────────────────────────────────────────────────────────

test.describe('Floor Plan: No event selected', () => {
  test('offers event creation when there are no events', async ({ page }) => {
    await mockApiEmptyEvents(page);
    await page.goto('/login');
    // Set auth but explicitly clear the eventId
    await page.evaluate(() => {
      localStorage.setItem('has_session', '1');
      localStorage.removeItem('eventId');
    });
    await page.goto('/app/tables/floorplan');
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('heading', { name: 'No Events Yet' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create Your First Event' })).toBeVisible();
  });
});

// ── Sidebar ───────────────────────────────────────────────────────────────────

test.describe('Floor Plan sidebar default', () => {
  test('leaves the mobile drawer labelled', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'Drawer is mobile only');
    await gotoFloorPlan(page);
    await page.getByRole('button', { name: 'Toggle sidebar' }).click();
    await expect(page.locator('[data-tour="sidebar-nav"]').getByText('Floor Plan')).toBeVisible();
  });

  test('keeps drawer labels below md with a larger default font', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Sets its own viewport');
    await gotoFloorPlan(page);
    // md is 48rem, so a 20px default font moves it from 768px to 960px.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Page.enable');
    await cdp.send('Page.setFontSizes', { fontSizes: { standard: 20 } });
    await page.setViewportSize({ width: 800, height: 900 });
    await page.getByRole('button', { name: 'Toggle sidebar' }).click();
    await expect(page.locator('[data-tour="sidebar-nav"]').getByText('Floor Plan')).toBeVisible();
  });

  test('collapses on each visit and restores the preference elsewhere', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === 'mobile', 'The collapse toggle is desktop only');
    const expand = page.getByRole('button', { name: 'Expand sidebar' });
    const collapse = page.getByRole('button', { name: 'Collapse sidebar' });
    const nav = page.locator('[data-tour="sidebar-nav"]');
    const goFloorPlan = () => nav.locator('a[href="/app/tables/floorplan"]').click();
    const goEvents = () => nav.locator('a[href="/app/events"]').click();

    // Direct load (with a trailing slash) starts collapsed, and can be expanded.
    await gotoFloorPlan(page);
    await page.goto('/app/tables/floorplan/');
    await expect(expand).toBeVisible();
    await expand.click();
    await expect(collapse).toBeVisible();

    // Expanded preference elsewhere; re-entry is collapsed again.
    await goEvents();
    await expect(collapse).toBeVisible();
    await goFloorPlan();
    await expect(expand).toBeVisible();

    // Collapsed preference elsewhere survives expanding on Floor Plan.
    await goEvents();
    await collapse.click();
    await goFloorPlan();
    await expand.click();
    await goEvents();
    await expect(expand).toBeVisible();

    // And an expanded one survives expanding then collapsing on Floor Plan.
    await expand.click();
    await goFloorPlan();
    await expand.click();
    await collapse.click();
    await goEvents();
    await expect(collapse).toBeVisible();
  });
});
