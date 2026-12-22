/**
 * Q07: cross-tab and cross-event isolation in the v4 designer (mocked).
 *
 * Two events with distinct markers (A-MARK / B-MARK) live in one stateful fake
 * server that records every request with the event GUID it addressed. One
 * browser context holds two pages (same origin, so the app's BroadcastChannel
 * "mbd-questions" really crosses between them). Page 1 is the host working in
 * the designer; page 2 is "another tab" that edits a question.
 *
 * What is proven here is read from requests and from the UI text, never from
 * "the component remounted":
 *  - another tab's question edit refreshes the list but keeps unsaved text,
 *    the selected block and the undo history;
 *  - switching events asks first; Stay keeps A, Discard goes to B;
 *  - a slow A response that lands after the switch never shows up in B;
 *  - everything B saves/publishes addresses B's GUID, B's version and B's link,
 *    and nothing is ever written to A from page 1;
 *  - a notification for A while B is open does not fetch or show A's data;
 *  - returning to the foreground refetches the CURRENT event only.
 */
import { test, expect, type Page, type Route, type BrowserContext } from '@playwright/test';
import { MOCK_EVENT, MOCK_EVENT_2, MOCK_EVENT_2_GUID, MOCK_EVENT_GUID, MOCK_USER, gotoAuthenticated, mockApi } from './helpers';

const A = MOCK_EVENT_GUID;
const B = MOCK_EVENT_2_GUID;

const EVENT_A = { ...MOCK_EVENT, eventName: 'A-MARK Wedding', title: 'A-MARK Wedding', slug: 'a-mark-slug' };
const EVENT_B = {
  ...MOCK_EVENT_2,
  userGuid: MOCK_USER.userGuid,
  eventName: 'B-MARK Birthday',
  title: 'B-MARK Birthday',
  slug: 'b-mark-slug',
};

type Q = {
  questionId: number; eventGuid: string; text: string; type: number; options: string;
  order: number; isRequired: boolean; isActive: boolean;
};
const q = (guid: string, id: number, text: string): Q => ({
  questionId: id, eventGuid: guid, text, type: 0, options: '', order: id, isRequired: false, isActive: true,
});

interface Logged { page: string; method: string; path: string; guid: string | null; body?: Record<string, unknown> }

interface Srv {
  questions: Record<string, Q[]>;
  version: Record<string, number>;
  live: Record<string, number | null>;
  headline: Record<string, string>;
  log: Logged[];
  /** While set, GET questions/design for this event, from that page only, wait for release(); the answer is what was true at request time. */
  hold: { guid: string; tag: string; promise: Promise<void>; release: () => void; held: number } | null;
}

function newServer(): Srv {
  return {
    questions: {
      [A]: [q(A, 101, 'A-MARK question one'), q(A, 102, 'A-MARK question two')],
      [B]: [q(B, 201, 'B-MARK question one')],
    },
    version: { [A]: 7, [B]: 3 },
    live: { [A]: null, [B]: null },
    headline: { [A]: 'A-MARK headline', [B]: 'B-MARK headline' },
    log: [],
    hold: null,
  };
}

function armHold(s: Srv, guid: string, tag = 'p1') {
  let release!: () => void;
  const promise = new Promise<void>((r) => { release = r; });
  s.hold = { guid, tag, promise, release, held: 0 };
  return s.hold;
}

function designBody(s: Srv, guid: string) {
  return {
    rsvpDesignId: guid === A ? 1 : 2,
    eventGuid: guid,
    eventId: guid === A ? 1 : 2,
    designerVersion: 4,
    version: s.version[guid],
    isPublished: s.live[guid] === s.version[guid],
    isDraft: s.live[guid] !== s.version[guid],
    shareToken: null,
    lastUpdated: '2026-12-01T10:00:00Z',
    design: {
      blocks: [
        { id: `hl-${guid.slice(0, 2)}`, type: 'headline', title: s.headline[guid], subtitle: 'Save the date', align: 'center', accent: 'text-white' },
        { id: `att-${guid.slice(0, 2)}`, type: 'attendance', title: 'Will you be attending?', subtitle: '' },
        { id: `gd-${guid.slice(0, 2)}`, type: 'guestDetails', title: 'Your details', subtitle: '', showFields: { name: true, phone: true, pax: true, remarks: true } },
      ],
      theme: { background: { type: 'color', color: '#0f172a', assetUrl: '' }, accentColor: '#f97316', overlayOpacity: 0.3 },
      layout: { width: 0, maxHeight: 0 },
      flowPreset: 'serene',
      previewModes: ['mobile', 'desktop'],
    },
  };
}

