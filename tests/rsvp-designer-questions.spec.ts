/**
 * P1: question editing inside the RSVP designer (spec 5.1 items 3-7, 6.1, 6.2;
 * checks Q02, Q06, Q07, D01).
 *
 * MOCKED: one stateful in-memory server stands in for the questions API and the
 * design API, and records every write so a test can prove what was (and was
 * not) sent. No real backend is touched.
 *
 * Rules these tests pin down:
 * - question writes are API writes, never design edits: not in the undo stack,
 *   not in the unsaved fingerprint;
 * - opening the designer never writes (no write-back for legacy designs);
 * - a question the guest page asks once is shown once on the canvas.
 */
import { test, expect, type Page } from '@playwright/test';
import { gotoAuthenticated, MOCK_EVENT_GUID, openQuestionIdeas } from './helpers';

type Q = {
  questionId: number;
  eventGuid: string;
  text: string;
  type: number;
  options: string;
  order: number;
  isRequired: boolean;
  isActive: boolean;
  isDeleted?: boolean;
};

type Block = Record<string, unknown>;

interface Srv {
  questions: Q[];
  blocks: Block[];
  nextId: number;
  designPosts: number;
  questionWrites: { path: string; body: Record<string, unknown> }[];
}

const q = (id: number, text: string, extra: Partial<Q> = {}): Q => ({
  questionId: id,
  eventGuid: MOCK_EVENT_GUID,
  text,
  type: 0,
  options: '',
  order: id,
  isRequired: false,
  isActive: true,
  ...extra,
});

const HEADLINE: Block = { id: 'hl1', type: 'headline', title: 'Server headline', subtitle: 'Save the date', align: 'center', accent: 'text-white' };
const ATTENDANCE: Block = { id: 'att1', type: 'attendance', title: 'Will you be attending?', subtitle: '' };
const GUEST_DETAILS: Block = {
  id: 'gd1', type: 'guestDetails', title: 'Your details', subtitle: '',
  showFields: { name: true, phone: true, pax: true, remarks: true },
};
const FORM_FIELD = (id: string, questionId: string): Block => ({ id, type: 'formField', questionId, label: '' });

function designBody(blocks: Block[]) {
  return {
    rsvpDesignId: 1,
    eventGuid: MOCK_EVENT_GUID,
    eventId: 1,
    designerVersion: 4,
    version: 3,
    isPublished: false,
    isDraft: true,
    shareToken: null,
    lastUpdated: '2026-12-01T10:00:00Z',
    design: {
      blocks,
      theme: { background: { type: 'color', color: '#0f172a', assetUrl: '' }, accentColor: '#f97316', overlayOpacity: 0.3 },
      layout: { width: 0, maxHeight: 0 },
      flowPreset: 'serene',
      previewModes: ['mobile', 'desktop'],
    },
  };
}

async function openDesigner(page: Page, init: Partial<Srv> = {}): Promise<Srv> {
  const s: Srv = {
    questions: [],
    blocks: [HEADLINE, ATTENDANCE, GUEST_DETAILS],
    nextId: 100,
    designPosts: 0,
    questionWrites: [],
    ...init,
  };
  await gotoAuthenticated(page, '/app/events');
  await page.route('**/__mock_api__/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const method = req.method();
    let body: Record<string, unknown> = {};
    if (method === 'POST') {
      try { body = JSON.parse(req.postData() || '{}'); } catch { body = {}; }
    }
    if (/\/question\/GetQuestions\//i.test(path)) {
      return route.fulfill({ status: 200, json: { isSuccess: true, data: s.questions.filter((x) => !x.isDeleted) } });
    }
    if (/\/question\/(Create|Update|Activate|Deactivate|Delete)/i.test(path) && method === 'POST') {
      s.questionWrites.push({ path, body });
      if (/Create/i.test(path)) {
        const nid = s.nextId++;
        s.questions.push({
          questionId: nid, eventGuid: MOCK_EVENT_GUID, text: String(body.text), type: Number(body.type),
          options: String(body.options ?? ''), order: Number(body.order), isRequired: !!body.isRequired, isActive: true,
        });
        return route.fulfill({ status: 200, json: { isSuccess: true, statusCode: 200, data: nid } });
      }
      return route.fulfill({ status: 200, json: { isSuccess: true, statusCode: 200, data: true } });
    }
    if (/\/RsvpDesign\/[^/]+\/design$/i.test(path) && method === 'GET') {
      return route.fulfill({ status: 200, json: { isSuccess: true, data: designBody(s.blocks) } });
    }
    if (/\/RsvpDesign\/[^/]+\/design$/i.test(path) && method === 'POST') {
      s.designPosts += 1;
      return route.fulfill({ status: 200, json: { isSuccess: true, data: { ...designBody(s.blocks), version: 4 } } });
    }
    return route.fallback();
  });
  await page.goto('/app/rsvps/designer-v4');
  await expect(page.getByTestId('save-status')).toContainText(/Draft saved v3/, { timeout: 20_000 });
  return s;
}

