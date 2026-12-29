/**
 * Public RSVP with Cloudflare Turnstile ENABLED (acceptance A10, mocked).
 *
 * The main e2e server has no site key, so the captcha paths never run there.
 * This spec runs from playwright.turnstile.config.ts against a second dev
 * server (port 5198) started with Cloudflare's public always-pass TEST site key
 * 1x00000000000000000000AA. Cloudflare's script is replaced by a fake that
 * exposes window.__fakeTurnstile so each test decides when a challenge solves,
 * errors or expires. Nothing here talks to Cloudflare.
 *
 *   npx playwright test -c playwright.turnstile.config.ts --workers=2 --trace off --reporter=line
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import {
  PUBLIC_RSVP_SLUG,
  gotoAuthenticated,
  mockPublicRsvp,
  MOCK_EVENT,
  MOCK_EVENT_GUID,
  PUBLIC_RSVP_QUESTIONS,
  type PublicRsvpMock,
} from './helpers';

test.use({ deviceScaleFactor: 2 });

// The main config (port 5199) has no site key, so this file only means something
// under playwright.turnstile.config.ts. Skip it everywhere else instead of failing.
test.skip(({ baseURL }) => !String(baseURL).includes(':5198'), 'Run with -c playwright.turnstile.config.ts (port 5198, test site key)');

const SLUG_URL = `/rsvp/${PUBLIC_RSVP_SLUG}`;
const TEST_SITE_KEY = '1x00000000000000000000AA';

/** The fake api.js. Widgets are kept in a list so a test can fire any callback. */
const FAKE_SCRIPT = `
(function () {
  var widgets = [];
  var ctl = (window.__fakeTurnstile = {
    renders: 0, resets: 0, removes: 0, keys: [], actions: [],
    auto: window.__fakeTurnstileAuto || null,
    alive: function () { return widgets.filter(function (w) { return w.alive; }); },
    latest: function () { var a = ctl.alive(); return a[a.length - 1]; },
    succeed: function (t) { var w = ctl.latest(); if (!w) throw new Error('no live widget'); w.token = t; w.opts.callback(t); },
    error: function () { var w = ctl.latest(); if (!w) throw new Error('no live widget'); w.opts['error-callback'](); },
    expire: function () { var w = ctl.latest(); if (!w) throw new Error('no live widget'); w.token = null; w.opts['expired-callback'](); },
    timeout: function () { var w = ctl.latest(); if (!w) throw new Error('no live widget'); (w.opts['timeout-callback'] || w.opts['error-callback'])(); }
  });
  window.turnstile = {
    render: function (el, opts) {
      ctl.renders++; ctl.keys.push(opts.sitekey); ctl.actions.push(opts.action);
      var w = { el: el, opts: opts, alive: true, token: null, id: 'w' + ctl.renders };
      widgets.push(w);
      el.setAttribute('data-fake-turnstile', w.id);
      if (ctl.auto) setTimeout(function () { w.token = ctl.auto; opts.callback(ctl.auto); }, 0);
      return w.id;
    },
    reset: function (id) { ctl.resets++; widgets.forEach(function (w) { if (w.id === id) w.token = null; }); },
    remove: function (id) { ctl.removes++; widgets.forEach(function (w) { if (w.id === id) w.alive = false; }); },
    getResponse: function (id) { var w = widgets.filter(function (x) { return x.id === id; })[0]; return w && w.token || undefined; }
  };
})();
`;

interface ScriptCtl {
  /** Number of times the script URL was requested. */
  requests: number;
  /** While true the script request is aborted (network down). */
  blocked: boolean;
}

/** Serve the fake Cloudflare script. `auto` makes every widget solve itself. */
async function fakeCloudflare(page: Page, opts: { blocked?: boolean; auto?: string } = {}): Promise<ScriptCtl> {
  const ctl: ScriptCtl = { requests: 0, blocked: opts.blocked ?? false };
  if (opts.auto) {
    await page.addInitScript((t) => { (window as unknown as { __fakeTurnstileAuto: string }).__fakeTurnstileAuto = t; }, opts.auto);
  }
  await page.route('**/challenges.cloudflare.com/**', async (route: Route) => {
    ctl.requests += 1;
    if (ctl.blocked) return route.abort('failed');
    return route.fulfill({ status: 200, contentType: 'application/javascript', body: FAKE_SCRIPT });
  });
  return ctl;
}