const guidIn = (path: string) => (path.includes(A) ? A : path.includes(B) ? B : null);

/** Install the fake server on one page. Registered after mockApi, so it wins. */
async function install(page: Page, s: Srv, tag: string) {
  await page.route('**/__mock_api__/**', async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^.*__mock_api__/, '');
    const method = req.method();
    let body: Record<string, unknown> | undefined;
    if (method !== 'GET') {
      try { body = JSON.parse(req.postData() || '{}'); } catch { body = {}; }
    }
    const guid = guidIn(path) ?? (typeof body?.eventGuid === 'string' ? body.eventGuid : null) ?? (typeof body?.eventId === 'string' ? body.eventId : null);
    const entry: Logged = { page: tag, method, path, guid, body };

    const wait = async (g: string) => {
      const h = s.hold;
      if (h && h.guid === g && h.tag === tag) { h.held += 1; await h.promise; }
    };

    if (/\/event\/GetEventByGuid\//i.test(path) && method === 'GET') {
      s.log.push(entry);
      const g = guidIn(path);
      return route.fulfill({ status: 200, json: { isSuccess: true, data: g === B ? EVENT_B : EVENT_A } });
    }
    if (/\/event\//i.test(path) && method === 'GET' && !/\/event\/eventRsvp\//i.test(path)) {
      s.log.push(entry);
      return route.fulfill({ status: 200, json: { isSuccess: true, data: [EVENT_A, EVENT_B] } });
    }
    const gq = path.match(/\/question\/GetQuestions\/([^/]+)/i);
    if (gq && method === 'GET') {
      s.log.push(entry);
      const g = gq[1];
      const snapshot = JSON.parse(JSON.stringify(s.questions[g] ?? []));
      await wait(g);
      return route.fulfill({ status: 200, json: { isSuccess: true, data: snapshot } });
    }
    if (/\/question\/Update/i.test(path) && method === 'POST') {
      s.log.push(entry);
      const id = Number(body?.questionId);
      for (const g of [A, B]) {
        const hit = s.questions[g].find((x) => x.questionId === id);
        if (hit) hit.text = String(body?.text ?? hit.text);
      }
      return route.fulfill({ status: 200, json: { isSuccess: true, statusCode: 200, data: true } });
    }
    const dg = path.match(/\/RsvpDesign\/([^/]+)\/design$/i);
    if (dg && method === 'GET') {
      s.log.push(entry);
      const g = dg[1];
      const snapshot = designBody(s, g);
      await wait(g);
      return route.fulfill({ status: 200, json: { isSuccess: true, data: snapshot } });
    }
    if (dg && method === 'POST') {
      s.log.push(entry);
      const g = dg[1];
      s.version[g] += 1;
      return route.fulfill({ status: 200, json: { isSuccess: true, data: designBody(s, g) } });
    }
    const pub = path.match(/\/RsvpDesign\/([^/]+)\/design\/(\d+)\/publish$/i);
    if (pub && method === 'PUT') {
      s.log.push(entry);
      s.live[pub[1]] = Number(pub[2]);
      return route.fulfill({ status: 200, json: { isSuccess: true, data: true } });
    }
    if (method !== 'GET') s.log.push(entry);
    return route.fallback();
  });
}

const CANVAS = (page: Page) => page.locator('[data-tour="designer-canvas"]');
const RIGHT = (page: Page) => page.locator('[data-tour="designer-right-panel"]');
const STATUS = (page: Page) => page.getByTestId('save-status');
const UNDO = (page: Page) => page.getByTitle('Undo (Ctrl+Z)');
const TOOLBAR = (page: Page) => page.locator('header[data-tour="designer-toolbar"]');
const HEADLINE_INPUT = (page: Page) => RIGHT(page).getByPlaceholder('Welcome to our wedding');

/** The block whose selection border is drawn, by its data-block-id. */
async function selectedBlockId(page: Page) {
  return CANVAS(page).evaluate((root) => {
    const hit = Array.from(root.querySelectorAll('[data-block-id]')).find((b) => b.querySelector(':scope > div.border-primary'));
    return hit?.getAttribute('data-block-id') ?? null;
  });
}

async function openDesignerA(page: Page, s: Srv) {
  await gotoAuthenticated(page, '/app/events');
  await install(page, s, 'p1');
  await page.goto('/app/rsvps/designer-v4');
  await expect(STATUS(page)).toHaveText('Draft saved v7', { timeout: 20_000 });
  await expect(CANVAS(page).getByText('A-MARK headline')).toBeVisible();
  await expect(CANVAS(page).getByText('A-MARK question one')).toBeVisible();
}