const CANVAS = (page: Page) => page.locator('[data-tour="designer-canvas"]');
const STATUS = (page: Page) => page.getByTestId('save-status');
const TAB = (page: Page) => page.getByTestId('left-tab-questions');
const canvasQuestions = (page: Page) => CANVAS(page).locator('[data-canvas-question]');
const questionWrites = (s: Srv, re: RegExp) => s.questionWrites.filter((w) => re.test(w.path));

test.describe('Designer Questions tab (desktop)', () => {
  // The side-panel layout is the desktop one; narrow screens use the drawer (covered below).
  test.beforeEach(({ page }) => {
    test.skip((page.viewportSize()?.width ?? 0) < 768, 'desktop side-panel layout only');
  });

  test('add a question from an idea: the canvas shows it once, the design stays clean, Undo leaves it', async ({ page }) => {
    const s = await openDesigner(page, { questions: [q(1, 'Any dietary needs?')] });
    await expect(canvasQuestions(page)).toHaveCount(1);

    await TAB(page).click();
    const panel = page.getByTestId('questions-tab');
    await expect(panel.getByText('Ask each question once per party')).toBeVisible();
    await openQuestionIdeas(page);
    await panel.getByRole('button', { name: '+ Transport' }).click();
    // Opening an idea creates nothing; only Save question writes.
    expect(questionWrites(s, /Create/i)).toHaveLength(0);
    const text = await page.getByLabel('Question text').inputValue();
    expect(text.length).toBeGreaterThan(3);
    await page.getByRole('button', { name: 'Save question' }).click();

    await expect(canvasQuestions(page)).toHaveCount(2);
    await expect(CANVAS(page).getByText(text)).toHaveCount(1);
    expect(questionWrites(s, /Create/i)).toHaveLength(1);

    // A question write is not a design edit.
    await expect(STATUS(page)).not.toContainText('Unsaved changes');
    await expect(STATUS(page)).toContainText('Draft saved v3');
    // The write left no history entry, so there is nothing to undo.
    await expect(page.getByTitle('Undo (Ctrl+Z)')).toBeDisabled();
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Control+z');
    await expect(canvasQuestions(page)).toHaveCount(2);
    expect(s.designPosts).toBe(0);
  });

  test('the new question scrolls into view on the canvas without resetting selection or zoom', async ({ page }) => {
    const s = await openDesigner(page, {
      questions: Array.from({ length: 12 }, (_, i) => q(i + 1, `Existing question number ${i + 1}`)),
    });
    await page.getByTitle('Zoom in').click();
    await expect(page.getByText('110%').first()).toBeVisible();
    await TAB(page).click();
    await openQuestionIdeas(page);
    await page.getByTestId('questions-tab').getByRole('button', { name: '+ Parking' }).click();
    const text = await page.getByLabel('Question text').inputValue();
    await page.getByRole('button', { name: 'Save question' }).click();
    const row = CANVAS(page).getByText(text);
    await expect(row).toBeVisible();
    await expect(row).toBeInViewport({ timeout: 5_000 });
    await expect(page.getByText('110%').first()).toBeVisible();
    await expect(CANVAS(page).locator('p', { hasText: /editing/ }).first()).toContainText('Guest details');
    expect(s.designPosts).toBe(0);
  });

  test('clicking Questions selects the RSVP section; Edit questions in its properties reopens the tab', async ({ page }) => {
    await openDesigner(page);
    await TAB(page).click();
    await expect(page.getByTestId('questions-tab')).toBeVisible();
    await expect(CANVAS(page).locator('p', { hasText: /editing/ }).first()).toContainText('Guest details');
    await expect(page.getByTestId('edit-questions')).toBeVisible();

    await page.getByTestId('left-tab-blocks').click();
    await expect(page.getByTestId('questions-tab')).toHaveCount(0);
    await page.getByTestId('edit-questions').click();
    await expect(page.getByTestId('questions-tab')).toBeVisible();
  });

  test('no RSVP section: Add RSVP section adds exactly one, dirties the design, writes nothing until Save, and undoes', async ({ page }) => {
    const s = await openDesigner(page, { blocks: [HEADLINE, ATTENDANCE] });
    await TAB(page).click();
    await expect(page.getByTestId('no-rsvp-section')).toBeVisible();
    await expect(STATUS(page)).not.toContainText('Unsaved changes');

    await page.getByTestId('add-rsvp-section').click();
    await expect(page.getByTestId('no-rsvp-section')).toHaveCount(0);
    await expect(STATUS(page)).toContainText('Unsaved changes');
    expect(await CANVAS(page).locator('[data-block-id]').count()).toBe(3);
    await expect(CANVAS(page).getByText('Guest Information')).toHaveCount(1);
    expect(s.designPosts).toBe(0);

    // A normal design edit: Undo takes it away again and the prompt returns.
    await page.getByTitle('Undo (Ctrl+Z)').click();
    await expect(page.getByTestId('no-rsvp-section')).toBeVisible();
    await expect(STATUS(page)).not.toContainText('Unsaved changes');
    await page.getByTestId('add-rsvp-section').click();
    await expect(CANVAS(page).getByText('Guest Information')).toHaveCount(1);

    // Save is what writes, once.
    await page.locator('[data-tour="designer-save"]').click();
    await expect.poll(() => s.designPosts).toBe(1);
  });

  test('opening a legacy design with no RSVP section writes nothing', async ({ page }) => {
    const s = await openDesigner(page, { blocks: [HEADLINE], questions: [q(1, 'Legacy Q')] });
    await page.waitForTimeout(800);
    expect(s.designPosts).toBe(0);
    expect(s.questionWrites).toHaveLength(0);
    await expect(STATUS(page)).not.toContainText('Unsaved changes');
  });

  test('legacy standalone block + same question renders once, at the legacy position', async ({ page }) => {
    await openDesigner(page, {
      blocks: [HEADLINE, FORM_FIELD('ff1', '1'), ATTENDANCE, GUEST_DETAILS],
      questions: [q(1, 'Song request please'), q(2, 'Parking needed?')],
    });
    await expect(CANVAS(page).getByText('Song request please')).toHaveCount(1);
    await expect(CANVAS(page).getByText('Parking needed?')).toHaveCount(1);
    // The standalone block comes before the RSVP section on the canvas.
    const order = await CANVAS(page).locator('[data-canvas-question]').evaluateAll((els) => els.map((e) => e.getAttribute('data-canvas-question')));
    expect(order).toEqual(['1', '2']);
  });

  test('two standalone blocks for one question: the extra copy is marked, not a second input', async ({ page }) => {
    await openDesigner(page, {
      blocks: [HEADLINE, FORM_FIELD('ff1', '1'), FORM_FIELD('ff2', '1'), ATTENDANCE, GUEST_DETAILS],
      questions: [q(1, 'Song request please')],
    });
    await expect(canvasQuestions(page)).toHaveCount(1);
    await expect(CANVAS(page).getByText('Duplicate, not shown to guests')).toHaveCount(1);
  });

  test('a duplicate RSVP section never asks the questions twice and says so', async ({ page }) => {
    await openDesigner(page, {
      blocks: [HEADLINE, ATTENDANCE, GUEST_DETAILS, { ...GUEST_DETAILS, id: 'gd2', title: 'Second form' }],
      questions: [q(1, 'Only once please')],
    });
    await expect(CANVAS(page).getByText('Only once please')).toHaveCount(1);
    await expect(page.getByTestId('canvas-duplicate-rsvp-note')).toHaveCount(1);
  });

  test('hidden and deleted questions are not inputs on the canvas; the properties panel explains', async ({ page }) => {
    await openDesigner(page, {
      questions: [q(1, 'Visible one'), q(2, 'Secret hidden one', { isActive: false }), q(3, 'Gone one', { isDeleted: true })],
    });
    await expect(CANVAS(page).getByText('Visible one')).toHaveCount(1);
    await expect(CANVAS(page).getByText('Secret hidden one')).toHaveCount(0);
    await expect(CANVAS(page).getByText('Gone one')).toHaveCount(0);
    await CANVAS(page).getByText('Your details').click();
    await expect(page.getByText('1 hidden question is not shown to guests.')).toBeVisible();
  });

  test('unsaved inline question form: switching tab asks Keep editing / Discard', async ({ page }) => {
    const s = await openDesigner(page);
    await TAB(page).click();
    await page.getByTestId('questions-tab').getByRole('button', { name: 'Add question' }).click();
    await page.getByLabel('Question text').fill('Half typed');

    await page.getByTestId('left-tab-blocks').click();
    const dlg = page.getByTestId('question-discard-dialog');
    await expect(dlg).toBeVisible();
    await dlg.getByRole('button', { name: 'Keep editing' }).click();
    await expect(page.getByLabel('Question text')).toHaveValue('Half typed');

    await page.getByTestId('left-tab-blocks').click();
    await page.getByTestId('question-discard-dialog').getByRole('button', { name: 'Discard' }).click();
    await expect(page.getByTestId('questions-tab')).toHaveCount(0);
    expect(questionWrites(s, /Create/i)).toHaveLength(0);

    // Nothing typed: no prompt.
    await TAB(page).click();
    await page.getByTestId('questions-tab').getByRole('button', { name: 'Add question' }).click();
    await page.getByTestId('left-tab-blocks').click();
    await expect(page.getByTestId('question-discard-dialog')).toHaveCount(0);
    await expect(page.getByTestId('questions-tab')).toHaveCount(0);
  });

  test('unsaved inline question form: Close asks before leaving the designer', async ({ page }) => {
    await openDesigner(page);
    await TAB(page).click();
    await page.getByTestId('questions-tab').getByRole('button', { name: 'Add question' }).click();
    await page.getByLabel('Question text').fill('Half typed');
    await page.getByTitle('Close').click();
    const dlg = page.getByTestId('leave-dialog');
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText('unfinished question');
    await dlg.getByRole('button', { name: 'Stay' }).click();
    await expect(page.getByLabel('Question text')).toHaveValue('Half typed');
  });
});

