/**
 * Public RSVP: family reply flow (spec J07, acceptance A01-A12, mocked).
 *
 * One reply covers a whole party: one RSVP, one pax number that includes the
 * person replying, one shared answer per question. Every test runs in a clean
 * ANONYMOUS context (no login, no auth mock) and asserts the exact request
 * body, not just what is on screen.
 *
 * Not covered here: Turnstile (the e2e build has no site key, so the widget and
 * its gate are off), the designer preview mode (a prop with no host yet), and
 * anything against the real backend (A13/A14 need a test event).
 */
import { test, expect, type Page } from '@playwright/test';
import {
  MOCK_EVENT_GUID,
  PUBLIC_RSVP_QUESTIONS,
  PUBLIC_RSVP_SLUG,
  PUBLIC_RSVP_TOKEN,
  mockPublicRsvp,
  type PublicRsvpBlock,
  type PublicRsvpMock,
} from './helpers';

const SLUG_URL = `/rsvp/${PUBLIC_RSVP_SLUG}`;
const TOKEN_URL = `/rsvp/submit/${PUBLIC_RSVP_TOKEN}?event=${MOCK_EVENT_GUID}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── Small page helpers ────────────────────────────────────────────────────────

const attendingRadio = (page: Page) => page.getByRole('radio', { name: 'Attending' });
const declinedRadio = (page: Page) => page.getByRole('radio', { name: "Can't attend" });
const paxInput = (page: Page) => page.getByLabel('Total attending, including you');
const nameInput = (page: Page) => page.getByLabel('Full name');
const phoneInput = (page: Page) => page.getByLabel('Phone number');
const sendButton = (page: Page) => page.getByRole('button', { name: /Send reply|Sending/ });

async function chooseAttending(page: Page) {
  await attendingRadio(page).check({ force: true });
}
async function chooseDeclined(page: Page) {
  await declinedRadio(page).check({ force: true });
}
async function fillIdentity(page: Page, name = 'Wong Family', phone = '123456789') {
  await nameInput(page).fill(name);
  await phoneInput(page).fill(phone);
}
async function answerRequired(page: Page) {
  await page.getByRole('radio', { name: 'Halal' }).check();
  await page.getByRole('checkbox', { name: 'Parking' }).check();
  await page.getByRole('checkbox', { name: 'Baby chair' }).check();
}
/** A complete, valid attending reply for 5 people. */
async function fillFamilyOf5(page: Page) {
  await chooseAttending(page);
  await fillIdentity(page);
  await paxInput(page).fill('5');
  await answerRequired(page);
}

const REQUIRED_ANSWERS = [
  { questionId: '41', text: 'Halal' },
  { questionId: '42', text: 'Parking, Baby chair' },
];

/** Waits long enough for an erroneous second request to show up. */
async function settle(page: Page) {
  await page.waitForTimeout(600);
}

function ok(mock: PublicRsvpMock, n: number) {
  expect(mock.creates, `POST count`).toHaveLength(n);
}

// ── A01: loading and link states ──────────────────────────────────────────────

test.describe('A01: anonymous guest opens the link', () => {
  test('a valid slug renders the form without any login redirect', async ({ page }) => {
    const mock = await mockPublicRsvp(page);
    await page.goto(SLUG_URL);
    await expect(page.getByText('Wong and Tan')).toBeVisible();
    await expect(page.getByRole('radiogroup', { name: 'Will you be joining us?' })).toBeVisible();
    expect(page.url()).not.toContain('/login');
    expect(mock.requests.some((r) => /Refresh/i.test(r))).toBe(false);
  });

  test('an unknown slug says to ask the host for a new link', async ({ page }) => {
    await mockPublicRsvp(page);
    await page.goto('/rsvp/no-such-wedding');
    await expect(page.getByTestId('rsvp-invalid')).toContainText('ask the host for a new link');
    expect(page.url()).not.toContain('/login');
  });

  test('a closed RSVP shows "RSVP has closed" and no form', async ({ page }) => {
    await mockPublicRsvp(page, { isExpired: true });
    await page.goto(SLUG_URL);
    await expect(page.getByRole('heading', { name: 'RSVP has closed' })).toBeVisible();
    await expect(page.getByRole('radio')).toHaveCount(0);
  });

  test('a load that fails offers Retry and then recovers', async ({ page }) => {
    test.setTimeout(45_000);
    let healthy = false;
    await mockPublicRsvp(page);
    // Layer a failing slug read on top (later routes win), until "the network is back".
    await page.route('**/event/eventRsvp/slug/**', (route) =>
      healthy ? route.fallback() : route.abort('connectionreset')
    );
    await page.goto(SLUG_URL);
    await expect(page.getByTestId('rsvp-load-error')).toBeVisible({ timeout: 20_000 });
    healthy = true;
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByText('Wong and Tan')).toBeVisible();
  });
});

// ── A02: attendance is an explicit choice ─────────────────────────────────────

test('A02: submitting with no attendance choice is blocked, focuses it, sends nothing', async ({ page }) => {
  const mock = await mockPublicRsvp(page);
  await page.goto(SLUG_URL);
  await fillIdentity(page);

  // Nothing is chosen for the guest, and no pax or party questions are offered yet.
  await expect(attendingRadio(page)).not.toBeChecked();
  await expect(declinedRadio(page)).not.toBeChecked();
  await expect(paxInput(page)).toHaveCount(0);

  await sendButton(page).click();
  await expect(page.getByTestId('rsvp-error-attendance')).toContainText('choose whether you can attend');
  await expect(page.getByRole('radiogroup', { name: 'Will you be joining us?' })).toBeFocused();
  await expect(page.getByTestId('rsvp-error-summary')).toContainText('1 thing needs your attention');
  await settle(page);
  ok(mock, 0);
});

test('A02: exactly one attendance control, below the headline, when the design has none', async ({ page }) => {
  await mockPublicRsvp(page);
  await page.goto(SLUG_URL);
  await expect(page.getByRole('radiogroup')).toHaveCount(1);
  const headline = await page.getByText('Wong and Tan').boundingBox();
  const group = await page.getByRole('radiogroup').boundingBox();
  expect(group!.y).toBeGreaterThan(headline!.y);
});

test('A02: a design with its own attendance block uses it and shows one control', async ({ page }) => {
  const blocks: PublicRsvpBlock[] = [
    { id: 'hl1', type: 'headline', title: 'Wong and Tan', align: 'center', accent: 'text-white' },
    { id: 'att1', type: 'attendance', title: 'Can you make it?', subtitle: 'Please let us know' },
    { id: 'att2', type: 'attendance', title: 'Duplicate attendance' },
    { id: 'gd1', type: 'guestDetails', title: 'Your details', showFields: { name: true, phone: true, pax: true, remarks: true } },
    { id: 'gd2', type: 'guestDetails', title: 'Duplicate details' },
    { id: 'cta1', type: 'cta', ctaLabel: 'Send reply', align: 'center' },
  ];
  await mockPublicRsvp(page, { blocks });
  await page.goto(SLUG_URL);
  await expect(page.getByRole('radiogroup')).toHaveCount(1);
  await expect(page.getByRole('radiogroup', { name: 'Can you make it?' })).toBeVisible();
  await expect(page.getByText('Duplicate attendance')).toHaveCount(0);
  await expect(nameInput(page)).toHaveCount(1);
});

// ── A03: a family of five ─────────────────────────────────────────────────────

test('A03: family of 5 sends one request with pax 5 and each answer once', async ({ page }) => {
  const mock = await mockPublicRsvp(page);
  await page.goto(SLUG_URL);

  await chooseAttending(page);
  // Default is a visible 1, then the representative changes it to 5.
  await expect(paxInput(page)).toHaveValue('1');
  await expect(page.getByText('One reply covers your entire party')).toBeVisible();
  await fillIdentity(page);
  await paxInput(page).fill('5');
  await answerRequired(page);

  // Each question is asked once (no duplicate from a legacy block).
  await expect(page.getByText('Dietary preference')).toHaveCount(1);
  await expect(page.getByText('Transport needs')).toHaveCount(1);

  await sendButton(page).click();
  await expect(page.getByTestId('rsvp-success')).toContainText(
    "Thank you, Wong Family! We've recorded 5 guests, including you."
  );

  ok(mock, 1);
  const { body, headers } = mock.creates[0];
  expect(body).toMatchObject({
    eventId: MOCK_EVENT_GUID,
    guestName: 'Wong Family',
    createdBy: 'Wong Family',
    noOfPax: 5,
    phoneNo: '60123456789',
    remarks: '',
  });
  expect(body.sessionId).toMatch(UUID);
  expect(body.answers).toEqual(REQUIRED_ANSWERS);
  expect('consentSensitiveData' in body).toBe(false);
  // No Turnstile configured in the e2e build, so no header.
  expect(headers['cf-turnstile-response']).toBeUndefined();
});

test('A03: the stepper moves by one and disables at the bounds', async ({ page }) => {
  await mockPublicRsvp(page);
  await page.goto(SLUG_URL);
  await chooseAttending(page);

  const less = page.getByRole('button', { name: 'Fewer guests' });
  const more = page.getByRole('button', { name: 'More guests' });
  await expect(less).toBeDisabled(); // at 1
  await more.click();
  await expect(paxInput(page)).toHaveValue('2');
  await expect(less).toBeEnabled();
  await paxInput(page).fill('99');
  await expect(more).toBeDisabled();
  await less.click();
  await expect(paxInput(page)).toHaveValue('98');
});

// ── A04: pax validation ───────────────────────────────────────────────────────

test('A04: invalid party sizes are blocked, never sent and never read as a decline', async ({ page }) => {
  const mock = await mockPublicRsvp(page);
  await page.goto(SLUG_URL);
  await chooseAttending(page);
  await fillIdentity(page);
  await answerRequired(page);

  for (const bad of ['', ' ', '0', '-1', '1.5', '1e1', '100', '2a3']) {
    await paxInput(page).fill(bad);
    await sendButton(page).click();
    // 0 while "attending" gets its own message (never read as a decline); the rest the range.
    await expect(page.getByTestId('rsvp-error-noOfPax'), `value ${JSON.stringify(bad)}`).toHaveText(
      bad === '0' ? 'You chose attending, so enter at least 1 guest' : 'Enter 1-99 guests',
    );
    await expect(paxInput(page)).toBeFocused();
    await expect(paxInput(page)).toHaveAttribute('aria-invalid', 'true');
    // The text is kept exactly as typed, never cleaned into another number.
    await expect(paxInput(page)).toHaveValue(bad);
  }
  await settle(page);
  ok(mock, 0);
  await expect(attendingRadio(page)).toBeChecked(); // still attending, not declined

  // The upper bound goes through.
  await paxInput(page).fill('99');
  await sendButton(page).click();
  await expect(page.getByTestId('rsvp-success')).toContainText('99 guests');
  ok(mock, 1);
  expect(mock.creates[0].body.noOfPax).toBe(99);
});

test('A04: a party of 1 is sent as 1 and reads "1 guest"', async ({ page }) => {
  const mock = await mockPublicRsvp(page);
  await page.goto(SLUG_URL);
  await chooseAttending(page);
  await fillIdentity(page, 'Lim');
  await answerRequired(page);
  await sendButton(page).click();
  await expect(page.getByTestId('rsvp-success')).toContainText("Thank you, Lim! We've recorded 1 guest, including you.");
  expect(mock.creates[0].body.noOfPax).toBe(1);
});

// ── A05 / A06: declining and switching branch ────────────────────────────────

test('A05: declining after filling the party sends 0 and no answers, with the decline copy', async ({ page }) => {
  const mock = await mockPublicRsvp(page);
  await page.goto(SLUG_URL);
  await fillFamilyOf5(page);

  await chooseDeclined(page);
  // The party fields and questions are gone, so required answers can't block a decline.
  await expect(paxInput(page)).toHaveCount(0);
  await expect(page.getByText('Dietary preference')).toHaveCount(0);

  await sendButton(page).click();
  await expect(page.getByTestId('rsvp-success')).toContainText('Thank you for letting us know. ');
  await expect(page.getByTestId('rsvp-success')).toContainText("We'll miss you.");
  await expect(page.getByText('See you soon')).toHaveCount(0);

  ok(mock, 1);
  expect(mock.creates[0].body).toMatchObject({ noOfPax: 0, guestName: 'Wong Family', phoneNo: '60123456789' });
  expect(mock.creates[0].body.answers).toEqual([]);
});

test('A05: a decline keeps the optional message and its consent', async ({ page }) => {
  const mock = await mockPublicRsvp(page);
  await page.goto(SLUG_URL);
  await chooseDeclined(page);
  await fillIdentity(page, 'Tan Family');
  await page.getByLabel('Remarks').fill('Sorry, we are travelling');
  await page.getByRole('checkbox', { name: /I consent/ }).check();
  await sendButton(page).click();
  await expect(page.getByTestId('rsvp-success')).toBeVisible();
  expect(mock.creates[0].body).toMatchObject({
    noOfPax: 0,
    remarks: 'Sorry, we are travelling',
    consentSensitiveData: true,
  });
});

test('A06: attending, then declined, then attending restores pax and answers', async ({ page }) => {
  const mock = await mockPublicRsvp(page);
  await page.goto(SLUG_URL);
  await chooseAttending(page);
  await fillIdentity(page);
  await paxInput(page).fill('4');
  await page.getByRole('radio', { name: 'Vegetarian' }).check();

  // Leave a required question empty so an error exists, then switch away.
  await sendButton(page).click();
  await expect(page.getByTestId('rsvp-error-42')).toBeVisible();
  await chooseDeclined(page);
  await expect(page.getByTestId('rsvp-error-42')).toHaveCount(0);
  await expect(page.getByTestId('rsvp-error-summary')).toHaveCount(0);
  await expect(nameInput(page)).toHaveValue('Wong Family'); // identity kept

  await chooseAttending(page);
  await expect(paxInput(page)).toHaveValue('4');
  await expect(page.getByRole('radio', { name: 'Vegetarian' })).toBeChecked();
  await expect(page.getByText('Dietary preference')).toHaveCount(1);
  await expect(page.getByTestId('rsvp-error-42')).toHaveCount(0); // stale error not carried back

  // Re-validated: the still-empty required question blocks again.
  await sendButton(page).click();
  await expect(page.getByTestId('rsvp-error-42')).toBeVisible();
  await page.getByRole('checkbox', { name: 'Shuttle' }).check();
  await sendButton(page).click();
  await expect(page.getByTestId('rsvp-success')).toContainText('4 guests');
  ok(mock, 1);
  expect(mock.creates[0].body.noOfPax).toBe(4);
  expect(mock.creates[0].body.answers).toEqual([
    { questionId: '41', text: 'Vegetarian' },
    { questionId: '42', text: 'Shuttle' },
  ]);
});

// ── A07: question rules ───────────────────────────────────────────────────────

test('A07: required multi-select, bad email and a numeric 0', async ({ page }) => {
  const mock = await mockPublicRsvp(page);
  await page.goto(SLUG_URL);
  await chooseAttending(page);
  await fillIdentity(page);
  await page.getByRole('radio', { name: 'Halal' }).check();
  await page.getByLabel('Contact email').fill('not-an-email');
  await page.getByLabel('Kids under 12').fill('0');

  await sendButton(page).click();
  await expect(page.getByTestId('rsvp-error-42')).toHaveText('Transport needs is required');
  await expect(page.getByTestId('rsvp-error-43')).toHaveText('Contact email must be a valid email address');
  await expect(page.getByTestId('rsvp-error-44')).toHaveCount(0); // 0 is a real answer
  await expect(page.getByTestId('rsvp-error-summary')).toContainText('2 things need your attention');
  ok(mock, 0);

  // Fixing one clears only that one.
  await page.getByRole('checkbox', { name: 'Parking' }).check();
  await expect(page.getByTestId('rsvp-error-42')).toHaveCount(0);
  await expect(page.getByTestId('rsvp-error-43')).toBeVisible();
  await expect(page.getByTestId('rsvp-error-summary')).toContainText('1 thing needs your attention');

  await page.getByLabel('Contact email').fill('wong@example.com');
  await sendButton(page).click();
  await expect(page.getByTestId('rsvp-success')).toBeVisible();
  expect(mock.creates[0].body.answers).toEqual([
    { questionId: '41', text: 'Halal' },
    { questionId: '42', text: 'Parking' },
    { questionId: '43', text: 'wong@example.com' },
    { questionId: '44', text: '0' },
  ]);
});

test('A07: empty optional answers are not sent', async ({ page }) => {
  const mock = await mockPublicRsvp(page);
  await page.goto(SLUG_URL);
  await chooseAttending(page);
  await fillIdentity(page);
  await answerRequired(page);
  await page.getByLabel('Contact email').fill('a@b.co');
  await page.getByLabel('Contact email').fill(''); // typed then cleared
  await sendButton(page).click();
  await expect(page.getByTestId('rsvp-success')).toBeVisible();
  expect(mock.creates[0].body.answers).toEqual(REQUIRED_ANSWERS);
});

// ── A08: error count, focus, scroll ───────────────────────────────────────────

test('A08: errors are counted, the first one is focused and in view, values survive', async ({ page }) => {
  const mock = await mockPublicRsvp(page);
  await page.goto(SLUG_URL);
  await chooseAttending(page);
  await paxInput(page).fill('3'); // valid; everything else is missing

  await sendButton(page).click();
  await expect(page.getByTestId('rsvp-error-summary')).toContainText('4 things need your attention');
  await expect(nameInput(page)).toBeFocused();
  await expect(nameInput(page)).toHaveAttribute('aria-invalid', 'true');
  await expect(nameInput(page)).toHaveAttribute('aria-describedby', 'rsvp-e-guestName');
  await expect(page.locator('#rsvp-e-guestName')).toHaveText('Name is required');

  const viewport = page.viewportSize()!;
  const box = (await nameInput(page).boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);

  await nameInput(page).fill('Wong Family');
  await expect(page.getByTestId('rsvp-error-summary')).toContainText('3 things need your attention');
  await expect(paxInput(page)).toHaveValue('3'); // other values are kept

  await sendButton(page).click();
  await expect(phoneInput(page)).toBeFocused(); // next error in page order
  ok(mock, 0);
});

// ── A09: remarks consent ──────────────────────────────────────────────────────

test('A09: remarks need consent, and clearing the remarks clears the consent', async ({ page }) => {
  const mock = await mockPublicRsvp(page);
  await page.goto(SLUG_URL);
  await chooseAttending(page);
  await fillIdentity(page);
  await answerRequired(page);

  await expect(page.getByRole('checkbox', { name: /I consent/ })).toHaveCount(0); // none until there is text
  await page.getByLabel('Remarks').fill('No peanuts please');
  await sendButton(page).click();
  await expect(page.getByTestId('rsvp-error-consentSensitiveData')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /I consent/ })).toHaveAttribute('aria-invalid', 'true');
  ok(mock, 0);

  // Tick, then clear the remarks: the tick must not outlive the text.
  await page.getByRole('checkbox', { name: /I consent/ }).check();
  await page.getByLabel('Remarks').fill('');
  await expect(page.getByRole('checkbox', { name: /I consent/ })).toHaveCount(0);
  await sendButton(page).click();
  await expect(page.getByTestId('rsvp-success')).toBeVisible();
  ok(mock, 1);
  expect(mock.creates[0].body.remarks).toBe('');
  expect('consentSensitiveData' in mock.creates[0].body).toBe(false);
});

test('A09: with consent ticked the remarks go out with consent true', async ({ page }) => {
  const mock = await mockPublicRsvp(page);
  await page.goto(SLUG_URL);
  await chooseAttending(page);
  await fillIdentity(page);
  await answerRequired(page);
  await page.getByLabel('Remarks').fill('No peanuts please');
  await page.getByRole('checkbox', { name: /I consent/ }).check();
  await sendButton(page).click();
  await expect(page.getByTestId('rsvp-success')).toBeVisible();
  expect(mock.creates[0].body).toMatchObject({ remarks: 'No peanuts please', consentSensitiveData: true });
});

// ── A11 / A14: failures are never a success, and never retried for the guest ──

test.describe('A11: the outcome of a send', () => {
  test('a business failure inside HTTP 200 is not a success, keeps the form, and retry reuses the session id', async ({ page }) => {
    let attempt = 0;
    const mock = await mockPublicRsvp(page, {
      onCreate: async (route) => {
        attempt += 1;
        if (attempt > 1) return false; // second try succeeds
        await route.fulfill({
          status: 200,
          json: { isSuccess: false, statusCode: 422, message: 'Rejected', data: null },
        });
        return true;
      },
    });
    await page.goto(SLUG_URL);
    await fillFamilyOf5(page);
    await sendButton(page).click();

    await expect(page.getByTestId('rsvp-submit-error')).toHaveAttribute('data-kind', 'failed');
    await expect(page.getByTestId('rsvp-submit-error')).toContainText('please try again');
    await expect(page.getByTestId('rsvp-success')).toHaveCount(0);
    await settle(page);
    ok(mock, 1); // no automatic retry
    await expect(paxInput(page)).toHaveValue('5'); // input kept
    await expect(page.getByRole('checkbox', { name: 'Parking' })).toBeChecked();

    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-success')).toBeVisible();
    ok(mock, 2);
    expect(mock.creates[1].body.sessionId).toBe(mock.creates[0].body.sessionId);
    expect(mock.creates[0].body.sessionId).toMatch(UUID);
  });

  test('HTTP 409 RSVP_CLOSED shows the closed state, not a success', async ({ page }) => {
    const mock = await mockPublicRsvp(page, {
      onCreate: async (route) => {
        await route.fulfill({
          status: 409,
          json: { isSuccess: false, statusCode: 409, errorCode: 'RSVP_CLOSED', message: 'closed' },
        });
        return true;
      },
    });
    await page.goto(SLUG_URL);
    await fillFamilyOf5(page);
    await sendButton(page).click();
    await expect(page.getByRole('heading', { name: 'RSVP has closed' })).toBeVisible();
    await expect(page.getByText('contact the host', { exact: false })).toBeVisible();
    await expect(page.getByTestId('rsvp-success')).toHaveCount(0);
    await settle(page);
    ok(mock, 1);
  });

  test('HTTP 400 CAPTCHA_FAILED tells the guest to try again and allows it', async ({ page }) => {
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
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-submit-error')).toHaveAttribute('data-kind', 'captcha');
    await expect(page.getByTestId('rsvp-success')).toHaveCount(0);
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-success')).toBeVisible();
    ok(mock, 2);
  });

  test('a model-validation 400 is reported as a validation problem', async ({ page }) => {
    await mockPublicRsvp(page, {
      onCreate: async (route) => {
        await route.fulfill({ status: 400, json: { title: 'One or more validation errors occurred.' } });
        return true;
      },
    });
    await page.goto(SLUG_URL);
    await fillFamilyOf5(page);
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-submit-error')).toHaveAttribute('data-kind', 'validation');
  });

  test('a dropped connection is "unknown": no success, no auto retry, careful wording', async ({ page }) => {
    const mock = await mockPublicRsvp(page, {
      onCreate: async (route) => {
        await route.abort('connectionreset');
        return true;
      },
    });
    await page.goto(SLUG_URL);
    await fillFamilyOf5(page);
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-submit-error')).toHaveAttribute('data-kind', 'unknown');
    await expect(page.getByTestId('rsvp-submit-error')).toContainText(
      "We couldn't confirm your reply was received. Please check with the host before sending again."
    );
    await expect(page.getByTestId('rsvp-success')).toHaveCount(0);
    await settle(page);
    ok(mock, 1);
  });

  test('after an unknown outcome a later refusal is still not claimed as a plain failure', async ({ page }) => {
    let attempt = 0;
    await mockPublicRsvp(page, {
      onCreate: async (route) => {
        attempt += 1;
        if (attempt === 1) await route.abort('connectionreset');
        else await route.fulfill({ status: 500, json: { message: 'duplicate' } });
        return true;
      },
    });
    await page.goto(SLUG_URL);
    await fillFamilyOf5(page);
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-submit-error')).toHaveAttribute('data-kind', 'unknown');
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-submit-error')).toContainText('contact the host');
    await expect(page.getByTestId('rsvp-submit-error')).toHaveAttribute('data-kind', 'unknown');
  });

  // R-003: HTTP 200 without a positive receipt is "unknown", never a success.
  const NOT_A_RECEIPT: [string, (sid: string) => { json?: unknown; body?: string; contentType?: string }][] = [
    ['an empty object', () => ({ json: {} })],
    ['an array', () => ({ json: [] })],
    ['an object with only an errorCode', () => ({ json: { errorCode: 'SOMETHING' } })],
    ['a success envelope for another session id', () => ({ json: { isSuccess: true, statusCode: 200, data: '00000000-0000-4000-8000-000000000000' } })],
    ['a success envelope with no receipt', () => ({ json: { isSuccess: true, statusCode: 200 } })],
    ['an HTML page', () => ({ body: '<html><body>Gateway ok</body></html>', contentType: 'text/html' })],
  ];
  for (const [label, make] of NOT_A_RECEIPT) {
    test(`R-003: HTTP 200 with ${label} is unknown: no success, input kept, no auto retry`, async ({ page }) => {
      const mock = await mockPublicRsvp(page, {
        onCreate: async (route, captured) => {
          const r = make(String(captured.body.sessionId));
          await route.fulfill(
            r.json !== undefined
              ? { status: 200, json: r.json }
              : { status: 200, contentType: r.contentType, body: r.body },
          );
          return true;
        },
      });
      await page.goto(SLUG_URL);
      await fillFamilyOf5(page);
      await sendButton(page).click();
      await expect(page.getByTestId('rsvp-submit-error')).toHaveAttribute('data-kind', 'unknown');
      await expect(page.getByTestId('rsvp-success')).toHaveCount(0);
      await settle(page);
      ok(mock, 1);
      await expect(paxInput(page)).toHaveValue('5');
    });
  }

  test('R-003: the receipt may differ in letter case from the id that was sent (normal path)', async ({ page }) => {
    const mock = await mockPublicRsvp(page, {
      onCreate: async (route, captured) => {
        await route.fulfill({
          status: 200,
          json: { isSuccess: true, statusCode: 200, data: String(captured.body.sessionId).toUpperCase() },
        });
        return true;
      },
    });
    await page.goto(SLUG_URL);
    await fillFamilyOf5(page);
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-success')).toBeVisible();
    ok(mock, 1);
  });

  // R-013: an earlier unknown outcome is never turned into "not received".
  test('R-013: offline, then back online and retry, sends the same session id and succeeds', async ({ page }) => {
    let attempt = 0;
    const mock = await mockPublicRsvp(page, {
      onCreate: async (route) => {
        attempt += 1;
        if (attempt === 1) {
          await route.abort('internetdisconnected');
          return true;
        }
        return false;
      },
    });
    await page.goto(SLUG_URL);
    await fillFamilyOf5(page);
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-submit-error')).toHaveAttribute('data-kind', 'unknown');
    await settle(page);
    ok(mock, 1); // no automatic retry
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-success')).toBeVisible();
    ok(mock, 2);
    expect(mock.creates[1].body.sessionId).toBe(mock.creates[0].body.sessionId);
  });

  test('R-013: a request that never answers ends as unknown, not an endless Sending...', async ({ page }) => {
    test.setTimeout(90_000);
    const mock = await mockPublicRsvp(page, {
      onCreate: async () => true, // neither fulfilled nor aborted: the connection just hangs
    });
    await page.goto(SLUG_URL);
    await fillFamilyOf5(page);
    await sendButton(page).click();
    await expect(page.getByRole('button', { name: 'Sending...' })).toBeDisabled();
    await expect(page.getByTestId('rsvp-submit-error')).toHaveAttribute('data-kind', 'unknown', { timeout: 40_000 });
    await expect(page.getByTestId('rsvp-success')).toHaveCount(0);
    await expect(sendButton(page)).toBeEnabled();
    ok(mock, 1);
    await expect(paxInput(page)).toHaveValue('5');
  });

  test('R-013: unknown first, then a 409 after the deadline: the earlier reply may have arrived', async ({ page }) => {
    let attempt = 0;
    const mock = await mockPublicRsvp(page, {
      onCreate: async (route) => {
        attempt += 1;
        if (attempt === 1) {
          await route.abort('connectionreset');
        } else {
          await route.fulfill({
            status: 409,
            json: { isSuccess: false, statusCode: 409, errorCode: 'RSVP_CLOSED', message: 'closed' },
          });
        }
        return true;
      },
    });
    await page.goto(SLUG_URL);
    await fillFamilyOf5(page);
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-submit-error')).toHaveAttribute('data-kind', 'unknown');
    await sendButton(page).click();
    const err = page.getByTestId('rsvp-submit-error');
    await expect(err).toHaveAttribute('data-kind', 'unknown');
    await expect(err).toContainText('may have arrived');
    await expect(err).toContainText('contact the host');
    // Never claims the reply was not received, and never shows the plain closed screen or a success.
    await expect(page.getByTestId('rsvp-closed')).toHaveCount(0);
    await expect(page.getByText('so it was not received')).toHaveCount(0);
    await expect(page.getByTestId('rsvp-success')).toHaveCount(0);
    await settle(page);
    ok(mock, 2); // no automatic retry
  });

  test('a 401 on the public submit does not send the guest to /login', async ({ page }) => {
    const mock = await mockPublicRsvp(page, {
      onCreate: async (route) => {
        await route.fulfill({ status: 401, json: { message: 'Unauthorized' } });
        return true;
      },
    });
    await page.goto(SLUG_URL);
    await fillFamilyOf5(page);
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-submit-error')).toHaveAttribute('data-kind', 'failed');
    await settle(page);
    expect(page.url()).toContain(SLUG_URL);
    expect(mock.requests.some((r) => /Refresh/i.test(r))).toBe(false);
    ok(mock, 1);
  });

  test('a double click makes one request and the button reads "Sending..."', async ({ page }) => {
    const mock = await mockPublicRsvp(page, {
      onCreate: async (route, captured) => {
        await new Promise((r) => setTimeout(r, 700));
        await route.fulfill({
          status: 200,
          json: { isSuccess: true, statusCode: 200, data: captured.body.sessionId },
        });
        return true;
      },
    });
    await page.goto(SLUG_URL);
    await fillFamilyOf5(page);
    await sendButton(page).dblclick();
    await expect(page.getByRole('button', { name: 'Sending...' })).toBeDisabled();
    await expect(page.getByTestId('rsvp-success')).toBeVisible();
    await settle(page);
    ok(mock, 1);
  });

  test('repeated Enter in a field makes one request', async ({ page }) => {
    const mock = await mockPublicRsvp(page, {
      onCreate: async (route, captured) => {
        await new Promise((r) => setTimeout(r, 700));
        await route.fulfill({
          status: 200,
          json: { isSuccess: true, statusCode: 200, data: captured.body.sessionId },
        });
        return true;
      },
    });
    await page.goto(SLUG_URL);
    await fillFamilyOf5(page);
    await nameInput(page).press('Enter');
    await nameInput(page).press('Enter');
    await nameInput(page).press('Enter');
    await expect(page.getByTestId('rsvp-success')).toBeVisible();
    await settle(page);
    ok(mock, 1);
  });
});

// ── Success screen: read-only way back ───────────────────────────────────────

test('success: "View invitation" shows the invitation with no way to submit again', async ({ page }) => {
  const mock = await mockPublicRsvp(page);
  await page.goto(SLUG_URL);
  await fillFamilyOf5(page);
  await sendButton(page).click();
  await expect(page.getByTestId('rsvp-success')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Back to RSVP page' })).toHaveCount(0);

  await page.getByRole('button', { name: 'View invitation' }).click();
  await expect(page.getByText('Wong and Tan')).toBeVisible();
  await expect(page.getByTestId('rsvp-replied-note')).toContainText("You've already replied");
  await expect(page.getByRole('radio')).toHaveCount(0);
  await expect(page.getByRole('textbox')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Send reply|Submit/ })).toHaveCount(0);
  await settle(page);
  ok(mock, 1);
});

// ── Legacy and edge designs ──────────────────────────────────────────────────

test.describe('legacy designs', () => {
  test('a design without a pax field sends 1 when attending, shown as "1 guest"', async ({ page }) => {
    const blocks: PublicRsvpBlock[] = [
      { id: 'hl1', type: 'headline', title: 'Wong and Tan', align: 'center', accent: 'text-white' },
      { id: 'gd1', type: 'guestDetails', title: 'Your details', showFields: { name: true, phone: false, pax: false, remarks: false } },
      { id: 'cta1', type: 'cta', ctaLabel: 'Send reply', align: 'center' },
    ];
    const mock = await mockPublicRsvp(page, { blocks, questions: [] });
    await page.goto(SLUG_URL);
    await chooseAttending(page);
    await expect(page.getByTestId('rsvp-pax-fixed')).toHaveText('Attending: 1 guest');
    await expect(paxInput(page)).toHaveCount(0);
    // A hidden phone field must not block the guest.
    await nameInput(page).fill('Lim');
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-success')).toContainText('1 guest');
    expect(mock.creates[0].body).toMatchObject({ noOfPax: 1, phoneNo: '' });
  });

  test('a legacy standalone question renders once at its place and is sent once', async ({ page }) => {
    const blocks: PublicRsvpBlock[] = [
      { id: 'hl1', type: 'headline', title: 'Wong and Tan', align: 'center', accent: 'text-white' },
      { id: 'gd1', type: 'guestDetails', title: 'Your details', showFields: { name: true, phone: true, pax: true, remarks: true } },
      { id: 'ff1', type: 'formField', label: 'Meal choice', questionId: '41', required: true, width: 100 },
      { id: 'ff2', type: 'formField', label: 'Meal choice again', questionId: '41', required: true, width: 100 },
      { id: 'cta1', type: 'cta', ctaLabel: 'Send reply', align: 'center' },
    ];
    const mock = await mockPublicRsvp(page, { blocks });
    await page.goto(SLUG_URL);
    await chooseAttending(page);
    await fillIdentity(page);

    await expect(page.getByRole('radiogroup', { name: 'Meal choice' })).toHaveCount(1);
    await expect(page.getByText('Dietary preference')).toHaveCount(0); // not asked a second time
    await expect(page.getByText('Meal choice again')).toHaveCount(0);

    await page.getByRole('checkbox', { name: 'Shuttle' }).check();
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-error-41')).toBeVisible(); // required, from the block
    await page.getByRole('radio', { name: 'Halal' }).check();
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-success')).toBeVisible();
    expect(mock.creates[0].body.answers).toEqual([
      { questionId: '41', text: 'Halal' },
      { questionId: '42', text: 'Shuttle' },
    ]);
  });

  test('a country code is never sent twice, even for a pasted +60 number', async ({ page }) => {
    const mock = await mockPublicRsvp(page);
    await page.goto(SLUG_URL);
    await chooseAttending(page);
    await nameInput(page).fill('Wong Family');
    await phoneInput(page).fill('+60 12-345 6789');
    await expect(phoneInput(page)).toHaveValue('123456789');
    await answerRequired(page);
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-success')).toBeVisible();
    expect(mock.creates[0].body.phoneNo).toBe('60123456789');
  });
});

// ── A12: the token page behaves like the slug page ───────────────────────────

test.describe('A12: token page', () => {
  test('retries a token lookup after a temporary server error', async ({ page }) => {
    test.setTimeout(45_000);
    await mockPublicRsvp(page, { tokenDesign: true });
    let unavailable = true;
    await page.route('**/RsvpDesign/share/**', (route) =>
      unavailable ? route.fulfill({ status: 503, json: { message: 'Unavailable' } }) : route.fallback(),
    );

    await page.goto(TOKEN_URL);
    await expect(page.getByTestId('rsvp-load-error')).toBeVisible({ timeout: 20_000 });
    unavailable = false;
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByRole('radiogroup', { name: 'Will you be joining us?' })).toBeVisible();
  });

  test('uses the same flow, and never asks hidden questions', async ({ page }) => {
    const mock = await mockPublicRsvp(page, {
      tokenDesign: true,
      questions: [
        ...PUBLIC_RSVP_QUESTIONS,
        { questionId: 45, text: 'Secret hidden question', type: 0, isRequired: true, order: 5, isActive: false },
      ],
    });
    await page.goto(TOKEN_URL);
    await expect(page.getByRole('radiogroup', { name: 'Will you be joining us?' })).toBeVisible();
    await chooseAttending(page);
    await expect(page.getByText('Secret hidden question')).toHaveCount(0);

    await fillIdentity(page);
    await paxInput(page).fill('3');
    await answerRequired(page);
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-success')).toContainText("We've recorded 3 guests, including you.");
    ok(mock, 1);
    expect(mock.creates[0].body).toMatchObject({ eventId: MOCK_EVENT_GUID, noOfPax: 3 });
    expect(mock.creates[0].body.sessionId).toMatch(UUID);
    expect(mock.creates[0].body.answers).toEqual(REQUIRED_ANSWERS); // no answer for 45
  });

  test('declines and blocks an unset choice exactly like the slug page', async ({ page }) => {
    const mock = await mockPublicRsvp(page, { tokenDesign: true });
    await page.goto(TOKEN_URL);
    await fillIdentity(page);
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-error-attendance')).toBeVisible();
    ok(mock, 0);
    await chooseDeclined(page);
    await sendButton(page).click();
    await expect(page.getByTestId('rsvp-success')).toContainText("We'll miss you.");
    expect(mock.creates[0].body.noOfPax).toBe(0);
    expect(mock.creates[0].body.answers).toEqual([]);
  });

  test('a token an anonymous guest cannot read shows "ask the host", not the admin login', async ({ page }) => {
    // Share route 404s (today's backend) and the admin design fallback answers 401.
    const mock = await mockPublicRsvp(page, { tokenDesign: false });
    await page.goto(TOKEN_URL);
    await expect(page.getByTestId('rsvp-invalid')).toContainText('ask the host for a new link');
    await settle(page);
    expect(page.url()).toContain('/rsvp/submit/');
    expect(page.url()).not.toContain('/login');
    expect(mock.requests.some((r) => /Refresh/i.test(r))).toBe(false);
  });
});

// ── Designs from before v4 keep the form they were published with ─────────────
//
// designerVersion 3, or no designerVersion at all (rows from before the column
// existed, or a backend that does not return it yet), renders the frozen v3
// form: no attendance radiogroup, no sessionId, the original success copy.

test.describe('Public RSVP: v3 designs keep the v3 form', () => {
  const v3Cases: Array<{ name: string; designerVersion: number | null }> = [
    { name: 'designerVersion absent', designerVersion: null },
    { name: 'designerVersion 3', designerVersion: 3 },
  ];

  for (const c of v3Cases) {
    test(`slug page, ${c.name}: the HEAD form, not the family flow`, async ({ page }) => {
      const mock = await mockPublicRsvp(page, { designerVersion: c.designerVersion });
      await page.goto(SLUG_URL);
      await expect(page.getByText('Wong and Tan')).toBeVisible();
      // v4-only controls are absent.
      await expect(page.getByRole('radiogroup')).toHaveCount(0);
      await expect(page.getByText('Will you be joining us?')).toHaveCount(0);
      await expect(page.getByRole('radio', { name: 'Attending' })).toHaveCount(0);
      await expect(page.getByLabel('Total attending, including you')).toHaveCount(0);
      expect(mock.creates).toHaveLength(0);
    });
  }

  test('slug page, designerVersion 4: the v4 family flow', async ({ page }) => {
    await mockPublicRsvp(page, { designerVersion: 4 });
    await page.goto(SLUG_URL);
    await expect(page.getByRole('radio', { name: 'Attending' })).toBeVisible();
  });

  test('slug page, v3: submitting shows the HEAD success copy and sends no sessionId', async ({ page }) => {
    const mock = await mockPublicRsvp(page, { designerVersion: null });
    await page.goto(SLUG_URL);
    await page.getByPlaceholder('Full name').fill('Wong Family');
    await page.getByPlaceholder('Phone number').fill('123456789');
    await page.getByPlaceholder('Number of guests').fill('2');
    await page.getByRole('radio', { name: 'Halal' }).check();
    await page.getByRole('checkbox', { name: 'Parking' }).check();
    await page.getByRole('button', { name: /Send reply/ }).click();
    await expect(page.getByRole('heading', { name: /Thank you/ })).toBeVisible();
    expect(mock.creates).toHaveLength(1);
    expect(mock.creates[0].body.sessionId).toBeUndefined();
    expect(mock.creates[0].body.eventId).toBe(MOCK_EVENT_GUID);
  });

  test('token page, designerVersion absent: the HEAD form', async ({ page }) => {
    await mockPublicRsvp(page, { tokenDesign: true, designerVersion: null });
    await page.goto(TOKEN_URL);
    await expect(page.getByText('Wong and Tan')).toBeVisible();
    await expect(page.getByRole('radiogroup')).toHaveCount(0);
    await expect(page.getByText('Will you be joining us?')).toHaveCount(0);
  });

  test('token page, designerVersion 3: the HEAD form', async ({ page }) => {
    await mockPublicRsvp(page, { tokenDesign: true, designerVersion: 3 });
    await page.goto(TOKEN_URL);
    await expect(page.getByText('Wong and Tan')).toBeVisible();
    await expect(page.getByRole('radiogroup')).toHaveCount(0);
  });

  test('token page, designerVersion 4: the v4 family flow', async ({ page }) => {
    await mockPublicRsvp(page, { tokenDesign: true, designerVersion: 4 });
    await page.goto(TOKEN_URL);
    await expect(page.getByRole('radio', { name: 'Attending' })).toBeVisible();
  });
});