async function openSecondTab(context: BrowserContext, s: Srv) {
  const page2 = await context.newPage();
  await mockApi(page2);
  await install(page2, s, 'p2');
  await page2.goto('/app/rsvps/designer-v4');
  await expect(STATUS(page2)).toHaveText('Draft saved v7', { timeout: 20_000 });
  return page2;
}

/** Edit one question's text through the real Questions tab, which broadcasts. */
async function editQuestionIn(page2: Page, from: string, to: string) {
  if (!(await page2.getByTestId('questions-tab').isVisible())) await page2.getByTestId('left-tab-questions').click();
  await page2.getByRole('button', { name: `Edit ${from}` }).click();
  await page2.getByLabel('Question text').fill(to);
  await page2.getByRole('button', { name: 'Save question' }).click();
  await expect(page2.getByRole('button', { name: `Edit ${to}` })).toBeVisible();
}

/** An unsaved headline edit, then a new text block (which becomes the selection), both undoable. */
async function makeUnsavedEdits(page: Page, headline: string) {
  await CANVAS(page).getByText('A-MARK headline').click();
  await HEADLINE_INPUT(page).fill(headline);
  await expect(STATUS(page)).toContainText('Unsaved changes');
  await page.getByText('Body paragraph').click();
  await expect(UNDO(page)).toBeEnabled();
  expect(await selectedBlockId(page)).not.toBeNull();
}

const switchTo = async (page: Page, title: string) => {
  // The designer covers the app shell, so drive the shell's switcher directly.
  await page.locator('button[aria-haspopup="listbox"]').first().dispatchEvent('click');
  await page.getByRole('option').filter({ hasText: title }).getByRole('button').dispatchEvent('click');
};

const desktopOnly = (page: Page) => test.skip((page.viewportSize()?.width ?? 0) < 1024, 'the event switcher sits in the desktop navbar');

