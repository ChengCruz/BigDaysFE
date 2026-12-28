import { test, expect } from '@playwright/test';

/**
 * The public home page. The /demo links only render with VITE_DEMO_ENABLED=true
 * (set in .env.test, which CI does not have), so those tests skip without it.
 */
test.describe('Landing page', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/last dance/);
  });

  test('switches the invitation design', async ({ page }) => {
    const card = page.getByTestId('invite-card');
    await expect(card).toHaveCSS('background-image', /wildflower-peach/);
    await page.getByRole('button', { name: 'Midnight' }).click();
    await expect(card).toHaveCSS('background-image', /celestial-midnight/);
    await expect(page.getByRole('button', { name: 'Midnight' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Wildflowers' })).toHaveAttribute('aria-pressed', 'false');
  });

  test('each planning tool shows its own screenshot', async ({ page }) => {
    for (const [name, file] of [
      ['Track replies', 'guests'],
      ['Plan the room', 'floorplan'],
      ['Follow the budget', 'budget'],
      ['Design your RSVP', 'rsvp'],
    ]) {
      await page.getByRole('button', { name: new RegExp(`^${name}`) }).click();
      const shot = page.getByRole('button', { name: `Enlarge screenshot: ${name}` }).locator('img');
      await expect(shot).toHaveAttribute('src', `/showcase/landing/${file}.webp`);
      await shot.scrollIntoViewIfNeeded();
      await expect.poll(() => shot.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1440);
    }
  });

  test('the enlarged screenshot closes with Escape and returns focus', async ({ page }) => {
    const enlarge = page.getByRole('button', { name: /^Enlarge screenshot/ });
    await enlarge.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Design your RSVP' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Design your RSVP' })).toBeHidden();
    await expect(enlarge).toBeFocused();
  });

  test('questions open and close', async ({ page }) => {
    const answer = page.getByText('They can respond directly through the RSVP link you share.');
    const question = page.getByText('Do my guests need to sign up?');
    if (await answer.isVisible()) await question.click(); // first entry when the demo is off
    await expect(answer).toBeHidden();
    await question.click();
    await expect(answer).toBeVisible();
  });

  test('sets a description that does not follow visitors to other pages', async ({ page }) => {
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /RSVPs/);
    await page.getByRole('link', { name: 'More about RSVP pages' }).click();
    await expect(page).toHaveURL(/\/features#rsvp-designer$/);
    await expect(page.locator('meta[name="description"]')).toHaveCount(0);
  });

  test('the sample wedding link opens the real demo', async ({ page }) => {
    const cta = page.getByRole('link', { name: 'Try a sample wedding' }).first();
    test.skip(!(await cta.isVisible()), 'VITE_DEMO_ENABLED is off');
    await cta.click();
    await expect(page).toHaveURL(/\/app\/guests/);
    await expect(page.getByText(/Sample wedding/i)).toBeVisible();
  });

  test('getting started leads to sign in', async ({ page }) => {
    await page.getByRole('link', { name: /^(Get started|Start planning)/ }).first().click();
    await expect(page).toHaveURL(/\/login$/);
  });
});
