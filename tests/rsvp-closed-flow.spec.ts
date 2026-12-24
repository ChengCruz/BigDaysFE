/**
 * Public RSVP: closed after the form was opened (A14), a host's leftover login
 * on the same browser, and the anonymous party-size payloads (A13). Mocked.
 *
 * A14 against the real backend still needs a test event whose deadline can be
 * moved; this spec fixes what the browser does with the answers the backend
 * gives (409 RSVP_CLOSED).
 */
import { test, expect, type Page } from '@playwright/test';
import {
  MOCK_EVENT_2_GUID,
  MOCK_EVENT_GUID,
  PUBLIC_RSVP_SLUG,
  mockPublicRsvp,
} from './helpers';

test.use({ deviceScaleFactor: 2 });

const SLUG_URL = `/rsvp/${PUBLIC_RSVP_SLUG}`;
const sendButton = (page: Page) => page.getByRole('button', { name: /Send reply|Sending/ });
const nameInput = (page: Page) => page.getByLabel('Full name');
const phoneInput = (page: Page) => page.getByLabel('Phone number');
const paxInput = (page: Page) => page.getByLabel('Total attending, including you');

async function fillFamilyOf5(page: Page) {
  await page.getByRole('radio', { name: 'Attending' }).check({ force: true });
  await nameInput(page).fill('Wong Family');
  await phoneInput(page).fill('123456789');
  await paxInput(page).fill('5');
  await page.getByRole('radio', { name: 'Halal' }).check();
  await page.getByRole('checkbox', { name: 'Parking' }).check();
  await page.getByRole('checkbox', { name: 'Baby chair' }).check();
}

const closedBody = { isSuccess: false, statusCode: 409, errorCode: 'RSVP_CLOSED', message: 'closed' };

