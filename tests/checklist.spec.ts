/**
 * /app/checklist and the ChecklistPanel: order, the overdue rule, ticking,
 * the category filter and the empty state.
 */
import { test, expect, type Page } from '@playwright/test';
import { gotoAuthenticated, MOCK_EVENT_GUID } from './helpers';

const task = (id: string, title: string, dueDate: string | null, extra: object = {}) => ({
  id, eventId: 1, eventGuid: MOCK_EVENT_GUID, title, isCompleted: false, category: 'General',
  dueDate, notes: null, sortOrder: 0, createdDate: '2026-01-01T00:00:00', lastUpdated: '2026-01-01T00:00:00',
  ...extra,
});

const TASKS = [
  task('1', 'Undated first', null),
  task('2', 'Next month', '2027-01-20T00:00:00'),
  task('3', 'Due today', '2026-12-31T00:00:00'),
  task('4', 'Late by a day', '2026-12-30T00:00:00'),
  task('5', 'Finished long ago', '2026-01-05T00:00:00', { isCompleted: true, category: 'Venue' }),
  task('6', 'Late by a week', '2026-12-24T00:00:00', { category: 'Catering', notes: 'Ask about vegetarians.' }),
  task('7', 'Undated second', null),
];
const ORDER = ['Late by a week', 'Late by a day', 'Due today', 'Next month', 'Undated first', 'Undated second'];

interface Options { tasks?: ReturnType<typeof task>[]; failUpdate?: boolean; mode?: 'couple'; path?: string }

async function open(page: Page, { tasks = TASKS, failUpdate = false, mode, path = '/app/checklist' }: Options = {}) {
  const state = { tasks: structuredClone(tasks), updates: [] as { id: string; isCompleted: boolean }[] };
  // Late in the evening: the user's local day, not the UTC one, decides what is overdue.
  await page.clock.setFixedTime(new Date(2026, 11, 31, 23, 30));
  await page.addInitScript((m) => {
    localStorage.setItem('mbd_help_bubble_hint_seen', '1');
    if (m) localStorage.setItem('uiMode', m);
  }, mode);
  await gotoAuthenticated(page, '/app/dashboard');
  await page.route('**/__mock_api__/**', async (route) => {
    const req = route.request();
    const ok = (data: unknown) => route.fulfill({ status: 200, json: { isSuccess: true, data } });
    if (/\/Checklist\/ByEvent\//i.test(req.url())) return ok(state.tasks);
    if (/\/Checklist\/Seed/i.test(req.url())) {
      state.tasks = [task('s1', 'Book the venue', null)];
      return ok(true);
    }
    if (req.method() === 'DELETE' && /\/Checklist\//i.test(req.url())) {
      state.tasks = state.tasks.filter((t) => !req.url().endsWith(t.id));
      return ok(true);
    }
    if (/\/Checklist\/Update/i.test(req.url())) {
      const body = req.postDataJSON();
      state.updates.push(body);
      await new Promise((r) => setTimeout(r, 400));
      if (failUpdate) return route.fulfill({ status: 500, json: { isSuccess: false } });
      state.tasks = state.tasks.map((t) => (t.id === body.id ? { ...t, ...body } : t));
      return ok(true);
    }
    return route.fallback();
  });
  await page.goto(path);
  return state;
}

const outstanding = (page: Page) => page.getByRole('list', { name: 'Outstanding tasks' }).getByRole('listitem');
const names = (page: Page) => page.getByRole('list', { name: 'Outstanding tasks' }).getByRole('checkbox')
  .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));