type Fake = {
  renders: number; resets: number; removes: number; keys: string[]; actions: string[];
  alive: () => unknown[];
};
const fake = (page: Page) => page.evaluate(() => {
  const f = (window as unknown as { __fakeTurnstile?: Fake }).__fakeTurnstile;
  return f ? { renders: f.renders, resets: f.resets, removes: f.removes, alive: f.alive().length, keys: f.keys, actions: f.actions } : null;
});
const waitAlive = (page: Page, n: number) =>
  expect.poll(async () => (await fake(page))?.alive ?? 0, { timeout: 8000 }).toBe(n);
const fire = (page: Page, what: 'succeed' | 'error' | 'expire' | 'timeout', token?: string) =>
  page.evaluate(
    ([w, t]) => (window as unknown as { __fakeTurnstile: Record<string, (t?: string) => void> }).__fakeTurnstile[w!](t),
    [what, token] as const
  );

// ── Page helpers (same labels as the family flow spec) ───────────────────────
const sendButton = (page: Page) => page.getByRole('button', { name: /Send reply|Sending/ });
const nameInput = (page: Page) => page.getByLabel('Full name');
const phoneInput = (page: Page) => page.getByLabel('Phone number');
const paxInput = (page: Page) => page.getByLabel('Total attending, including you');
const status = (page: Page) => page.getByTestId('rsvp-captcha-status');

async function fillFamilyOf5(page: Page) {
  await page.getByRole('radio', { name: 'Attending' }).check({ force: true });
  await nameInput(page).fill('Wong Family');
  await phoneInput(page).fill('123456789');
  await paxInput(page).fill('5');
  await page.getByRole('radio', { name: 'Halal' }).check();
  await page.getByRole('checkbox', { name: 'Parking' }).check();
  await page.getByRole('checkbox', { name: 'Baby chair' }).check();
}

const settle = (page: Page) => page.waitForTimeout(500);
const tokensSent = (mock: PublicRsvpMock) => mock.creates.map((c) => c.headers['cf-turnstile-response']);

async function slowOk(route: Route, captured: { body: Record<string, unknown> }) {
  await new Promise((r) => setTimeout(r, 600));
  await route.fulfill({ status: 200, json: { isSuccess: true, statusCode: 200, data: captured.body.sessionId } });
  return true;
}