test.describe('A14: the deadline passes after the guest opened the form', () => {
  test('409 RSVP_CLOSED: a closed state, no success, one request, no automatic resend', async ({ page }) => {
    const mock = await mockPublicRsvp(page, {
      onCreate: async (route) => {
        await route.fulfill({ status: 409, json: closedBody });
        return true;
      },
    });
    await page.goto(SLUG_URL);
    // The form was open and valid when the guest started.
    await expect(sendButton(page)).toBeVisible();
    await fillFamilyOf5(page);
    await sendButton(page).click();

    const closed = page.getByTestId('rsvp-closed');
    await expect(closed).toBeVisible();
    await expect(page.getByRole('heading', { name: 'RSVP has closed' })).toBeVisible();
    // The guest is told the typed reply was NOT received, so it is not silently lost.
    await expect(closed).toContainText('before your reply was sent');
    await expect(closed).toContainText('was not received');
    await expect(page.getByTestId('rsvp-success')).toHaveCount(0);
    await expect(page.getByText(/thank you|we('|’)ve received your/i)).toHaveCount(0);
    await expect(sendButton(page)).toHaveCount(0); // nothing left to press

    // No automatic resend: not on a timer, not on focus, not on going back online.
    await page.waitForTimeout(1200);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForTimeout(600);
    expect(mock.creates).toHaveLength(1);
    expect(mock.creates[0].body).toMatchObject({ guestName: 'Wong Family', noOfPax: 5 });
    await page.screenshot({ path: process.env.R_EVIDENCE ? `${process.env.R_EVIDENCE}/closed-after-409-${test.info().project.name}.png` : undefined, scale: 'device' });
  });

  test('an HTTP 200 envelope that says closed is also the closed state', async ({ page }) => {
    const mock = await mockPublicRsvp(page, {
      onCreate: async (route) => {
        await route.fulfill({ status: 200, json: closedBody });
        return true;
      },
    });
    await page.goto(SLUG_URL);
    await fillFamilyOf5(page);
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-closed')).toBeVisible();
    await expect(page.getByTestId('rsvp-success')).toHaveCount(0);
    await page.waitForTimeout(600);
    expect(mock.creates).toHaveLength(1);
  });

  test('a form that was already closed when loaded says so without claiming a lost reply', async ({ page }) => {
    await mockPublicRsvp(page, { isExpired: true });
    await page.goto(SLUG_URL);
    await expect(page.getByTestId('rsvp-closed')).toBeVisible();
    await expect(page.getByTestId('rsvp-closed')).not.toContainText('your reply');
  });
});

test.describe('A14: a host signed in on the same browser', () => {
  test('the public page never calls auth, never goes to /login and posts the slug event', async ({ page }) => {
    // The host's leftover state, with the keys the app really uses.
    await page.addInitScript(
      ({ other }) => {
        localStorage.setItem('has_session', '1');
        localStorage.setItem('eventId', other);
        sessionStorage.setItem('crew_access_token', 'host-or-crew-token-not-real');
        sessionStorage.setItem('crew_event_guid', other);
      },
      { other: MOCK_EVENT_2_GUID }
    );
    const mock = await mockPublicRsvp(page);
    const authCalls: string[] = [];
    page.on('request', (r) => {
      if (/\/User\/|\/Auth\/|refresh|login/i.test(new URL(r.url()).pathname) && /__mock_api__/.test(r.url())) {
        authCalls.push(r.method() + ' ' + r.url());
      }
    });
    await page.goto(SLUG_URL);
    await expect(sendButton(page)).toBeVisible();
    await fillFamilyOf5(page);
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-success')).toBeVisible();

    expect(new URL(page.url()).pathname).toBe(SLUG_URL);
    expect(authCalls).toEqual([]);
    expect(mock.requests.filter((r) => /Refresh|login|\/User\//i.test(r))).toEqual([]);
    expect(mock.creates).toHaveLength(1);
    expect(mock.creates[0].body.eventId).toBe(MOCK_EVENT_GUID);
    expect(mock.creates[0].body.eventId).not.toBe(MOCK_EVENT_2_GUID);
    // A guest request never carries the host's bearer token.
    expect(mock.creates[0].headers['authorization']).toBeUndefined();
    // No other request mentions the host's event.
    expect(mock.requests.filter((r) => r.includes(MOCK_EVENT_2_GUID))).toEqual([]);
  });

  test('a 401 for the host-state guest is still not sent to /login', async ({ page }) => {
    await page.addInitScript(({ other }) => {
      localStorage.setItem('has_session', '1');
      localStorage.setItem('eventId', other);
    }, { other: MOCK_EVENT_2_GUID });
    const mock = await mockPublicRsvp(page, {
      onCreate: async (route) => {
        await route.fulfill({ status: 401, json: { message: 'Unauthorized' } });
        return true;
      },
    });
    await page.goto(SLUG_URL);
    await fillFamilyOf5(page);
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-submit-error')).toBeVisible();
    expect(new URL(page.url()).pathname).toBe(SLUG_URL);
    expect(mock.requests.filter((r) => /Refresh|login/i.test(r))).toEqual([]);
    expect(mock.creates).toHaveLength(1);
  });
});

test.describe('A13: anonymous party size payloads (mocked UI; the real-backend run is a separate step)', () => {
  test('5 guests attending: noOfPax 5 with both required answers', async ({ page }) => {
    const mock = await mockPublicRsvp(page);
    await page.goto(SLUG_URL);
    await fillFamilyOf5(page);
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-success')).toBeVisible();
    expect(mock.creates).toHaveLength(1);
    const b = mock.creates[0].body as { answers: unknown; eventId: string };
    expect(b).toMatchObject({ eventId: MOCK_EVENT_GUID, guestName: 'Wong Family', noOfPax: 5 });
    expect(b.answers).toEqual([
      { questionId: '41', text: 'Halal' },
      { questionId: '42', text: 'Parking, Baby chair' },
    ]);
  });

  test('0 guests (decline): noOfPax 0 and no answers', async ({ page }) => {
    const mock = await mockPublicRsvp(page);
    await page.goto(SLUG_URL);
    await fillFamilyOf5(page); // typed an attending reply first
    await page.getByRole('radio', { name: "Can't attend" }).check({ force: true });
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-success')).toBeVisible();
    expect(mock.creates).toHaveLength(1);
    const b = mock.creates[0].body as { answers: unknown[] };
    expect(b).toMatchObject({ noOfPax: 0, guestName: 'Wong Family' });
    expect(b.answers).toEqual([]);
  });
});
