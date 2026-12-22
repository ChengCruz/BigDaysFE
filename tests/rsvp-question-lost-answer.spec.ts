/**
 * R-008 (final review): a question write that was SENT but whose answer was
 * lost (the connection dropped after the server got it). All mocked.
 *
 * Three cases are told apart: offline before sending (covered by
 * rsvp-question-outer-discard and rsvp-question-dialog-after-save), a refusal
 * the server sent, and "sent, outcome unknown". For the last one the page reads
 * the question list back from the server before saying anything:
 * - the write is there (for a create: a NEW id with the same content, never a
 *   same-name match alone): treated as done, once;
 * - a read started after the write does not show it: "looks like it wasn't
 *   saved, you can save again" (one read is not proof, so never "definitely");
 * - the list cannot be read: a "check first" message, and no one-click second
 *   Save until a check settles it.
 * Nothing is ever re-sent by itself.
 *
 * Closure review: only a read that starts after the lost answer settles the
 * check (A1); while a write is unconfirmed only Check again may run in that
 * editor (A2) and its content is paused, so nothing typed is dropped (A3).
 *
 * The drop is simulated by a route over the designer mock: it applies the write
 * to the mock server (or not), then aborts the request.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { openDesignerV4, q, type Srv } from './designer-v4-mock';
import { MOCK_EVENT_GUID } from './helpers';

const isNarrow = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;
const scope = (page: Page) => (isNarrow(page) ? page.getByTestId('questions-drawer') : page);
const HIDDEN = 'Old shuttle question';

type Kind = 'Create' | 'Update' | 'Activate' | 'Deactivate' | 'Delete';
interface Net {
  /** Writes of these kinds are applied to the server, then their answer is lost. */
  dropApplied: Set<Kind>;
  /** Writes of these kinds are lost before the server applies them. */
  dropUnapplied: Set<Kind>;
  /** GetQuestions answers 500 while true. */
  listDown: boolean;
  /** Question ids whose Update is refused (guests answered). */
  answered: Set<number>;
  sent: { kind: Kind; body: Record<string, unknown> }[];
  /** Order of list reads and writes as they reached the server. */
  log: ('List' | Kind)[];
  /**
   * From now until the next write arrives, every list read answers with the list
   * as it was when it ARRIVED, and only once released (older reads still in
   * flight). Reads arriving after that write pass as usual.
   */
  holdListsUntilWrite: () => { arrived: Promise<void>; held: () => number; release: () => void };
}

async function lossy(page: Page, s: Srv): Promise<Net> {
  let hold: { arrived: () => void; gate: Promise<void>; count: number; open: boolean } | null = null;
  const n: Net = {
    dropApplied: new Set(), dropUnapplied: new Set(), listDown: false, answered: new Set(), sent: [], log: [],
    holdListsUntilWrite: () => {
      let arrived!: () => void;
      let release!: () => void;
      const a = new Promise<void>((r) => { arrived = r; });
      const gate = new Promise<void>((r) => { release = r; });
      const h = { arrived, gate, count: 0, open: true };
      hold = h;
      return { arrived: a, held: () => h.count, release };
    },
  };
  await page.route('**/__mock_api__/**', async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (/\/question\/GetQuestions\//i.test(path)) {
      n.log.push('List');
      if (n.listDown) return route.fulfill({ status: 500, json: { isSuccess: false, message: 'down' } });
      if (hold && hold.open) {
        const h = hold;
        h.count += 1;
        // The list as it is now, before any later write: an older answer arriving late.
        const data = s.questions.filter((x) => !x.isDeleted).map((x) => ({ ...x }));
        h.arrived();
        await h.gate;
        return route.fulfill({ status: 200, json: { isSuccess: true, data } }).catch(() => undefined);
      }
      return route.fallback();
    }
    const m = path.match(/\/question\/(Create|Update|Activate|Deactivate|Delete)$/i);
    if (!m || req.method() !== 'POST') return route.fallback();
    const kind = (m[1][0].toUpperCase() + m[1].slice(1).toLowerCase()) as Kind;
    const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
    n.sent.push({ kind, body });
    n.log.push(kind);
    if (hold) hold.open = false;
    const id = Number(body.questionId);
    if (kind === 'Update' && n.answered.has(id)) {
      return route.fulfill({ status: 200, json: { isSuccess: false, statusCode: 422, message: "This question can't be edited because guests have already answered it." } });
    }
    if (n.dropUnapplied.has(kind)) return route.abort('failed');
    if (!n.dropApplied.has(kind)) return route.fallback();
    // The server commits the write ...
    if (kind === 'Create') {
      const nid = s.nextId++;
      s.questions.push({
        questionId: nid, eventGuid: MOCK_EVENT_GUID, text: String(body.text), type: Number(body.type),
        options: String(body.options ?? ''), order: Number(body.order), isRequired: !!body.isRequired, isActive: true,
      });
    } else {
      s.questions = s.questions.map((x) => (x.questionId !== id ? x
        : kind === 'Activate' ? { ...x, isActive: true }
        : kind === 'Deactivate' ? { ...x, isActive: false }
        : kind === 'Delete' ? { ...x, isDeleted: true }
        : { ...x, text: String(body.text ?? x.text) }));
    }
    // ... and the answer never arrives.
    return route.abort('failed');
  });
  return n;
}

