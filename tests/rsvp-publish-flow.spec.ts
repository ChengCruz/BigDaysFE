/**
 * RSVP Designer V4: preview as guest, status line, Publish & Share, leaving
 * with unsaved edits (spec J04 5.1 items 2, 6, 7 and 5.2, J06, checks D01-D06).
 *
 * MOCKED. The BE facts mirrored here were read from source: POST design always
 * creates version latest+1, GET returns the latest version (draft included),
 * publish answers HTTP 200 even when it refuses, and the public slug page
 * serves the latest PUBLISHED version. The share-token routes do not work for
 * anonymous guests, so the designer must never offer them.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import {
  MOCK_EVENT,
  MOCK_EVENT_2,
  MOCK_EVENT_2_GUID,
  MOCK_EVENT_GUID,
  PUBLIC_RSVP_QUESTIONS,
  gotoAuthenticated,
} from './helpers';

const SLUG = 'test-wedding';
const EVENT_WITH_SLUG = { ...MOCK_EVENT, slug: SLUG };
const EVENT_NO_SLUG = { ...MOCK_EVENT };

interface Srv {
  /** What GET design returns. */
  version: number;
  /** The version the server considers published (null = never). */
  live: number | null;
  /** If set, POST design answers with this version instead of version + 1 (a race with another tab). */
  postAnswersVersion?: number;
  saveFails: boolean;
  publishOk: boolean;
  postDelayMs: number;
  posts: number;
  publishes: number[];
  /** Every non-GET call to the mocked API: "METHOD path". */
  writes: string[];
}

function designBody(version: number, live: number | null, headline = 'Wong and Tan') {
  return {
    rsvpDesignId: 1,
    eventGuid: MOCK_EVENT_GUID,
    eventId: 1,
    designerVersion: 4,
    version,
    isPublished: live === version,
    isDraft: live !== version,
    shareToken: 'tok-must-never-be-shown',
    lastUpdated: '2026-12-01T10:00:00Z',
    design: {
      blocks: [
        { id: 'hl1', type: 'headline', title: headline, subtitle: 'Join us', align: 'center', accent: 'text-white' },
        { id: 'gd1', type: 'guestDetails', title: 'Your details', showFields: { name: true, phone: true, pax: true, remarks: true } },
        { id: 'cta1', type: 'cta', ctaLabel: 'Send reply', align: 'center' },
      ],
      theme: { background: { type: 'color', color: '#0f172a', assetUrl: '' }, accentColor: '#f97316', overlayOpacity: 0.3 },
      layout: { width: 393, maxHeight: 0 },
      flowPreset: 'serene',
      previewModes: ['mobile', 'desktop'],
    },
  };
}

async function openDesigner(
  page: Page,
  init: Partial<Srv> = {},
  opts: { events?: Array<Record<string, unknown>> } = {}
) {
  const srv: Srv = {
    version: 3,
    live: null,
    saveFails: false,
    publishOk: true,
    postDelayMs: 0,
    posts: 0,
    publishes: [],
    writes: [],
    ...init,
  };
  const events = opts.events ?? [EVENT_WITH_SLUG];

  await gotoAuthenticated(page, '/app/events');
  await page.route('**/__mock_api__/**', async (route: Route) => {
    const url = route.request().url();
    const method = route.request().method();
    const path = new URL(url).pathname.replace(/^.*__mock_api__/, '');
    if (method !== 'GET') srv.writes.push(`${method} ${path}`);

    if (/\/event\/GetEventByGuid\//i.test(url) && method === 'GET') {
      return route.fulfill({ status: 200, json: { isSuccess: true, data: events[0] } });
    }
    if (/\/event\//i.test(url) && method === 'GET' && !/\/event\/eventRsvp\//i.test(url)) {
      return route.fulfill({ status: 200, json: { isSuccess: true, data: events } });
    }
    if (/\/question\/GetQuestions\//i.test(url)) {
      return route.fulfill({ status: 200, json: { isSuccess: true, data: PUBLIC_RSVP_QUESTIONS } });
    }
    if (/\/RsvpDesign\/[^/]+\/design$/i.test(url) && method === 'GET') {
      return route.fulfill({ status: 200, json: { isSuccess: true, data: designBody(srv.version, srv.live) } });
    }
    if (/\/RsvpDesign\/[^/]+\/design$/i.test(url) && method === 'POST') {
      if (srv.postDelayMs) await new Promise((r) => setTimeout(r, srv.postDelayMs));
      if (srv.saveFails) return route.fulfill({ status: 500, json: { isSuccess: false, message: 'save boom' } });
      srv.posts += 1;
      srv.version = srv.postAnswersVersion ?? srv.version + 1;
      const answered = srv.version;
      return route.fulfill({ status: 200, json: { isSuccess: true, data: designBody(answered, srv.live) } });
    }
    const pub = url.match(/\/RsvpDesign\/[^/]+\/design\/(\d+)\/publish(?:\?|$)/i);
    if (pub && method === 'PUT') {
      srv.publishes.push(Number(pub[1]));
      if (!srv.publishOk) {
        return route.fulfill({ status: 200, json: { isSuccess: false, statusCode: 422, message: 'Nothing to publish', data: false } });
      }
      srv.live = Number(pub[1]);
      return route.fulfill({ status: 200, json: { isSuccess: true, data: true } });
    }
    return route.fallback();
  });
  await page.goto('/app/rsvps/designer-v4');
  await expect(page.getByTestId('save-status')).toBeVisible({ timeout: 20_000 });
  return srv;
}