test.describe('A10: Turnstile gate on the public form', () => {
  test('the e2e server really has the test key and the widget renders with it', async ({ page }) => {
    await fakeCloudflare(page);
    await mockPublicRsvp(page);
    await page.goto(SLUG_URL);
    await waitAlive(page, 1);
    const f = await fake(page);
    expect(f?.keys).toEqual([TEST_SITE_KEY]);
    expect(f?.actions).toEqual(['rsvp']);
  });

  test('while the check is loading a status line shows and submit produces no request', async ({ page }) => {
    // The script is requested but never answered: the widget stays in "loading".
    await page.route('**/challenges.cloudflare.com/**', () => { /* hang */ });
    const mock = await mockPublicRsvp(page);
    await page.goto(SLUG_URL);
    await fillFamilyOf5(page);
    await expect(status(page)).toHaveText('Waiting for the verification to finish...');
    await expect(sendButton(page)).toBeDisabled();
    // Enter inside a field submits the form even with the button disabled.
    await nameInput(page).press('Enter');
    await nameInput(page).press('Enter');
    await settle(page);
    expect(mock.creates).toHaveLength(0);
    await expect(page.getByTestId('rsvp-success')).toHaveCount(0);
    await page.screenshot({ path: process.env.R_EVIDENCE ? `${process.env.R_EVIDENCE}/captcha-loading-${test.info().project.name}.png` : undefined, scale: 'device' });
  });

  test('a solved check enables submit and sends exactly that token', async ({ page }) => {
    await fakeCloudflare(page);
    const mock = await mockPublicRsvp(page);
    await page.goto(SLUG_URL);
    await fillFamilyOf5(page);
    await waitAlive(page, 1);
    await expect(sendButton(page)).toBeDisabled();
    await fire(page, 'succeed', 'tok-1');
    await expect(status(page)).toHaveCount(0);
    await expect(sendButton(page)).toBeEnabled();
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-success')).toBeVisible();
    expect(tokensSent(mock)).toEqual(['tok-1']);
  });

  test('the script failing to load is recoverable: try again fetches it anew', async ({ page }) => {
    const script = await fakeCloudflare(page, { blocked: true });
    const mock = await mockPublicRsvp(page);
    await page.goto(SLUG_URL);
    await fillFamilyOf5(page);
    await expect(status(page)).toContainText("couldn't load the verification");
    await expect(sendButton(page)).toBeDisabled();
    await nameInput(page).press('Enter');
    await settle(page);
    expect(mock.creates).toHaveLength(0);
    expect(script.requests).toBeGreaterThanOrEqual(1);
    const before = script.requests;

    script.blocked = false;
    await status(page).getByRole('button', { name: 'try again' }).click();
    await waitAlive(page, 1);
    expect(script.requests).toBeGreaterThan(before); // fetched again, not a cached failure
    await fire(page, 'succeed', 'tok-after-retry');
    await expect(sendButton(page)).toBeEnabled();
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-success')).toBeVisible();
    expect(tokensSent(mock)).toEqual(['tok-after-retry']);
    // Everything typed before the failure was kept.
    expect(mock.creates[0].body).toMatchObject({ guestName: 'Wong Family', noOfPax: 5 });
  });

  test('a widget error and a timeout both gate submit and offer try again', async ({ page }) => {
    await fakeCloudflare(page);
    const mock = await mockPublicRsvp(page);
    await page.goto(SLUG_URL);
    await fillFamilyOf5(page);
    await waitAlive(page, 1);
    await fire(page, 'succeed', 'tok-x');
    await expect(sendButton(page)).toBeEnabled();
    await fire(page, 'error');
    await expect(status(page)).toContainText("couldn't load the verification");
    await expect(sendButton(page)).toBeDisabled(); // the old token is dropped with the error
    await status(page).getByRole('button', { name: 'try again' }).click();
    await waitAlive(page, 1);
    await fire(page, 'timeout');
    await expect(status(page)).toContainText("couldn't load the verification");
    await nameInput(page).press('Enter');
    await settle(page);
    expect(mock.creates).toHaveLength(0);
  });

  test('an expired token needs a refresh and is never sent', async ({ page }) => {
    await fakeCloudflare(page);
    const mock = await mockPublicRsvp(page);
    await page.goto(SLUG_URL);
    await fillFamilyOf5(page);
    await waitAlive(page, 1);
    await fire(page, 'succeed', 'tok-old');
    await expect(sendButton(page)).toBeEnabled();

    await fire(page, 'expire');
    await expect(status(page)).toContainText('The verification expired');
    await expect(sendButton(page)).toBeDisabled();
    await nameInput(page).press('Enter');
    await settle(page);
    expect(mock.creates).toHaveLength(0);
    // The widget was recreated to get a fresh check.
    expect((await fake(page))?.renders).toBe(2);

    await fire(page, 'succeed', 'tok-new');
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-success')).toBeVisible();
    expect(tokensSent(mock)).toEqual(['tok-new']);
  });

  test('a server captcha failure keeps the input, gets a NEW token and never reuses the old one', async ({ page }) => {
    await fakeCloudflare(page);
    let attempt = 0;
    const mock = await mockPublicRsvp(page, {
      onCreate: async (route) => {
        attempt += 1;
        if (attempt > 1) return false;
        await route.fulfill({
          status: 400,
          json: { isSuccess: false, statusCode: 400, errorCode: 'CAPTCHA_FAILED', message: 'captcha' },
        });
        return true;
      },
    });
    await page.goto(SLUG_URL);
    await fillFamilyOf5(page);
    await waitAlive(page, 1);
    await fire(page, 'succeed', 'tok-A');
    await sendButton(page).click();

    await expect(page.getByTestId('rsvp-submit-error')).toHaveAttribute('data-kind', 'captcha');
    // All typed input survived.
    await expect(nameInput(page)).toHaveValue('Wong Family');
    await expect(phoneInput(page)).toHaveValue('123456789');
    await expect(paxInput(page)).toHaveValue('5');
    await expect(page.getByRole('radio', { name: 'Halal' })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: 'Parking' })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: 'Baby chair' })).toBeChecked();
    // The consumed token is gone: widget recreated, submit gated until a new one.
    await expect.poll(async () => (await fake(page))?.renders).toBe(2);
    await waitAlive(page, 1);
    await expect(sendButton(page)).toBeDisabled();
    await expect(status(page)).toHaveText('Waiting for the verification to finish...');
    await nameInput(page).press('Enter');
    await settle(page);
    expect(mock.creates).toHaveLength(1); // the old token was not resent
    await page.screenshot({ path: process.env.R_EVIDENCE ? `${process.env.R_EVIDENCE}/captcha-failure-kept-input-${test.info().project.name}.png` : undefined, scale: 'device' });

    await fire(page, 'succeed', 'tok-B');
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-success')).toBeVisible();
    expect(tokensSent(mock)).toEqual(['tok-A', 'tok-B']);
    // Same reply, same session id: a retry cannot make a second RSVP.
    expect(mock.creates[1].body.sessionId).toBe(mock.creates[0].body.sessionId);
    expect(mock.creates[1].body).toMatchObject({ guestName: 'Wong Family', noOfPax: 5 });
  });

  test('a double click and a fast Enter make exactly one Create request', async ({ page }) => {
    await fakeCloudflare(page);
    const mock = await mockPublicRsvp(page, { onCreate: slowOk });
    await page.goto(SLUG_URL);
    await fillFamilyOf5(page);
    await waitAlive(page, 1);
    await fire(page, 'succeed', 'tok-once');
    await sendButton(page).dblclick();
    await nameInput(page).press('Enter').catch(() => { /* form may already be swapped */ });
    await expect(page.getByTestId('rsvp-success')).toBeVisible();
    await settle(page);
    expect(mock.creates).toHaveLength(1);
    expect(tokensSent(mock)).toEqual(['tok-once']);
  });

  test('repeated Enter in a field makes exactly one Create request', async ({ page }) => {
    await fakeCloudflare(page);
    const mock = await mockPublicRsvp(page, { onCreate: slowOk });
    await page.goto(SLUG_URL);
    await fillFamilyOf5(page);
    await waitAlive(page, 1);
    await fire(page, 'succeed', 'tok-enter');
    await nameInput(page).press('Enter');
    await nameInput(page).press('Enter');
    await nameInput(page).press('Enter');
    await expect(page.getByTestId('rsvp-success')).toBeVisible();
    await settle(page);
    expect(mock.creates).toHaveLength(1);
  });

  test('a success after a prior unknown failure still sends one fresh token per attempt', async ({ page }) => {
    await fakeCloudflare(page);
    let attempt = 0;
    const mock = await mockPublicRsvp(page, {
      onCreate: async (route) => {
        attempt += 1;
        if (attempt > 1) return false;
        await route.abort('connectionreset');
        return true;
      },
    });
    await page.goto(SLUG_URL);
    await fillFamilyOf5(page);
    await waitAlive(page, 1);
    await fire(page, 'succeed', 'tok-1');
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-submit-error')).toHaveAttribute('data-kind', 'unknown');
    await expect(sendButton(page)).toBeDisabled(); // old token consumed
    await expect.poll(async () => (await fake(page))?.renders).toBe(2);
    await waitAlive(page, 1);
    await fire(page, 'succeed', 'tok-2');
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-success')).toBeVisible();
    expect(tokensSent(mock)).toEqual(['tok-1', 'tok-2']);
  });

  // R-013 (round 4): the token refresh follows each SENT attempt, even one that
  // fails at once (no "Sending" render), and an offline press spends nothing.
  test('an instant server failure still gets a fresh token for the next attempt', async ({ page }) => {
    await fakeCloudflare(page);
    let attempt = 0;
    const mock = await mockPublicRsvp(page, {
      onCreate: async (route) => {
        attempt += 1;
        if (attempt > 1) return false;
        await route.fulfill({ status: 200, json: { isSuccess: false, statusCode: 400, message: 'nope' } });
        return true;
      },
    });
    await page.goto(SLUG_URL);
    await fillFamilyOf5(page);
    await waitAlive(page, 1);
    await fire(page, 'succeed', 'tok-a');
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-submit-error')).toBeVisible();
    await expect.poll(async () => (await fake(page))?.renders).toBe(2);
    await waitAlive(page, 1);
    await fire(page, 'succeed', 'tok-b');
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-success')).toBeVisible();
    expect(tokensSent(mock)).toEqual(['tok-a', 'tok-b']);
  });

  test('an offline press sends nothing and keeps the unspent token for the send after reconnecting', async ({ page, context }) => {
    await fakeCloudflare(page);
    const mock = await mockPublicRsvp(page);
    await page.goto(SLUG_URL);
    await fillFamilyOf5(page);
    await waitAlive(page, 1);
    await fire(page, 'succeed', 'tok-x');
    await context.setOffline(true);
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-submit-error')).toHaveAttribute('data-kind', 'offline');
    expect(mock.creates).toHaveLength(0);
    expect((await fake(page))?.renders).toBe(1); // widget not remounted: nothing was spent
    await context.setOffline(false);
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-success')).toBeVisible();
    expect(tokensSent(mock)).toEqual(['tok-x']);
  });
});