const sent = (n: Net, kind: Kind) => n.sent.filter((x) => x.kind === kind).length;
/** A lost answer must never be followed by a write the host did not ask for. */
async function expectNoResend(page: Page, n: Net, kind: Kind, count: number) {
  await page.waitForTimeout(1500);
  expect(sent(n, kind)).toBe(count);
}

async function open(page: Page, init?: Parameters<typeof openDesignerV4>[1]) {
  const s = await openDesignerV4(page, init);
  const n = await lossy(page, s);
  await page.getByTestId('left-tab-questions').click();
  await expect(scope(page).getByRole('button', { name: 'Add question' })).toBeVisible();
  return { s, n };
}

async function typeNew(page: Page, text: string) {
  await scope(page).getByRole('button', { name: 'Add question' }).click();
  await scope(page).getByLabel('Question text').fill(text);
}
const SAVE = (page: Page) => scope(page).getByRole('button', { name: /^(Save question|Saving…)$/ });

test.describe('R-008: a question create whose answer was lost', () => {
  test('applied on the server: treated as saved once, the list shows one copy, nothing re-sent', async ({ page }) => {
    const { s, n } = await open(page);
    n.dropApplied.add('Create');
    await typeNew(page, 'Need a shuttle?');
    await SAVE(page).click();
    await expect(scope(page).getByText('Question saved. It is live on your RSVP now.')).toBeVisible();
    await expect(scope(page).getByLabel('Question text')).toHaveCount(0);
    await expect(scope(page).getByRole('button', { name: 'Edit Need a shuttle?' })).toHaveCount(1);
    await expectNoResend(page, n, 'Create', 1);
    expect(s.questions.filter((x) => x.text === 'Need a shuttle?')).toHaveLength(1);
  });

  test('a same-name question that already existed is not taken as proof', async ({ page }) => {
    // "Song request" exists already (id 3). The lost create did not land, so the page must not call it saved.
    const { s, n } = await open(page);
    n.dropUnapplied.add('Create');
    await typeNew(page, 'Song request');
    await SAVE(page).click();
    await expect(scope(page).getByText(/doesn’t show this change, so it looks like it wasn’t saved/)).toBeVisible();
    await expect(scope(page).getByLabel('Question text')).toHaveValue('Song request');
    expect(s.questions.filter((x) => x.text === 'Song request')).toHaveLength(1);
    await expectNoResend(page, n, 'Create', 1);
  });

  test('not applied: says it was not saved, keeps the text, and an explicit second Save writes it once', async ({ page }) => {
    const { s, n } = await open(page);
    n.dropUnapplied.add('Create');
    await typeNew(page, 'Need parking?');
    await SAVE(page).click();
    await expect(scope(page).getByText(/checked just now, doesn’t show this change, so it looks like it wasn’t saved\. Your text is kept: you can save again\./)).toBeVisible();
    await expect(scope(page).getByLabel('Question text')).toHaveValue('Need parking?');
    await expectNoResend(page, n, 'Create', 1);

    n.dropUnapplied.clear();
    await expect(SAVE(page)).toBeEnabled();
    await SAVE(page).click();
    await expect(scope(page).getByText('Question saved. It is live on your RSVP now.')).toBeVisible();
    expect(sent(n, 'Create')).toBe(2);
    expect(s.questions.filter((x) => x.text === 'Need parking?')).toHaveLength(1);
  });

  test('list unreadable: a check-first message, no second Save until Check again settles it', async ({ page }) => {
    const { s, n } = await open(page);
    n.dropApplied.add('Create');
    n.listDown = true;
    await typeNew(page, 'Bringing kids?');
    await SAVE(page).click();
    const panel = scope(page).getByTestId('question-unconfirmed');
    await expect(panel).toBeVisible();
    await expect(scope(page).getByText(/may already be saved\. Use Check again before saving, so it isn’t added twice/)).toBeVisible();
    await expect(SAVE(page)).toBeDisabled();
    // A3: the content is paused, so nothing typed now can vanish when the check settles.
    const text = scope(page).getByLabel('Question text');
    await expect(text).toHaveValue('Bringing kids?');
    await expect(text).toBeDisabled();
    await expect(scope(page).getByLabel('Answer format')).toBeDisabled();
    await expect(scope(page).getByLabel('Required (guests must answer)')).toBeDisabled();
    await text.click({ force: true }).catch(() => undefined);
    await page.keyboard.type(' (edited)');
    await expect(text).toHaveValue('Bringing kids?');
    await expectNoResend(page, n, 'Create', 1);

    // A phone rotated (or a window resized) across the breakpoint: still paused, text kept.
    const wide = !isNarrow(page);
    const back = page.viewportSize()!;
    await page.setViewportSize(wide ? { width: 390, height: 844 } : { width: 1280, height: 800 });
    await expect(scope(page).getByTestId('question-unconfirmed')).toBeVisible();
    await expect(scope(page).getByLabel('Question text')).toHaveValue('Bringing kids?');
    await expect(scope(page).getByLabel('Question text')).toBeDisabled();
    await expect(SAVE(page)).toBeDisabled();
    await page.setViewportSize(back);
    await expect(scope(page).getByLabel('Question text')).toHaveValue('Bringing kids?');
    await expect(scope(page).getByLabel('Question text')).toBeDisabled();

    // Still down: still unknown, still no Save.
    await panel.getByRole('button', { name: 'Check again' }).click();
    await expect(panel).toBeVisible();
    await expect(SAVE(page)).toBeDisabled();

    n.listDown = false;
    await panel.getByRole('button', { name: 'Check again' }).click();
    await expect(scope(page).getByText('Question saved. It is live on your RSVP now.')).toBeVisible();
    await expect(scope(page).getByRole('button', { name: 'Edit Bringing kids?' })).toHaveCount(1);
    expect(sent(n, 'Create')).toBe(1);
    expect(s.questions.filter((x) => x.text.startsWith('Bringing kids?'))).toHaveLength(1);
    expect(s.questions.find((x) => x.text.startsWith('Bringing kids?'))?.text).toBe('Bringing kids?');
  });

  test('A1: a list read already in flight before the write does not settle the check', async ({ page }) => {
    const { s, n } = await open(page);
    await typeNew(page, 'Need a shuttle?');
    // A background refetch (focus) leaves now, before the write, and is held.
    const old = n.holdListsUntilWrite();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await old.arrived;
    await page.waitForTimeout(300);
    expect(old.held()).toBeGreaterThan(0);
    n.dropApplied.add('Create');
    await SAVE(page).click();
    // Settled by a read sent after the write, while the older read is still held.
    await expect(scope(page).getByText('Question saved. It is live on your RSVP now.')).toBeVisible();
    const createAt = n.log.indexOf('Create');
    expect(createAt).toBeGreaterThan(-1);
    expect(n.log.slice(createAt + 1)).toContain('List');
    // The older list (without the question) arrives late: it neither decides nor overwrites.
    old.release();
    await expectNoResend(page, n, 'Create', 1);
    await expect(scope(page).getByText(/looks like it wasn’t saved/)).toHaveCount(0);
    await expect(scope(page).getByRole('button', { name: 'Edit Need a shuttle?' })).toHaveCount(1);
    expect(s.questions.filter((x) => x.text === 'Need a shuttle?')).toHaveLength(1);
  });

  test('list unreadable, then the check finds nothing: Save comes back and the text is kept', async ({ page }) => {
    const { n } = await open(page);
    n.dropUnapplied.add('Create');
    n.listDown = true;
    await typeNew(page, 'Arriving by train?');
    await SAVE(page).click();
    const panel = scope(page).getByTestId('question-unconfirmed');
    await expect(panel).toBeVisible();
    await expect(SAVE(page)).toBeDisabled();
    n.listDown = false;
    await panel.getByRole('button', { name: 'Check again' }).click();
    await expect(scope(page).getByText(/so it looks like it wasn’t saved\. Your text is kept: you can save again\./)).toBeVisible();
    await expect(panel).toHaveCount(0);
    await expect(SAVE(page)).toBeEnabled();
    await expect(scope(page).getByLabel('Question text')).toHaveValue('Arriving by train?');
    expect(sent(n, 'Create')).toBe(1);
  });
});