test.describe('Q07: another tab edits a question', () => {
  test.beforeEach(({ page }) => test.skip((page.viewportSize()?.width ?? 0) < 768, 'side-panel layout (page 2 edits through the Questions tab)'));

  test('the list refreshes; unsaved text, the selection and the undo history survive', async ({ page, context }) => {
    const s = newServer();
    await openDesignerA(page, s);
    await makeUnsavedEdits(page, 'A-MARK headline UNSAVED');
    const selBefore = await selectedBlockId(page);
    const panelBefore = await RIGHT(page).innerText();
    const blocksBefore = await CANVAS(page).locator('[data-block-id]').count();

    const page2 = await openSecondTab(context, s);
    await editQuestionIn(page2, 'A-MARK question two', 'A-MARK question two EDITED');

    // Page 1 gets the new question text without any action by the host.
    await expect(CANVAS(page).getByText('A-MARK question two EDITED')).toBeVisible({ timeout: 20_000 });
    await expect(CANVAS(page).getByText('A-MARK question two', { exact: true })).toHaveCount(0);

    // The unsaved edits were not touched by that refetch.
    await expect(STATUS(page)).toContainText('Unsaved changes');
    await expect(CANVAS(page).getByText('A-MARK headline UNSAVED')).toBeVisible();
    expect(await selectedBlockId(page)).toBe(selBefore);
    expect(await RIGHT(page).innerText()).toBe(panelBefore);
    expect(await CANVAS(page).locator('[data-block-id]').count()).toBe(blocksBefore);
    await expect(UNDO(page)).toBeEnabled();

    // The undo history is intact: one Undo removes only the newest step (the text block).
    await UNDO(page).click();
    await expect(CANVAS(page).locator('[data-block-id]')).toHaveCount(blocksBefore - 1);
    await expect(CANVAS(page).getByText('A-MARK headline UNSAVED')).toBeVisible();
    // Page 1 itself wrote nothing.
    expect(s.log.filter((l) => l.page === 'p1' && l.method !== 'GET' && !/\/User\//.test(l.path))).toEqual([]);
    await page2.close();
  });

  test('with the Questions tab open as well', async ({ page, context }) => {
    const s = newServer();
    await openDesignerA(page, s);
    await makeUnsavedEdits(page, 'A-MARK headline UNSAVED');
    await page.getByTestId('left-tab-questions').click();
    const page2 = await openSecondTab(context, s);
    await editQuestionIn(page2, 'A-MARK question one', 'A-MARK question one EDITED');
    await expect(page.getByTestId('questions-tab').getByText('A-MARK question one EDITED')).toBeVisible({ timeout: 20_000 });
    await expect(CANVAS(page).getByText('A-MARK question one EDITED')).toBeVisible();
    await expect(STATUS(page)).toContainText('Unsaved changes');
    await expect(CANVAS(page).getByText('A-MARK headline UNSAVED')).toBeVisible();
    await page2.close();
  });
});

test.describe('Q07: switching from event A to event B', () => {
  test.beforeEach(({ page }) => desktopOnly(page));

  test('Stay keeps A; Discard opens B; a late A answer never reaches B; B saves only to B', async ({ page, context }) => {
    test.setTimeout(120_000);
    const s = newServer();
    await openDesignerA(page, s);
    await makeUnsavedEdits(page, 'A-MARK headline UNSAVED');
    const page2 = await openSecondTab(context, s);

    // Phase 1: a normal question edit in the other tab reaches page 1 (checked above); do it again here.
    await editQuestionIn(page2, 'A-MARK question two', 'A-MARK question two EDITED');
    await expect(CANVAS(page).getByText('A-MARK question two EDITED')).toBeVisible({ timeout: 20_000 });

    // Phase 2: make A's answers slow, then trigger another refresh of A in page 1.
    const hold = armHold(s, A);
    const marker = s.log.length;
    await editQuestionIn(page2, 'A-MARK question two EDITED', 'A-MARK question two LATE');
    await expect.poll(() => hold.held, { timeout: 20_000 }).toBeGreaterThan(0);
    expect(s.log.slice(marker).some((l) => l.page === 'p1' && l.method === 'GET' && l.guid === A)).toBe(true);

    // Cancel path: the prompt appears, Stay keeps A with everything unsaved.
    await switchTo(page, EVENT_B.title);
    const dialog = page.getByTestId('switch-event-dialog');
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: process.env.R_EVIDENCE ? `${process.env.R_EVIDENCE}/cross-event-unsaved-prompt.png` : undefined, scale: 'device' });
    await dialog.getByRole('button', { name: 'Stay on this event' }).click();
    await expect(dialog).toBeHidden();
    await expect(STATUS(page)).toContainText('Unsaved changes');
    await expect(CANVAS(page).getByText('A-MARK headline UNSAVED')).toBeVisible();
    await expect(TOOLBAR(page)).toContainText('A-MARK Wedding');
    expect(await page.evaluate(() => localStorage.getItem('eventId'))).toBe(A);
    expect(s.log.filter((l) => l.page === 'p1' && l.method !== 'GET' && !/\/User\//.test(l.path))).toEqual([]);

    // Confirm path: Discard and switch while A's answer is still in flight.
    await switchTo(page, EVENT_B.title);
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    await dialog.getByRole('button', { name: 'Discard and switch' }).click();
    await expect(dialog).toBeHidden();
    await expect(TOOLBAR(page)).toContainText('B-MARK Birthday');
    await expect(STATUS(page)).toHaveText('Draft saved v3', { timeout: 20_000 });
    await expect(CANVAS(page).getByText('B-MARK headline')).toBeVisible();
    await expect(CANVAS(page).getByText('B-MARK question one')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('eventId'))).toBe(B);

    // Release the late A answer. Nothing of A may appear in B.
    hold.release();
    await page.waitForTimeout(800);
    const body = CANVAS(page);
    await expect(body.getByText('B-MARK headline')).toBeVisible();
    await expect(body).not.toContainText('A-MARK');
    await expect(TOOLBAR(page)).not.toContainText('A-MARK');
    await expect(STATUS(page)).toHaveText('Draft saved v3');
    await expect(UNDO(page)).toBeDisabled(); // B starts with a clean history, not A's
    expect(await selectedBlockId(page)).toBeNull();
    await page.screenshot({ path: process.env.R_EVIDENCE ? `${process.env.R_EVIDENCE}/cross-event-after-switch.png` : undefined, scale: 'device' });

    // Save B: one design POST, to B, version 3 -> 4. Then publish: link and version are B's.
    await page.getByText('Body paragraph').click();
    await expect(STATUS(page)).toContainText('Unsaved changes');
    const before = s.log.length;
    await page.locator('[data-tour="designer-save"]').click();
    await expect(STATUS(page)).toHaveText('Draft saved v4');
    await page.getByRole('button', { name: 'Publish & Share' }).click();
    await expect(page.getByTestId('share-panel')).toBeVisible();
    await expect(STATUS(page)).toHaveText('Published v5');
    const panel = page.getByTestId('share-panel');
    const link = panel.getByRole('link', { name: 'Open live invitation' });
    await expect(link).toHaveAttribute('href', /\/rsvp\/b-mark-slug$/);
    expect(await link.getAttribute('href')).not.toContain('a-mark-slug');
    expect(await panel.locator('input').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value).join(' '))).not.toContain('a-mark-slug');

    const writes = s.log.slice(before).filter((l) => l.method !== 'GET');
    expect(writes.map((w) => `${w.method} ${w.path.replace(B, '<B>')}`)).toEqual([
      'POST /RsvpDesign/<B>/design', // Save draft: v3 -> v4
      'POST /RsvpDesign/<B>/design', // Publish & Share saves the exact version it publishes: v5
      'PUT /RsvpDesign/<B>/design/5/publish',
    ]);
    // From the very start, page 1 never wrote to A, and never asked for B's design with A's id.
    const p1Writes = s.log.filter((l) => l.page === 'p1' && l.method !== 'GET' && !/\/User\//.test(l.path));
    expect(p1Writes.every((w) => w.guid === B)).toBe(true);
    expect(s.version[A]).toBe(7);
    expect(s.live[A]).toBeNull();
    // After the switch no request of page 1 carries A's GUID, except answers already in flight.
    const afterSwitch = s.log.slice(before).filter((l) => l.page === 'p1');
    expect(afterSwitch.filter((l) => l.guid === A)).toEqual([]);
    await page2.close();
  });
});