test('outstanding comes first: overdue, then by date, then undated', async ({ page }) => {
  await open(page);
  await expect(outstanding(page)).toHaveCount(6);
  expect(await names(page)).toEqual(ORDER);

  // Overdue is said in words. Due today and undated tasks are not overdue.
  await expect(outstanding(page).filter({ hasText: 'Overdue' })).toHaveCount(2);
  await expect(outstanding(page).filter({ hasText: 'Due today' })).not.toContainText('Overdue');

  await expect(page.getByText('1 of 7 done')).toBeVisible();
  await expect(page.getByText('6 left')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Outstanding (6)' })).toBeVisible();

  await expect(page.getByRole('checkbox', { name: 'Finished long ago' })).toBeHidden();
  await page.getByText('Done (1)').click();
  await expect(page.getByRole('checkbox', { name: 'Finished long ago' })).toBeChecked();
});

test('a tick is sent once and moves the task only after the server saves it', async ({ page }) => {
  const state = await open(page);
  const box = page.getByRole('checkbox', { name: 'Late by a week' });
  await box.click();
  await expect(box).toBeDisabled();
  await expect(box).not.toBeChecked();
  await box.click({ force: true });
  await expect(page.getByText('2 of 7 done')).toBeVisible();
  expect(state.updates).toHaveLength(1);
  await expect(outstanding(page)).toHaveCount(5);
});

test('a failed tick stays unticked and says so', async ({ page }) => {
  await open(page, { failUpdate: true });
  const box = page.getByRole('checkbox', { name: 'Late by a week' });
  await box.click();
  await expect(page.getByText('Couldn’t update that task. Please try again.')).toBeVisible();
  await expect(box).not.toBeChecked();
  await expect(box).toBeEnabled();
  await expect(page.getByText('1 of 7 done')).toBeVisible();
});

test('one category filter, and the row menu edits or deletes', async ({ page }) => {
  await open(page);
  await page.getByLabel('Filter by category').selectOption('Catering');
  await expect(outstanding(page)).toHaveCount(1);
  await expect(page.getByText('Done (0)')).toBeVisible();

  await page.getByRole('button', { name: 'Actions for Late by a week' }).click();
  await page.getByRole('button', { name: 'Edit task' }).click();
  await expect(page.getByRole('dialog').getByLabel('Task', { exact: true })).toHaveValue('Late by a week');
  await expect(page.getByLabel('Due date')).toHaveValue('2026-12-24');
  await page.getByRole('button', { name: 'Close', exact: true }).click();

  await page.getByRole('button', { name: 'Actions for Late by a week' }).click();
  await page.getByRole('button', { name: 'Delete task' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  // Its category is gone with it, so the filter falls back to everything.
  await expect(page.getByLabel('Filter by category')).toHaveValue('');
  await expect(outstanding(page)).toHaveCount(5);
});

test('an empty checklist has one Add button and offers the starter list', async ({ page }) => {
  await open(page, { tasks: [] });
  await expect(page.getByRole('button', { name: /Add task/ })).toHaveCount(1);
  await page.getByRole('button', { name: 'Use starter checklist' }).click();
  await expect(page.getByRole('checkbox', { name: 'Book the venue' })).toBeVisible();
});

test('the Big Day panel uses the same order and overdue rule', async ({ page }) => {
  await open(page, { mode: 'couple', path: '/app/checkin?view=ready' });
  const panel = page.getByRole('region', { name: 'Checklist' });
  await expect(panel.getByRole('checkbox')).toHaveCount(6);
  expect(await panel.getByRole('checkbox').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))).toEqual(ORDER);
  await expect(panel.getByRole('listitem').filter({ hasText: 'Overdue' })).toHaveCount(2);
  await panel.getByText('Done (1)').click();
  await expect(panel.getByRole('checkbox', { name: 'Finished long ago' })).toBeChecked();
});

test('Escape pressed twice during a failing save keeps the form and shows the error', async ({ page }) => {
  await open(page);
  await page.route(/\/Checklist\/Create/i, async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.fulfill({ status: 500, json: { isSuccess: false, message: 'Could not save.' } });
  });
  await page.getByRole('button', { name: /Add task/ }).click();
  await page.getByRole('dialog').getByLabel('Task', { exact: true }).fill('Book the band');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
  await expect(page.getByRole('dialog').getByLabel('Task', { exact: true })).toHaveValue('Book the band');
});

test('couple mode: the checklist belongs to Big Day', async ({ page }) => {
  await open(page, { mode: 'couple' });
  await expect(page.getByRole('link', { name: 'Big Day' }).locator('visible=true')).toHaveClass(/text-sect-bigday/);
});
