import { test, expect } from '@playwright/test';
import { loadEnv } from 'vite';

/**
 * The public home page. What it offers depends on VITE_DEMO_ENABLED, so the flag
 * is read from the same place the dev server reads it (the environment, then
 * .env.test), never from what the page rendered: a missing link has to fail.
 */
const demoEnabled =
  loadEnv('test', process.cwd(), 'VITE_').VITE_DEMO_ENABLED?.trim().toLowerCase() === 'true';
const primaryCta = demoEnabled
  ? { name: /^Try a sample wedding/, href: '/demo' }
  : { name: /^Start planning/, href: '/login' };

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
    if (!demoEnabled) {
      // First entry when the demo is off, so it starts open.
      await expect(answer).toBeVisible();
      await question.click();
    }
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

  test('offers the sample wedding only when the demo is on', async ({ page }) => {
    const main = page.locator('.lp');
    await expect(main.getByRole('link', { name: primaryCta.name })).toHaveCount(2);
    await expect(main.getByRole('link', { name: primaryCta.name }).first()).toHaveAttribute('href', primaryCta.href);
    await expect(main.locator('a[href="/demo"]')).toHaveCount(demoEnabled ? 3 : 0);
    await expect(main.getByText('What can I try in the sample wedding?')).toHaveCount(demoEnabled ? 1 : 0);
  });

  test('the sample wedding link opens the real demo', async ({ page }) => {
    test.skip(!demoEnabled, 'VITE_DEMO_ENABLED is off');
    await page.getByRole('link', { name: primaryCta.name }).first().click();
    await expect(page).toHaveURL(/\/app\/guests/);
    await expect(page.getByText(/Sample wedding/i)).toBeVisible();
  });

  test('getting started leads to sign in', async ({ page }) => {
    await page.getByRole('link', { name: /^(Get started|Start planning)/ }).first().click();
    await expect(page).toHaveURL(/\/login$/);
  });
});

test.describe('Landing page on a small phone, first visit', () => {
  for (const height of [640, 568]) {
    for (const [button, choice] of [
      ['Reject analytics', 'denied'],
      ['Accept analytics', 'granted'],
    ]) {
      test(`320x${height}: the main action is clear of the cookie notice (${choice})`, async ({ page }) => {
        await page.setViewportSize({ width: 320, height });
        await page.goto('/');
        const notice = page.getByRole('dialog', { name: 'We use cookies' });
        const cta = page.locator('.lp-intro').getByRole('link', { name: primaryCta.name });
        await expect(notice.getByText('We use cookies', { exact: true })).toBeFocused();

        // Compare boxes in one frame: the whole button sits above the notice.
        await expect(cta).toBeInViewport({ ratio: 1 });
        const ctaBox = (await cta.boundingBox())!;
        const noticeBox = (await notice.boundingBox())!;
        expect(ctaBox.y + ctaBox.height).toBeLessThanOrEqual(noticeBox.y);
        await cta.click({ trial: true }); // fails if anything else would take the click

        // The choice is still offered, still unset, and still remembered.
        const stored = () =>
          page.evaluate(() => JSON.parse(localStorage.getItem('bigdays.cookieConsent.v1') ?? 'null')?.analytics ?? null);
        expect(await stored()).toBeNull();
        await notice.getByRole('button', { name: button }).click();
        await expect(notice).toBeHidden();
        expect(await stored()).toBe(choice);
        await page.reload();
        await expect(cta).toBeVisible();
        await expect(notice).toBeHidden();

        await cta.click();
        await expect(page).toHaveURL(demoEnabled ? /\/app\/guests/ : /\/login$/);
      });
    }
  }
});