test.describe('Q07: notifications and the foreground while B is open', () => {
  test.beforeEach(({ page }) => desktopOnly(page));

  /** Page 1 and page 2 both open A; then page 1 moves to B (clean, so no prompt). */
  async function bOpenInPage1(page: Page, context: BrowserContext, s: Srv) {
    await openDesignerA(page, s);
    const page2 = await openSecondTab(context, s);
    await switchTo(page, EVENT_B.title);
    await expect(TOOLBAR(page)).toContainText('B-MARK Birthday', { timeout: 20_000 });
    await expect(STATUS(page)).toHaveText('Draft saved v3', { timeout: 20_000 });
    await expect(CANVAS(page).getByText('B-MARK question one')).toBeVisible();
    return page2;
  }

  test('a question notification for A does not fetch or show A while B is open', async ({ page, context }) => {
    const s = newServer();
    const page2 = await bOpenInPage1(page, context, s);
    await page.getByTestId('left-tab-questions').click(); // the panel runs its own live sync as well
    await expect(page.getByTestId('questions-tab').getByText('B-MARK question one')).toBeVisible();
    await page.waitForTimeout(500);
    const marker = s.log.length;

    // Another tab edits A's question: a real write and a real BroadcastChannel message for A.
    await editQuestionIn(page2, 'A-MARK question two', 'A-MARK question two NOTIFIED');
    // Also the raw message, as other tabs of an older build would send it.
    await page2.evaluate((g) => { const c = new BroadcastChannel('mbd-questions'); c.postMessage({ type: 'questions-changed', eventGuid: g }); c.close(); }, A);
    await page.waitForTimeout(1200);

    const p1 = s.log.slice(marker).filter((l) => l.page === 'p1');
    expect(p1.filter((l) => l.guid === A)).toEqual([]);
    await expect(page.locator('body')).not.toContainText('A-MARK');
    await expect(page.locator('body')).not.toContainText('NOTIFIED');
    await expect(CANVAS(page).getByText('B-MARK question one')).toBeVisible();
    await expect(page.getByTestId('questions-tab').getByText('B-MARK question one')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('eventId'))).toBe(B);
    await page2.close();
  });

  test('coming back to the foreground refetches the current event only', async ({ page, context }) => {
    const s = newServer();
    const page2 = await bOpenInPage1(page, context, s);
    await page2.close();
    await page.waitForTimeout(500);

    // B's list changes on the server while this tab is in the background.
    s.questions[B][0].text = 'B-MARK question one CHANGED';
    const marker = s.log.length;
    await page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
    });
    await expect(CANVAS(page).getByText('B-MARK question one CHANGED')).toBeVisible({ timeout: 20_000 });
    const p1 = s.log.slice(marker).filter((l) => l.page === 'p1');
    expect(p1.some((l) => l.method === 'GET' && l.guid === B && /GetQuestions/.test(l.path))).toBe(true);
    expect(p1.filter((l) => l.guid === A)).toEqual([]);
    await expect(page.locator('body')).not.toContainText('A-MARK');
  });
});