test.describe('A10: designer guest preview', () => {
  test('preview loads no captcha, needs no token and makes no Create request', async ({ page }) => {
    // The host login form is also behind the (fake) Turnstile: let it solve itself.
    await fakeCloudflare(page, { auto: 'login-token' });
    const writes: string[] = [];
    await gotoAuthenticated(page, '/app/events');
    await page.route('**/__mock_api__/**', async (route: Route) => {
      const url = route.request().url();
      const method = route.request().method();
      if (method !== 'GET') writes.push(`${method} ${new URL(url).pathname.replace(/^.*__mock_api__/, '')}`);
      if (/\/event\/GetEventByGuid\//i.test(url) && method === 'GET') {
        return route.fulfill({ status: 200, json: { isSuccess: true, data: MOCK_EVENT } });
      }
      if (/\/question\/GetQuestions\//i.test(url)) {
        return route.fulfill({ status: 200, json: { isSuccess: true, data: PUBLIC_RSVP_QUESTIONS } });
      }
      if (/\/RsvpDesign\/[^/]+\/design$/i.test(url) && method === 'GET') {
        return route.fulfill({
          status: 200,
          json: {
            isSuccess: true,
            data: {
              rsvpDesignId: 1, eventGuid: MOCK_EVENT_GUID, eventId: 1, designerVersion: 4, version: 3,
              isPublished: false, isDraft: true, shareToken: null, lastUpdated: '2026-12-01T10:00:00Z',
              design: {
                blocks: [
                  { id: 'hl1', type: 'headline', title: 'Wong and Tan', subtitle: 'Join us', align: 'center', accent: 'text-white' },
                  { id: 'gd1', type: 'guestDetails', title: 'Your details', showFields: { name: true, phone: true, pax: true, remarks: true } },
                  { id: 'cta1', type: 'cta', ctaLabel: 'Send reply', align: 'center' },
                ],
                theme: { background: { type: 'color', color: '#0f172a', assetUrl: '' }, accentColor: '#f97316', overlayOpacity: 0.3 },
                layout: { width: 393, maxHeight: 0 },
                flowPreset: 'serene',
                previewModes: ['mobile', 'desktop'],
              },
            },
          },
        });
      }
      return route.fallback();
    });
    await page.goto('/app/rsvps/designer-v4');
    await expect(page.getByTestId('save-status')).toBeVisible({ timeout: 20_000 });

    const direct = page.getByRole('button', { name: 'Preview', exact: true });
    if (await direct.isVisible()) await direct.click();
    else {
      await page.getByRole('button', { name: 'More' }).click();
      await page.getByRole('menuitem', { name: 'Preview', exact: true }).click();
    }
    const modal = page.getByTestId('guest-preview');
    await expect(modal).toBeVisible();
    await modal.getByRole('radio', { name: 'Attending' }).check({ force: true });
    await modal.getByLabel('Full name').fill('Preview Guest');
    await modal.getByLabel('Phone number').fill('123456789');
    await modal.getByRole('radio', { name: 'Halal' }).check();
    await modal.getByRole('checkbox', { name: 'Parking' }).check();
    // No captcha UI, no widget, button enabled without any token.
    await expect(modal.getByTestId('rsvp-captcha-status')).toHaveCount(0);
    await expect(modal.getByRole('button', { name: /Send reply/ })).toBeEnabled();
    await modal.getByRole('button', { name: /Send reply/ }).click();
    await expect(modal.getByText('This is how your guests will see it.')).toBeVisible();
    await page.waitForTimeout(500);
    // The script is never even requested on this page: no widget was ever rendered.
    expect((await fake(page))?.renders ?? 0).toBe(0);
    expect(writes.filter((w) => /rsvp\/Create/i.test(w))).toEqual([]);
  });
});