// ── Small helpers (desktop shows the buttons, narrow screens use the More menu) ──

const STATUS = (page: Page) => page.getByTestId('save-status');
const PUBLISH = (page: Page) => page.getByRole('button', { name: 'Publish & Share' });

async function secondary(page: Page, name: 'Preview' | 'Save draft' | 'Share' | 'View live') {
  const direct = page.getByRole('button', { name, exact: true });
  if (await direct.isVisible()) {
    // The app toaster (top-right) sits over these top-bar buttons and does not
    // time out while hovered: move the pointer off and let any toast close.
    await page.mouse.move(5, 700);
    await expect(page.locator('[data-rht-toaster] [role="status"]:visible')).toHaveCount(0, { timeout: 10_000 });
    await direct.click();
    return;
  }
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}

/** A visible local edit: adds a Text block (its default copy shows in the preview). */
async function addTextBlock(page: Page) {
  // On a phone the block library is a sheet behind the Blocks tab (it closes after adding).
  const blocksTab = page.getByTestId('left-tab-blocks');
  if (await blocksTab.isVisible()) await blocksTab.click();
  await page.getByText('Body paragraph').click();
}
async function makeEdit(page: Page) {
  await addTextBlock(page);
  await expect(STATUS(page)).toContainText('Unsaved changes');
}
const EDIT_COPY = 'Tell your guests what to expect.';

async function closeSharePanel(page: Page) {
  await page.getByRole('button', { name: 'Close share panel' }).click();
  await expect(page.getByTestId('share-panel')).toBeHidden();
}

// ─────────────────────────────────────────────────────────────────────────────
// Preview as guest
// ─────────────────────────────────────────────────────────────────────────────

