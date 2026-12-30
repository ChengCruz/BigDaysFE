/** The shared Studio dialog (focus, Escape, click outside) and the page tours on the rebuilt pages. */
import { test, expect, type Page } from '@playwright/test';
import { gotoAuthenticated, MOCK_GUEST } from './helpers';

async function openGuestMenu(page: Page) {
  await page.addInitScript(() => localStorage.setItem('mbd_help_bubble_hint_seen', '1'));
  await gotoAuthenticated(page, '/app/guests');
  const row = page.getByRole('row').filter({ hasText: MOCK_GUEST.name });
  const opener = row.getByRole('button', { name: `Actions for ${MOCK_GUEST.name}` });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: MOCK_GUEST.name });
  await expect(dialog).toBeVisible();
  return { opener, dialog };
}

test.describe('Studio dialog', () => {
  test.skip(({ viewport }) => viewport!.width < 1151, 'the row menu is inside the opened row on small screens');

  test('Escape closes it and focus goes back to the button', async ({ page }) => {
    const { opener, dialog } = await openGuestMenu(page);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test('a click outside closes a menu, a click inside does not', async ({ page }) => {
    const { opener, dialog } = await openGuestMenu(page);
    await dialog.getByRole('heading').click();
    await expect(dialog).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });
});

test('a tour with nothing to point at does not trap the user', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('mbd_help_bubble_hint_seen', '1'));
  await gotoAuthenticated(page, '/app/dashboard');
  await page.route('**/rsvp/GetRsvp/List/**', (route) => route.fulfill({ json: { isSuccess: true, data: [] } }));
  await page.goto('/app/rsvps?tour=1');
  await expect(page.getByText('Add, import or export')).toBeVisible();
  for (let i = 0; i < 3; i++) {
    const next = page.locator('[data-action="primary"]');
    if (await next.isVisible()) await next.click();
    await page.waitForTimeout(1300);
  }
  await expect(page.locator('.react-joyride__overlay')).toHaveCount(0);
});
