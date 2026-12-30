/**
 * Events on the old RSVP designer (3) and the new one (4), and the one-way move between them.
 * The server owns the version; these specs prove the site follows it and never loses the
 * host's work or shows a guest the wrong thing.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { gotoAuthenticated, mockPublicRsvp, serveEventOnNewDesigner, MOCK_EVENT, MOCK_EVENT_2, MOCK_EVENT_2_GUID, MOCK_EVENT_GUID, PUBLIC_RSVP_SLUG } from './helpers';
import { openDesignerV4 } from './designer-v4-mock';

type Option = { canMove: boolean; latestVersion: number | null; publishedVersion: number | null; versionsDeleted?: number };
type Answer = 'ok' | 'abort' | 'movedButLost' | 'unsupported' | 'offButton404' | 'changed';
interface Srv { version: 3 | 4; option: Option; answer: Answer; moves: number; sent?: unknown; gate?: Promise<void> }

const PUBLISHED: Option = { canMove: true, latestVersion: 1, publishedVersion: 1 };

async function open(page: Page, path: string, init: Partial<Srv> = {}, mode: 'planner' | 'couple' = 'planner'): Promise<Srv> {
  const s: Srv = { version: 3, option: PUBLISHED, answer: 'ok', moves: 0, ...init };
  await page.addInitScript((m) => localStorage.setItem('uiMode', m), mode);
  await gotoAuthenticated(page, '/app/events');
  await page.route('**/__mock_api__/**', async (route: Route) => {
    const url = route.request().url();
    if (/GetEventsListByUser/i.test(url)) {
      return route.fulfill({ status: 200, json: { isSuccess: true, data: [{ ...MOCK_EVENT, designerVersion: s.version }] } });
    }
    if (/\/designer-move$/i.test(url)) {
      if (route.request().method() === 'GET') {
        return s.answer === 'offButton404'
          ? route.fulfill({ status: 404, json: {} })
          : route.fulfill({ status: 200, json: { isSuccess: true, statusCode: 200, data: s.option } });
      }
      s.moves += 1;
      s.sent = route.request().postDataJSON();
      if (s.gate) await s.gate;
      if (s.answer === 'abort') return route.abort('failed');
      if (s.answer === 'movedButLost') {
        s.version = 4;
        s.option = { canMove: false, latestVersion: null, publishedVersion: null, versionsDeleted: 0 };
        return route.abort('failed');
      }
      if (s.answer === 'unsupported') {
        return route.fulfill({ status: 422, json: { isSuccess: false, statusCode: 422, errorCode: 'DESIGN_NOT_SUPPORTED', message: 'This invitation can’t be moved automatically.' } });
      }
      if (s.answer === 'changed') {
        return route.fulfill({ status: 409, json: { isSuccess: false, statusCode: 409, errorCode: 'DESIGNER_MOVE_CHANGED', message: 'Your invitation changed while this was open. Nothing was moved.' } });
      }
      s.version = 4;
      return route.fulfill({ status: 200, json: { isSuccess: true, statusCode: 200, data: { status: 0 } } });
    }
    return route.fallback();
  });
  await page.goto(path);
  return s;
}

const box = (page: Page) => page.getByTestId('move-designer');
const dialog = (page: Page) => page.getByTestId('move-dialog');
const startMove = async (page: Page) => {
  await box(page).getByRole('button', { name: 'Move to new designer' }).click();
  await expect(dialog(page)).toBeVisible();
};

test.describe('Move to the new designer', () => {
  for (const [name, path, mode] of [['Replies', '/app/rsvps', 'planner'], ['couple Guests', '/app/guests', 'couple']] as const) {
    test(`${name}: confirm once, then questions live in the designer`, async ({ page }) => {
      const s = await open(page, path, {}, mode);
      await startMove(page);
      expect(s.moves).toBe(0);
      await dialog(page).getByRole('button', { name: 'Move my invitation' }).click();
      await expect(box(page)).toContainText('Your invitation has moved');
      await expect(box(page)).toContainText('Your guest link still works');
      await expect(dialog(page)).toHaveCount(0);
      expect(s.moves).toBe(1);
      if (mode === 'couple') await page.getByRole('button', { name: /Manage invitation|Design invitation|Open designer/ }).click();
      await expect(page.locator(`a[href="/app/rsvps/designer?event=${MOCK_EVENT_GUID}&tool=questions"]`).first()).toBeVisible();
    });
  }

  test('after the move, coming back to the page never offers it again', async ({ page }) => {
    await open(page, '/app/rsvps');
    await startMove(page);
    await dialog(page).getByRole('button', { name: 'Move my invitation' }).click();
    await expect(box(page)).toContainText('Your invitation has moved');
    // In-app navigation keeps the cache, a page load would not.
    const inApp = (to: string) => page.evaluate((path) => { history.pushState({}, '', path); dispatchEvent(new PopStateEvent('popstate')); }, to);
    await inApp('/app/budget');
    await expect(box(page)).toHaveCount(0);
    await inApp('/app/rsvps');
    await expect(page.getByTestId('questions-strip')).toBeVisible();
    await expect(box(page)).toHaveCount(0);
  });

  test('Not now, the close button and Escape change nothing', async ({ page }) => {
    const s = await open(page, '/app/rsvps');
    for (const leave of [
      () => dialog(page).getByRole('button', { name: 'Not now' }).click(),
      () => dialog(page).getByRole('button', { name: 'Close and stay here' }).click(),
      () => page.keyboard.press('Escape'),
    ]) {
      await startMove(page);
      await leave();
      await expect(dialog(page)).toHaveCount(0);
    }
    expect(s.moves).toBe(0);
  });

  test('a lost answer never claims success, and trying again finishes the move', async ({ page }) => {
    const s = await open(page, '/app/rsvps', { answer: 'abort' });
    await startMove(page);
    await dialog(page).getByRole('button', { name: 'Move my invitation' }).click();
    await expect(dialog(page).getByRole('alert')).toContainText('couldn’t confirm the move');
    s.answer = 'ok';
    await dialog(page).getByRole('button', { name: 'Move my invitation' }).click();
    await expect(box(page)).toContainText('Your invitation has moved');
    expect(s.moves).toBe(2);
  });

  test('the move landed but its answer was lost: trying again still says this draft needs publishing', async ({ page }) => {
    const s = await open(page, '/app/rsvps', { option: { canMove: true, latestVersion: 1, publishedVersion: null, versionsDeleted: 2 }, answer: 'movedButLost' });
    await startMove(page);
    await dialog(page).getByRole('button', { name: 'Move my invitation' }).click();
    await expect(dialog(page).getByRole('alert')).toContainText('couldn’t confirm the move');
    await expect(page.getByTestId('questions-strip')).toBeAttached(); // the page has already heard of the new designer
    await expect(dialog(page)).toContainText('You have never published this invitation');
    s.answer = 'ok';
    await dialog(page).getByRole('button', { name: 'Move my invitation' }).click();
    await expect(box(page)).toContainText('Publish it in the new designer so guests can open it');
    expect(s.sent).toEqual({ latestVersion: 1, publishedVersion: null, versionsDeleted: 2 });
  });

  test('a refusal shows the reason and the event stays as it is', async ({ page }) => {
    const s = await open(page, '/app/rsvps', { answer: 'unsupported' });
    await startMove(page);
    await dialog(page).getByRole('button', { name: 'Move my invitation' }).click();
    await expect(dialog(page).getByRole('alert')).toContainText('can’t be moved automatically');
    expect(s.version).toBe(3);
  });

  test('a design saved in another tab: nothing moves, and the new consequences are shown before confirming again', async ({ page }) => {
    const s = await open(page, '/app/rsvps', { option: { canMove: true, latestVersion: null, publishedVersion: null, versionsDeleted: 0 }, answer: 'changed' });
    await startMove(page);
    s.option = { canMove: true, latestVersion: 1, publishedVersion: null, versionsDeleted: 0 };
    await dialog(page).getByRole('button', { name: 'Move to new designer' }).click();
    await expect(dialog(page).getByRole('alert')).toContainText('Nothing was moved');
    expect(s.sent).toEqual({ latestVersion: null, publishedVersion: null, versionsDeleted: 0 });
    await expect(dialog(page)).toContainText('After the move, they can’t until you press Publish');

    s.answer = 'ok';
    await dialog(page).getByRole('button', { name: 'Move my invitation' }).click();
    await expect(box(page)).toContainText('Publish it in the new designer');
    expect(s.sent).toEqual({ latestVersion: 1, publishedVersion: null, versionsDeleted: 0 });
  });

  test('while it runs it cannot be sent twice or closed', async ({ page }) => {
    let release = () => {};
    const s = await open(page, '/app/rsvps', { gate: new Promise<void>((r) => { release = r; }) });
    await startMove(page);
    await dialog(page).getByRole('button', { name: 'Move my invitation' }).click();
    await expect(dialog(page).getByRole('button', { name: 'Moving...' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeVisible();
    release();
    await expect(box(page)).toContainText('Your invitation has moved');
    expect(s.moves).toBe(1);
  });

  for (const [name, option, says, not] of [
    ['newer draft', { canMove: true, latestVersion: 2, publishedVersion: 1 }, 'Your newer draft is kept separately as version 2', 'never published'],
    ['never published', { canMove: true, latestVersion: 1, publishedVersion: null }, 'After the move, they can’t until you press Publish', 'stays online'],
    ['no design yet', { canMove: true, latestVersion: null, publishedVersion: null }, 'You haven’t designed an invitation yet', 'Older saved versions'],
  ] as const) {
    test(`the dialog tells the truth: ${name}`, async ({ page }) => {
      await open(page, '/app/rsvps', { option });
      await startMove(page);
      await expect(dialog(page)).toContainText(says);
      await expect(dialog(page)).not.toContainText(not);
    });
  }

  test('not offered when the server says no, or does not know the endpoint', async ({ page }) => {
    const s = await open(page, '/app/rsvps', { option: { ...PUBLISHED, canMove: false } });
    await expect(page.getByRole('link', { name: /RSVP Questions/ })).toBeAttached();
    await expect(box(page)).toHaveCount(0);
    s.answer = 'offButton404';
    await page.reload();
    await expect(page.getByRole('link', { name: /RSVP Questions/ })).toBeAttached();
    await page.waitForTimeout(500);
    await expect(box(page)).toHaveCount(0);
  });
});

test.describe('A tab left open across the move', () => {
  test('old designer: the refused save says so, keeps the page, and Refresh opens the new designer', async ({ page }) => {
    const s = await open(page, '/app/events');
    let posts = 0;
    await page.route(/\/RsvpDesign\/[^/]+\/design$/i, (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ status: 404, json: { isSuccess: false, statusCode: 404 } });
      posts += 1;
      return route.fulfill({ status: 409, json: { isSuccess: false, statusCode: 409, errorCode: 'DESIGNER_VERSION_MISMATCH', message: 'x' } });
    });
    await page.goto('/app/rsvps/designer');
    await expect(page.getByText('RSVP Designer V3').first()).toBeAttached({ timeout: 15_000 });
    s.version = 4;
    await page.getByRole('button', { name: /save draft/i }).first().click();
    const bar = page.getByTestId('designer-mismatch');
    await expect(bar).toContainText('Nothing was saved.');
    expect(posts).toBe(1);
    await expect(page.getByText('RSVP Designer V3').first()).toBeAttached();
    page.on('dialog', (d) => void d.accept());
    await bar.getByRole('button', { name: 'Refresh' }).click();
    await expect(page).toHaveURL(/designer-v4/, { timeout: 15_000 });
  });
});

test.describe('Questions on the new designer', () => {
  test('v4 event: no separate link, and an old bookmark opens the designer on Questions', async ({ page }) => {
    await openDesignerV4(page);
    await page.goto('/app/form-fields');
    await expect(page).toHaveURL(/designer-v4\?tool=questions/, { timeout: 15_000 });
    await expect(page.locator('[data-designer-questions]').first()).toBeVisible({ timeout: 15_000 });
    await page.goto('/app/events');
    await expect(page.getByRole('link', { name: /Design RSVP Card/ })).toBeAttached();
    await expect(page.getByRole('link', { name: /RSVP Questions/ })).toHaveCount(0);
  });

  test('an answered question can only be hidden', async ({ page }) => {
    await openDesignerV4(page);
    await page.route(/\/rsvp\/[^?]*(ByEvent|GetAll|List|Rsvps)/i, (route) =>
      route.fulfill({ status: 200, json: { isSuccess: true, data: [{ rsvpId: 1, rsvpGuid: 'r1', guestName: 'A', noOfPax: 1, answers: [{ questionId: 1, text: 'Vegan' }] }] } }));
    await page.goto('/app/rsvps/designer?tool=questions');
    const row = page.locator('[data-question-id="1"]');
    await expect(row).toContainText('Already answered', { timeout: 15_000 });
    await expect(row.getByRole('button')).toHaveCount(1);
    await expect(row.getByRole('button', { name: /^Hide/ })).toBeVisible();
    await expect(page.locator('[data-question-id="2"]').getByRole('button', { name: /^Delete/ })).toBeVisible();
  });

  test('publishing names the designer, so the server can check it', async ({ page }) => {
    await openDesignerV4(page);
    const sent = page.waitForRequest((r) => r.method() === 'PUT' && /\/publish/.test(r.url()));
    await page.goto('/app/rsvps/designer');
    await page.getByRole('button', { name: /^(Save & )?Publish/i }).first().click();
    expect(new URL((await sent).url()).searchParams.get('designerVersion')).toBe('4');
  });

  test('an archived event has no questions button, and its old link never opens another event', async ({ page }) => {
    await gotoAuthenticated(page, '/app/events');
    await page.route(/GetEventsListByUser/i, (route) =>
      route.fulfill({ status: 200, json: { isSuccess: true, data: [{ ...MOCK_EVENT, designerVersion: 3 }, { ...MOCK_EVENT_2, designerVersion: 3, isDeleted: true }] } }));
    await page.goto(`/app/events/${MOCK_EVENT_2_GUID}/form-fields`);
    await expect(page.getByText("This event isn't available")).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add question' })).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('eventId'))).toBe(MOCK_EVENT_GUID);
    await page.goto('/app/events');
    await page.getByRole('button', { name: 'Show archived' }).click();
    await expect(page.getByText(MOCK_EVENT_2.eventName).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'RSVP Questions' })).toHaveCount(1);
  });

  test('Events list: "RSVP Questions" opens that row, not the selected event', async ({ page }) => {
    await gotoAuthenticated(page, '/app/events');
    await page.route(/GetEventsListByUser/i, (route) =>
      route.fulfill({ status: 200, json: { isSuccess: true, data: [{ ...MOCK_EVENT, designerVersion: 4 }, { ...MOCK_EVENT_2, designerVersion: 3 }] } }));
    await page.reload();
    const buttons = page.getByRole('button', { name: 'RSVP Questions' });
    await expect(buttons).toHaveCount(1); // the v4 row has none
    await buttons.click();
    await expect(page).toHaveURL(new RegExp(`${MOCK_EVENT_2_GUID}/form-fields`));
    expect(await page.evaluate(() => localStorage.getItem('eventId'))).toBe(MOCK_EVENT_2_GUID);
    expect(MOCK_EVENT_GUID).not.toBe(MOCK_EVENT_2_GUID);
  });
});

test.describe('A link opens its own event, whatever another tab selected since', () => {
  const twoEvents = async (page: Page) => {
    await openDesignerV4(page);
    await page.route(/GetEventsListByUser/i, (route) =>
      route.fulfill({ status: 200, json: { isSuccess: true, data: [{ ...MOCK_EVENT, designerVersion: 4 }, { ...MOCK_EVENT_2, designerVersion: 4 }] } }));
    await page.goto('/app/events');
    await page.evaluate((other) => localStorage.setItem('eventId', other), MOCK_EVENT_2_GUID);
    const loaded: string[] = [];
    page.on('request', (r) => { const m = r.url().match(/\/RsvpDesign\/([^/]+)\/design$/i); if (m) loaded.push(m[1]); });
    return loaded;
  };

  test('the named event opens and stays selected', async ({ page }) => {
    const loaded = await twoEvents(page);
    await page.goto(`/app/rsvps/designer?event=${MOCK_EVENT_GUID}&tool=questions`);
    await expect(page).toHaveURL(/designer-v4\?tool=questions$/, { timeout: 15_000 });
    await expect(page.locator('[data-designer-questions]').first()).toBeVisible({ timeout: 15_000 });
    expect(await page.evaluate(() => localStorage.getItem('eventId'))).toBe(MOCK_EVENT_GUID);
    expect([...new Set(loaded)]).toEqual([MOCK_EVENT_GUID]);
  });

  test('an event that is not theirs opens nothing, not the selected one', async ({ page }) => {
    await twoEvents(page);
    await page.goto('/app/rsvps/designer?event=99999999-9999-4999-8999-999999999999');
    await expect(page.getByTestId('designer-dispatch-error')).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(/\/designer\?event=/);
    expect(await page.evaluate(() => localStorage.getItem('eventId'))).toBe(MOCK_EVENT_2_GUID);
  });
});

test.describe('Guest link with nothing published', () => {
  for (const [designerVersion, id] of [[4, 'rsvp-unpublished'], [3, 'rsvp-invalid']] as const) {
    test(`event on designer ${designerVersion} shows ${id}`, async ({ page }) => {
      await mockPublicRsvp(page);
      await page.route(/eventRsvp\/slug\//i, (route) =>
        route.fulfill({ status: 200, json: { isSuccess: true, data: { event: { ...MOCK_EVENT, designerVersion }, rsvpDesign: null, questions: [] } } }));
      await page.goto(`/rsvp/${PUBLIC_RSVP_SLUG}`);
      await expect(page.getByTestId(id)).toBeVisible();
    });
  }
});

test('serveEventOnNewDesigner keeps the couple page free of the move card', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('uiMode', 'couple'));
  await gotoAuthenticated(page, '/app/guests');
  await serveEventOnNewDesigner(page);
  await page.reload();
  await page.getByRole('button', { name: /Manage invitation|Design invitation|Open designer/ }).click();
  await expect(page.locator(`a[href="/app/rsvps/designer?event=${MOCK_EVENT_GUID}&tool=questions"]`).first()).toBeVisible();
  await expect(box(page)).toHaveCount(0);
});