test.describe('Preview as guest', () => {
  test('is interactive with the CURRENT unsaved state and writes nothing', async ({ page }) => {
    const srv = await openDesigner(page);
    await makeEdit(page);
    const writesBefore = srv.writes.length;
    const analytics: string[] = [];
    page.on('request', (r) => { if (/google-analytics|googletagmanager|collect\?/.test(r.url())) analytics.push(r.url()); });

    await secondary(page, 'Preview');
    const modal = page.getByTestId('guest-preview');
    await expect(modal).toBeVisible();
    await expect(page.getByTestId('rsvp-preview-banner')).toContainText('Preview only');
    await expect(modal).toContainText(EDIT_COPY); // unsaved edit is in the preview
    await expect(page.getByTestId('guest-preview-note')).toHaveText(
      'Questions are live: guests always see your current questions. Design changes reach guests when you publish.'
    );

    // Validation works like the live form: nothing chosen, nothing sent.
    await modal.getByRole('button', { name: /Send reply/ }).click();
    await expect(modal.getByTestId('rsvp-error-attendance')).toBeVisible();

    // Fill it in and see the success state, labelled as simulated.
    await modal.getByRole('radio', { name: 'Attending' }).check({ force: true });
    // The current event's active questions are really asked.
    await expect(modal.getByText('Dietary preference')).toBeVisible();
    await modal.getByLabel('Full name').fill('Preview Guest');
    await modal.getByLabel('Phone number').fill('123456789');
    await modal.getByRole('radio', { name: 'Halal' }).check();
    await modal.getByRole('checkbox', { name: 'Parking' }).check();
    await modal.getByRole('button', { name: /Send reply/ }).click();
    await expect(modal.getByText('This is how your guests will see it.')).toBeVisible();

    // Declined path: back to the form, switch, submit, see the second success state.
    await modal.getByRole('button', { name: 'Back to the form' }).click();
    await modal.getByRole('radio', { name: "Can't attend" }).check({ force: true });
    await modal.getByRole('button', { name: /Send reply/ }).click();
    await expect(modal.getByText('This is how your guests will see it.')).toBeVisible();

    await page.waitForTimeout(500);
    expect(srv.writes.slice(writesBefore)).toEqual([]); // no /rsvp/Create, no design save, no publish
    expect(srv.writes.some((w) => /rsvp\/Create/i.test(w))).toBe(false);
    expect(srv.posts).toBe(0);
    expect(analytics).toEqual([]);
  });

  test('device width toggle 360 / 393 / 440 / full, and closing keeps the editor as it was', async ({ page }) => {
    test.skip((page.viewportSize()?.width ?? 0) < 700, 'the card is fluid on a phone; widths only differ on desktop');
    await openDesigner(page);
    await makeEdit(page);
    await secondary(page, 'Preview');
    const modal = page.getByTestId('guest-preview');
    const card = modal.getByTestId('rsvp-card');
    const widthOf = async () => Math.round((await card.boundingBox())!.width);

    await modal.getByRole('button', { name: '360', exact: true }).click();
    expect(await widthOf()).toBe(360);
    await modal.getByRole('button', { name: '393', exact: true }).click();
    expect(await widthOf()).toBe(393);
    await modal.getByRole('button', { name: '440', exact: true }).click();
    expect(await widthOf()).toBe(440);
    await modal.getByRole('button', { name: 'Full width' }).click();
    expect(await widthOf()).toBeGreaterThan(600);

    await modal.getByRole('button', { name: 'Close preview' }).click();
    await expect(modal).toBeHidden();
    // Same editor: the unsaved edit is still there, still unsaved.
    await expect(STATUS(page)).toContainText('Unsaved changes');
    await expect(page.getByText(EDIT_COPY).first()).toBeVisible();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Status line
// ─────────────────────────────────────────────────────────────────────────────

test.describe('Status line', () => {
  test('unsaved -> draft saved -> published -> edited after publish, each from a real result', async ({ page }) => {
    const srv = await openDesigner(page);
    // Loaded draft, published state unknown: nothing is claimed about it.
    await expect(STATUS(page)).toHaveText('Draft saved v3');
    await expect(STATUS(page)).not.toContainText(/live|not live/i);

    await makeEdit(page);
    await secondary(page, 'Save draft');
    await expect(STATUS(page)).toHaveText('Draft saved v4');
    expect(srv.posts).toBe(1);

    await PUBLISH(page).click();
    await expect(STATUS(page)).toHaveText('Published v5');
    expect(srv.publishes).toEqual([5]);
    await expect(page.getByTestId('share-panel')).toBeVisible();
    await closeSharePanel(page);

    // Edited after publishing: both facts are shown.
    await addTextBlock(page);
    await expect(STATUS(page)).toContainText('Unsaved changes');
    await expect(STATUS(page)).toContainText('Live: v5');

    // Saving the edit makes a newer draft; live stays v5.
    await secondary(page, 'Save draft');
    await expect(STATUS(page)).toContainText('Draft saved v6');
    await expect(STATUS(page)).toContainText('Live: v5');
  });

  test('Undo back to the saved state reads as clean again, and undo never rolls the version back', async ({ page }) => {
    await openDesigner(page);
    await makeEdit(page);
    await secondary(page, 'Save draft');
    await expect(STATUS(page)).toHaveText('Draft saved v4');
    await addTextBlock(page); // second edit
    await expect(STATUS(page)).toContainText('Unsaved changes');
    await page.getByTitle('Undo (Ctrl+Z)').click();
    await expect(STATUS(page)).toHaveText('Draft saved v4'); // clean again, version intact
    // Undo/redo is design-only: no write is caused by it.
  });

  test('Saving... is shown while the save is in flight', async ({ page }) => {
    await openDesigner(page, { postDelayMs: 900 });
    await makeEdit(page);
    await secondary(page, 'Save draft');
    await expect(STATUS(page)).toHaveText('Saving...');
    await expect(STATUS(page)).toHaveText('Draft saved v4');
  });

  test('a failed save claims nothing: still unsaved, and Publish is never called', async ({ page }) => {
    const srv = await openDesigner(page, { saveFails: true });
    await makeEdit(page);
    await PUBLISH(page).click();
    await expect(page.getByText('save boom').or(page.getByText(/Failed to save|Request failed/i)).first()).toBeVisible({ timeout: 10_000 });
    await expect(STATUS(page)).toContainText('Unsaved changes');
    await expect(STATUS(page)).not.toContainText(/Draft saved|Published/);
    await page.waitForTimeout(400);
    expect(srv.publishes).toEqual([]);
    await expect(page.getByTestId('share-panel')).toHaveCount(0);
  });

  test('D02: the save returns v5 while the editor believed v4, so publish is called with 5 only', async ({ page }) => {
    const srv = await openDesigner(page, { version: 4, postAnswersVersion: 5 });
    await expect(STATUS(page)).toHaveText('Draft saved v4');
    await PUBLISH(page).click();
    await expect(STATUS(page)).toHaveText('Published v5');
    expect(srv.publishes).toEqual([5]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Publish & Share
// ─────────────────────────────────────────────────────────────────────────────

test.describe('Publish & Share', () => {
  test('publish failure keeps the layered message; retry re-publishes the same version once', async ({ page }) => {
    const srv = await openDesigner(page, { publishOk: false });
    await PUBLISH(page).click();
    const banner = page.getByTestId('publish-failed');
    await expect(banner).toContainText('Draft v4 saved. Publish failed.');
    await expect(banner).toContainText('Nothing to publish');
    await expect(STATUS(page)).toHaveText('Draft saved v4');
    await expect(STATUS(page)).not.toContainText('Published');
    await expect(page.getByTestId('share-panel')).toHaveCount(0); // not shared as if live

    srv.publishOk = true;
    await banner.getByRole('button', { name: 'Retry publish' }).click();
    await expect(STATUS(page)).toHaveText('Published v4');
    expect(srv.posts).toBe(1);
    expect(srv.publishes).toEqual([4, 4]);
    await expect(page.getByTestId('share-panel')).toBeVisible();
  });

  test('share panel: slug URL only, real-page labels, no token, never auto-sends', async ({ page }) => {
    const srv = await openDesigner(page);
    await PUBLISH(page).click();
    const panel = page.getByTestId('share-panel');
    await expect(panel).toBeVisible();

    const url = await panel.getByTestId('share-url').inputValue();
    expect(url).toMatch(new RegExp(`/rsvp/${SLUG}$`));
    expect(url).not.toMatch(/submit|token|tok-must-never-be-shown/);
    await expect(panel).not.toContainText('tok-must-never-be-shown');

    const open = panel.getByRole('link', { name: 'Open live invitation' });
    await expect(open).toHaveAttribute('href', url);
    await expect(open).toHaveAttribute('target', '_blank');
    await expect(open).toHaveAttribute('rel', /noopener/);
    await expect(open).toHaveAttribute('rel', /noreferrer/);
    await expect(panel).toContainText('real guest page');
    await expect(panel.getByRole('link', { name: 'Go to replies' })).toHaveAttribute('href', '/app/guests');

    // Only the save and the publish were written; nothing is sent to anyone.
    expect(srv.writes.filter((w) => !/RsvpDesign|RefreshToken/i.test(w))).toEqual([]);

    // Reachable later from the top bar.
    await closeSharePanel(page);
    await secondary(page, 'View live');
    await expect(page.getByTestId('share-url')).toHaveValue(url);
  });

  test('clipboard failure: the URL is selected in a read-only input for manual copy', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: () => Promise.reject(new Error('denied')) },
        configurable: true,
      });
    });
    await openDesigner(page);
    await secondary(page, 'Share');
    const input = page.getByTestId('share-url');
    await expect(input).toHaveAttribute('readonly', '');
    await page.getByRole('button', { name: 'Copy link' }).click();
    await expect(page.getByTestId('copy-failed')).toBeVisible();
    await expect(input).toBeFocused();
    const sel = await input.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd, el.value.length]);
    expect(sel[0]).toBe(0);
    expect(sel[1]).toBe(sel[2]);
  });

  test('copy success says Copied', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.resolve() }, configurable: true });
    });
    await openDesigner(page);
    await secondary(page, 'Share');
    await page.getByRole('button', { name: 'Copy link' }).click();
    await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  });

  test('no slug: publish still succeeds, but no shareable (token or admin) URL is offered, and Retry never re-publishes', async ({ page }) => {
    const srv = await openDesigner(page, {}, { events: [EVENT_NO_SLUG] });
    await PUBLISH(page).click();
    await expect(STATUS(page)).toHaveText('Published v4');
    const panel = page.getByTestId('share-panel');
    await expect(panel.getByTestId('share-no-link')).toBeVisible();
    await expect(panel.getByTestId('share-url')).toHaveCount(0);
    await expect(panel).not.toContainText('/rsvp/');
    await expect(panel.getByRole('link', { name: 'Open live invitation' })).toHaveCount(0);
    await expect(panel).not.toContainText('tok-must-never-be-shown');
    await expect(panel.getByRole('link', { name: 'Open event settings' })).toHaveAttribute('href', `/app/events/${MOCK_EVENT_GUID}/edit`);

    const publishesBefore = srv.publishes.length;
    const postsBefore = srv.posts;
    await panel.getByRole('button', { name: 'Retry' }).click();
    await page.waitForTimeout(600);
    expect(srv.publishes.length).toBe(publishesBefore);
    expect(srv.posts).toBe(postsBefore);
    // The slug still is not there, so the panel still says so (no invented link).
    await expect(panel.getByTestId('share-no-link')).toBeVisible();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Leaving with unsaved edits
// ─────────────────────────────────────────────────────────────────────────────

test.describe('Unsaved changes are protected', () => {
  test('browser Back with unsaved edits asks first; Stay keeps them, Discard leaves', async ({ page }) => {
    await openDesigner(page);
    await makeEdit(page);
    await page.goBack();
    const dialog = page.getByTestId('leave-dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Stay' }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/designer-v4/);
    await expect(STATUS(page)).toContainText('Unsaved changes');

    await page.goBack();
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Discard and leave' }).click();
    await expect(page).not.toHaveURL(/designer-v4/);
  });

  test('closing the tab with unsaved edits is intercepted (beforeunload); a clean editor is not', async ({ page }) => {
    await openDesigner(page);
    const fire = () => page.evaluate(() => {
      const e = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    });
    expect(await fire()).toBe(false); // nothing unsaved yet
    await makeEdit(page);
    expect(await fire()).toBe(true);
    await secondary(page, 'Save draft');
    await expect(STATUS(page)).toHaveText('Draft saved v4');
    expect(await fire()).toBe(false); // saved: free to leave
  });

  test('a saved editor does not prompt on Back', async ({ page }) => {
    await openDesigner(page);
    await makeEdit(page);
    await secondary(page, 'Save draft');
    await expect(STATUS(page)).toHaveText('Draft saved v4');
    await page.goBack();
    await expect(page).not.toHaveURL(/designer-v4/);
    await expect(page.getByTestId('leave-dialog')).toHaveCount(0);
  });

  test('switching events with unsaved edits asks Save / Discard / Stay; Stay keeps the edits', async ({ page }) => {
    test.skip((page.viewportSize()?.width ?? 0) < 1024, 'the event switcher sits in the desktop navbar');
    await openDesigner(page, {}, { events: [EVENT_WITH_SLUG, { ...EVENT_WITH_SLUG, ...MOCK_EVENT_2, slug: 'second' }] });
    await makeEdit(page);

    // The designer covers the app shell, so drive the shell's switcher directly.
    const switchTo = async (title: string) => {
      await page.locator('button[aria-haspopup="listbox"]').first().dispatchEvent('click');
      await page.getByRole('option').filter({ hasText: title }).getByRole('button').dispatchEvent('click');
    };

    await switchTo(MOCK_EVENT_2.title);
    const dialog = page.getByTestId('switch-event-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Stay on this event' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: /Save draft and switch/ })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Discard and switch' })).toBeVisible();

    await dialog.getByRole('button', { name: 'Stay on this event' }).click();
    await expect(dialog).toBeHidden();
    await expect(STATUS(page)).toContainText('Unsaved changes');
    await expect(page.getByText(EDIT_COPY).first()).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('eventId'))).toBe(MOCK_EVENT_GUID);

    await switchTo(MOCK_EVENT_2.title);
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Discard and switch' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('header[data-tour="designer-toolbar"]')).toContainText(MOCK_EVENT_2.title);
    expect(await page.evaluate(() => localStorage.getItem('eventId'))).toBe(MOCK_EVENT_2_GUID);
    await expect(STATUS(page)).toHaveText('Draft saved v3');
  });
});