test.describe('R-008: replacement, restore and delete-for-good whose answer was lost', () => {
  const init = () => ({ questions: [q(1, 'Dietary preference'), q(2, 'Any allergies?'), q(4, HIDDEN, { isActive: false })] });

  async function refuseEdit(page: Page, n: Net) {
    n.answered.add(1);
    await scope(page).getByRole('button', { name: 'Edit Dietary preference' }).click();
    await scope(page).getByLabel('Question text').fill('Dietary needs');
    await SAVE(page).click();
    await expect(scope(page).getByText(/guests already answered it/)).toBeVisible();
  }

  test('replacement applied on the server: reported as created once', async ({ page }) => {
    const { s, n } = await open(page, init());
    await refuseEdit(page, n);
    n.dropApplied.add('Create');
    await scope(page).getByRole('button', { name: 'Create replacement' }).click();
    await expect(scope(page).getByText('Question saved. It is live on your RSVP now.')).toBeVisible();
    await expectNoResend(page, n, 'Create', 1);
    expect(s.questions.filter((x) => x.text === 'Dietary needs')).toHaveLength(1);
  });

  test('replacement with the list unreadable: no second Create replacement or Save until checked', async ({ page }) => {
    const { s, n } = await open(page, init());
    await refuseEdit(page, n);
    n.dropApplied.add('Create');
    n.listDown = true;
    await scope(page).getByRole('button', { name: 'Create replacement' }).click();
    const panel = scope(page).getByTestId('question-unconfirmed');
    await expect(panel).toContainText('replacement');
    await expect(scope(page).getByRole('button', { name: 'Create replacement' })).toBeDisabled();
    await expect(SAVE(page)).toBeDisabled();
    await expectNoResend(page, n, 'Create', 1);
    n.listDown = false;
    await panel.getByRole('button', { name: 'Check again' }).click();
    await expect(scope(page).getByText('Question saved. It is live on your RSVP now.')).toBeVisible();
    expect(sent(n, 'Create')).toBe(1);
    expect(s.questions.filter((x) => x.text === 'Dietary needs')).toHaveLength(1);
  });

  test('A2: while a replacement is unconfirmed, Hide old question is off (also across the breakpoint) and only Check again runs', async ({ page }) => {
    const { s, n } = await open(page, init());
    await refuseEdit(page, n);
    n.dropApplied.add('Create');
    n.listDown = true;
    await scope(page).getByRole('button', { name: 'Create replacement' }).click();
    await expect(scope(page).getByTestId('question-unconfirmed')).toContainText('replacement');
    const hide = scope(page).getByRole('button', { name: 'Hide old question' });
    await expect(hide).toBeDisabled();
    await hide.click({ force: true }).catch(() => undefined);
    await page.waitForTimeout(300);
    expect(sent(n, 'Deactivate')).toBe(0);
    await expect(scope(page).getByTestId('question-unconfirmed')).toBeVisible();

    const wide = !isNarrow(page);
    await page.setViewportSize(wide ? { width: 390, height: 844 } : { width: 1280, height: 800 });
    const panel = scope(page).getByTestId('question-unconfirmed');
    await expect(panel).toBeVisible();
    await expect(scope(page).getByRole('button', { name: 'Hide old question' })).toBeDisabled();
    await expect(scope(page).getByRole('button', { name: 'Create replacement' })).toBeDisabled();
    await expect(scope(page).getByLabel('Question text')).toHaveValue('Dietary needs');
    await expect(scope(page).getByLabel('Question text')).toBeDisabled();
    await scope(page).getByRole('button', { name: 'Hide old question' }).click({ force: true }).catch(() => undefined);
    await page.waitForTimeout(300);
    expect(sent(n, 'Deactivate')).toBe(0);

    n.listDown = false;
    await panel.getByRole('button', { name: 'Check again' }).click();
    await expect(scope(page).getByText('Question saved. It is live on your RSVP now.')).toBeVisible();
    expect(sent(n, 'Create')).toBe(1);
    expect(sent(n, 'Deactivate')).toBe(0);
    expect(s.questions.filter((x) => x.text === 'Dietary needs')).toHaveLength(1);
  });

  test('Restore applied on the server: reported as restored, sent once', async ({ page }) => {
    const { n } = await open(page, init());
    n.dropApplied.add('Activate');
    await scope(page).getByRole('button', { name: `Restore ${HIDDEN}` }).click();
    await expect(scope(page).getByText(`“${HIDDEN}” is back on your invite.`)).toBeVisible();
    await expectNoResend(page, n, 'Activate', 1);
  });

  test('Restore not applied: says so, and only the host can try again', async ({ page }) => {
    const { n } = await open(page, init());
    n.dropUnapplied.add('Activate');
    await scope(page).getByRole('button', { name: `Restore ${HIDDEN}` }).click();
    await expect(scope(page).getByText(new RegExp(`“${HIDDEN}” doesn’t look restored: the list, checked just now, shows its current state`))).toBeVisible();
    await expectNoResend(page, n, 'Activate', 1);
  });

  test('Delete for good applied on the server: reported as deleted, sent once', async ({ page }) => {
    const { s, n } = await open(page, init());
    n.dropApplied.add('Delete');
    await scope(page).getByRole('button', { name: `Delete ${HIDDEN}` }).click();
    await page.getByRole('button', { name: 'Delete for good' }).click();
    await expect(scope(page).getByText('The question was deleted.')).toBeVisible();
    await expectNoResend(page, n, 'Delete', 1);
    expect(s.questions.find((x) => x.questionId === 4)?.isDeleted).toBe(true);
  });

  test('Delete for good with the list unreadable: says it cannot tell, sends nothing more', async ({ page }) => {
    const { n } = await open(page, init());
    n.dropApplied.add('Delete');
    n.listDown = true;
    await scope(page).getByRole('button', { name: `Delete ${HIDDEN}` }).click();
    await page.getByRole('button', { name: 'Delete for good' }).click();
    await expect(scope(page).getByText(/we can’t tell whether the question was deleted\. Refresh the list to check before trying again/)).toBeVisible();
    await expectNoResend(page, n, 'Delete', 1);
  });
});