test.describe('Designer Questions drawer (narrow)', () => {
  test.use({ viewport: { width: 390, height: 800 } });

  test('opens from the tab, scrolls, closes with focus back on the trigger', async ({ page }) => {
    await openDesigner(page, { questions: [q(1, 'A')] });
    const trigger = TAB(page);
    await trigger.click();
    const drawer = page.getByTestId('questions-drawer');
    await expect(drawer).toBeVisible();
    await expect(drawer.getByText('Ask each question once per party')).toBeVisible();
    // Not also rendered in the aside.
    await expect(page.getByTestId('questions-tab')).toHaveCount(0);
    const box = await drawer.boundingBox();
    expect(box!.y + box!.height).toBeLessThanOrEqual(800 + 1);
    expect(box!.height).toBeLessThanOrEqual(800 * 0.86);

    await drawer.getByRole('button', { name: 'Close questions' }).click();
    await expect(drawer).toHaveCount(0);
    await expect(trigger).toBeFocused();

    // Escape closes too.
    await trigger.click();
    await expect(drawer).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);
  });

  test('closing the drawer with a half-typed question asks first', async ({ page }) => {
    await openDesigner(page);
    await TAB(page).click();
    const drawer = page.getByTestId('questions-drawer');
    await drawer.getByRole('button', { name: 'Add question' }).click();
    await page.getByLabel('Question text').fill('Half typed');
    await drawer.getByRole('button', { name: 'Close questions' }).click();
    const dlg = page.getByTestId('question-discard-dialog');
    await expect(dlg).toBeVisible();
    await dlg.getByRole('button', { name: 'Keep editing' }).click();
    await expect(drawer).toBeVisible();
    await drawer.getByRole('button', { name: 'Close questions' }).click();
    await page.getByTestId('question-discard-dialog').getByRole('button', { name: 'Discard' }).click();
    await expect(drawer).toHaveCount(0);
  });

  test('the More menu opens the drawer too', async ({ page }) => {
    await openDesigner(page);
    await page.getByTestId('more-trigger').click();
    await page.getByTestId('more-questions').click();
    await expect(page.getByTestId('questions-drawer')).toBeVisible();
  });
});
