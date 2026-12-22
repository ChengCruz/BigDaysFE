/**
 * R-013 (round 4): an attempt whose outcome is unknown (sent, no reply), then
 * the guest goes offline and presses send again. Nothing is sent the second
 * time, and that proves nothing about the first attempt, so the form must keep
 * the "could not confirm, contact the host" state instead of inviting a resend.
 * All mocked: no real backend is involved.
 */
import { test, expect, type Page } from '@playwright/test';
import { mockPublicRsvp, PUBLIC_RSVP_SLUG } from './helpers';

const url = `/rsvp/${PUBLIC_RSVP_SLUG}`;
const send = (page: Page) => page.getByRole('button', { name: /Send reply|Sending/ });
async function fill(page: Page) {
  await page.getByRole('radio', { name: 'Attending' }).check({ force: true });
  await page.getByLabel('Full name').fill('Wong Family');
  await page.getByLabel('Phone number').fill('123456789');
  await page.getByLabel('Total attending, including you').fill('5');
  await page.getByRole('radio', { name: 'Halal' }).check();
  await page.getByRole('checkbox', { name: 'Parking' }).check();
  await page.getByRole('checkbox', { name: 'Baby chair' }).check();
}

test.describe('R-013: unknown, then offline, then reconnect', () => {
  test('the earlier attempt stays "could not confirm"; nothing more is sent; input kept; no resend prompt', async ({ page, context }) => {
    test.setTimeout(45_000);
    let sent = 0;
    await mockPublicRsvp(page, {
      onCreate: async (route) => {
        sent += 1;
        await route.abort('connectionreset'); // sent, but no reply: outcome unknown
        return true;
      },
    });
    await page.goto(url);
    await fill(page);

    await send(page).click();
    const err = page.getByTestId('rsvp-submit-error');
    await expect(err).toHaveAttribute('data-kind', 'unknown');
    expect(sent).toBe(1);

    await context.setOffline(true);
    await send(page).click();
    await expect(err).toHaveAttribute('data-kind', 'unknown');
    await expect(err).toContainText('nothing was sent this time');
    await expect(err).toContainText('contact the host');
    await expect(err).not.toContainText('press send again');
    await expect(err).not.toContainText('was not sent. Your answers');
    // Input kept.
    await expect(page.getByLabel('Full name')).toHaveValue('Wong Family');
    await expect(page.getByLabel('Total attending, including you')).toHaveValue('5');
    await expect(page.getByRole('radio', { name: 'Halal' })).toBeChecked();

    // Reconnect and wait: nothing fires by itself, and the message still says
    // the earlier reply could not be confirmed.
    await context.setOffline(false);
    await page.waitForTimeout(2_500);
    expect(sent).toBe(1);
    await expect(err).toHaveAttribute('data-kind', 'unknown');
    await expect(err).toContainText('contact the host');
  });

  test('offline first (nothing ever sent): plain offline message, then one send after reconnecting', async ({ page, context }) => {
    const mock = await mockPublicRsvp(page);
    await page.goto(url);
    await fill(page);
    await context.setOffline(true);
    await send(page).click();
    await expect(page.getByTestId('rsvp-submit-error')).toHaveAttribute('data-kind', 'offline');
    expect(mock.creates).toHaveLength(0);
    await context.setOffline(false);
    await page.waitForTimeout(1_500);
    expect(mock.creates).toHaveLength(0);
    await send(page).click();
    await expect.poll(() => mock.creates.length).toBe(1);
  });
});

test.describe('R-013 (round 6): unknown, then a captcha or validation refusal', () => {
  for (const c of [
    { name: 'captcha', json: { isSuccess: false, statusCode: 400, errorCode: 'CAPTCHA_FAILED', message: 'captcha' }, kind: 'captcha' },
    { name: 'validation', json: { isSuccess: false, statusCode: 400, message: 'bad pax' }, kind: 'validation' },
  ]) {
    test(`unknown, then HTTP 400 ${c.name}: still says "contact the host" and never a bare "try again"`, async ({ page }) => {
      let sent = 0;
      await mockPublicRsvp(page, {
        onCreate: async (route) => {
          sent += 1;
          if (sent === 1) { await route.abort('connectionreset'); return true; }
          await route.fulfill({ status: 400, json: c.json });
          return true;
        },
      });
      await page.goto(url);
      await fill(page);
      await send(page).click();
      const err = page.getByTestId('rsvp-submit-error');
      await expect(err).toHaveAttribute('data-kind', 'unknown');

      await send(page).click();
      await expect.poll(() => sent).toBe(2);
      // The refusal keeps its own kind (so the guest can fix it or retry the check)...
      await expect(err).toHaveAttribute('data-kind', c.kind);
      // ...but the earlier reply may already be stored.
      await expect(err).toContainText('earlier reply');
      await expect(err).toContainText('contact the host');
      await expect(page.getByLabel('Full name')).toHaveValue('Wong Family');
    });
  }

  test('no earlier unknown: a captcha refusal keeps its plain message', async ({ page }) => {
    await mockPublicRsvp(page, {
      onCreate: async (route) => {
        await route.fulfill({ status: 400, json: { isSuccess: false, statusCode: 400, errorCode: 'CAPTCHA_FAILED', message: 'captcha' } });
        return true;
      },
    });
    await page.goto(url);
    await fill(page);
    await send(page).click();
    const err = page.getByTestId('rsvp-submit-error');
    await expect(err).toHaveAttribute('data-kind', 'captcha');
    await expect(err).not.toContainText('earlier reply');
  });
});
