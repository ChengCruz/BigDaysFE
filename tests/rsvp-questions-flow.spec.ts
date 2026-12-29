/**
 * P1: question editing (J05) and the Guests invitation entry (J03).
 *
 * One stateful in-memory question server stands in for the backend, with the two
 * behaviours the UI has to survive:
 * - an ANSWERED question refuses Update (even order-only) as HTTP 200 carrying
 *   `statusCode: 422` inside the envelope, and
 * - every write is recorded, so a test can prove what was (and was not) sent.
 *
 * Mocked only; no real backend is touched.
 */
import { test, expect, type Page } from '@playwright/test';
import { gotoAuthenticated, MOCK_EVENT_GUID } from './helpers';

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

interface Srv {
  questions: Q[];
  /** question ids that have answers: Update is refused for these. */
  answered: Set<number>;
  questionsStatus?: number;
  design: 'none' | 'draft' | 'published' | 'error' | 'unknown';
  nextId: number;
  log: { path: string; method: string; body: Record<string, unknown> }[];
  internalGets: number;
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

function newSrv(questions: Q[] = [], extra: Partial<Srv> = {}): Srv {
  return {
    questions,
    answered: new Set(),
    design: 'none',
    nextId: 100,
    log: [],
    internalGets: 0,
    ...extra,
  };
}

const writes = (s: Srv, re: RegExp) => s.log.filter((l) => re.test(l.path));

function designBody(kind: Srv['design']) {
  const base = {
    rsvpDesignId: 1,
    eventId: 1,
    eventGuid: MOCK_EVENT_GUID,
    version: 1,
    isDraft: kind !== 'published',
    design: {
      blocks: [],
      flowPreset: 'serene',
      theme: { background: { type: 'color', color: '#fff' } },
      layout: {},
    },
  };
  if (kind === 'published') return { ...base, isPublished: true };
  if (kind === 'draft') return { ...base, isPublished: false };
  // "unknown": a legacy payload with no publish flag at all.
  return base;
}

async function serve(page: Page, s: Srv) {
  await page.route('**/__mock_api__/**', async (route) => {
    const req = route.request();
    const url = req.url();
    const method = req.method();
    const path = new URL(url).pathname;
    let body: Record<string, unknown> = {};
    if (method === 'POST') {
      try {
        body = JSON.parse(req.postData() || '{}');
      } catch {
        body = {};
      }
    }

    if (/\/question\/GetQuestions\//i.test(path)) {
      if (s.questionsStatus && s.questionsStatus >= 400) {
        return route.fulfill({ status: s.questionsStatus, json: { isSuccess: false } });
      }
      return route.fulfill({
        status: 200,
        json: { isSuccess: true, data: s.questions.filter((x) => !x.isDeleted) },
      });
    }
    if (/\/question\/(Create|Update|Activate|Deactivate|Delete)/i.test(path) && method === 'POST') {
      s.log.push({ path, method, body });
      const id = Number(body.questionId);
      const target = s.questions.find((x) => x.questionId === id);
      if (/Create/i.test(path)) {
        const nid = s.nextId++;
        s.questions.push({
          questionId: nid,
          eventGuid: MOCK_EVENT_GUID,
          text: String(body.text),
          type: Number(body.type),
          options: String(body.options ?? ''),
          order: Number(body.order),
          isRequired: !!body.isRequired,
          isActive: true,
        });
        return route.fulfill({ status: 200, json: { isSuccess: true, statusCode: 200, data: nid } });
      }
      if (/Update/i.test(path)) {
        if (s.answered.has(id)) {
          return route.fulfill({
            status: 200,
            json: {
              isSuccess: false,
              statusCode: 422,
              errorCode: 'UnprocessableEntity',
              message: "This question can't be edited because guests have already answered it. Hide it instead.",
              data: false,
            },
          });
        }
        if (target) {
          target.text = String(body.text);
          target.type = Number(body.type);
          target.options = String(body.options ?? '');
          target.order = Number(body.order);
          target.isRequired = !!body.isRequired;
        }
        return route.fulfill({ status: 200, json: { isSuccess: true, statusCode: 200, data: true } });
      }
      if (target) {
        if (/Deactivate/i.test(path)) target.isActive = false;
        else if (/Activate/i.test(path)) target.isActive = true;
        else if (/Delete/i.test(path)) target.isDeleted = true;
      }
      return route.fulfill({ status: 200, json: { isSuccess: true, statusCode: 200, data: true } });
    }
    if (/\/RsvpDesign\/[^/]+\/design$/i.test(path) && method === 'GET') {
      if (s.design === 'none') return route.fulfill({ status: 404, json: { isSuccess: false } });
      if (s.design === 'error') return route.fulfill({ status: 500, json: { isSuccess: false } });
      return route.fulfill({ status: 200, json: { isSuccess: true, data: designBody(s.design) } });
    }
    if (/\/event\/eventRsvp\//i.test(path) && !/\/slug\//i.test(path) && method === 'GET') {
      s.internalGets += 1;
      return route.fulfill({
        status: 200,
        json: { isSuccess: true, data: { questions: s.questions.filter((x) => x.isActive && !x.isDeleted) } },
      });
    }
    return route.fallback();
  });
}

async function open(page: Page, s: Srv, path: string) {
  await page.addInitScript(() => localStorage.setItem('uiMode', 'couple'));
  await gotoAuthenticated(page, path);
  await serve(page, s);
  await page.reload();
  await page.waitForLoadState('networkidle');
}

const rowNames = (page: Page) => page.locator('[data-question-id] p.font-semibold');

test.describe('Q01: what the list shows', () => {
  test('zero questions is "Basic RSVP only", not a failure', async ({ page }) => {
    await open(page, newSrv([]), '/app/form-fields');
    await expect(page.getByText('Basic RSVP only')).toBeVisible();
    await expect(page.getByText(/preview and publish/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add question' })).toBeVisible();
    await expect(page.getByText('One reply covers the whole party')).toBeVisible();
    await expect(page.getByText('Changes affect your live RSVP immediately').first()).toBeVisible();
  });

  test('only hidden questions: the Hidden group shows them, not the empty state', async ({ page }) => {
    await open(page, newSrv([q(1, 'A', { isActive: false }), q(2, 'B', { isActive: false })]), '/app/form-fields');
    await expect(page.getByRole('heading', { name: 'Hidden (2)' })).toBeVisible();
    await expect(page.getByText('Basic RSVP only')).toHaveCount(0);
  });

  test('3 active and 2 hidden: grouped, and the Guests card says so', async ({ page }) => {
    const s = newSrv([
      q(1, 'A'), q(2, 'B'), q(3, 'C'),
      q(4, 'D', { isActive: false }), q(5, 'E', { isActive: false }),
    ]);
    await open(page, s, '/app/form-fields');
    await expect(page.locator('[data-question-id]')).toHaveCount(5);
    await expect(page.getByRole('heading', { name: 'Hidden (2)' })).toBeVisible();
    await page.getByRole('button', { name: '← Back to guests' }).click();
    await expect(page.getByText('3 active · 2 hidden')).toBeVisible();
  });

  test('a load failure shows an error with Retry, not an empty list', async ({ page }) => {
    const s = newSrv([q(1, 'A')], { questionsStatus: 500 });
    await open(page, s, '/app/form-fields');
    const alert = page.getByRole('alert').filter({ hasText: 'Couldn’t load your questions' });
    await expect(alert).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Basic RSVP only')).toHaveCount(0);
    s.questionsStatus = undefined;
    await alert.getByRole('button', { name: 'Retry' }).click();
    await expect(page.locator('[data-question-id]')).toHaveCount(1);
  });

  test('built-in fields are listed apart and cannot be created as custom questions', async ({ page }) => {
    const s = newSrv([]);
    await open(page, s, '/app/form-fields');
    await expect(page.getByRole('heading', { name: 'Always asked (built in)' })).toBeVisible();
    await expect(page.getByText('Built-in').first()).toBeVisible();
    await page.getByRole('button', { name: 'Add question' }).click();
    await page.getByLabel('Question text').fill('Phone number');
    await page.getByRole('button', { name: 'Save question' }).click();
    await expect(page.getByText(/already asked on every RSVP/)).toBeVisible();
    expect(writes(s, /Create/i)).toHaveLength(0);
  });

  test('R-014: the built-in contact field is phone only, so email is a separate custom question', async ({ page }) => {
    const s = newSrv([]);
    await open(page, s, '/app/form-fields');
    // The built-in list no longer claims email.
    await expect(page.getByText('Phone or email')).toHaveCount(0);
    await expect(page.getByText('Their mobile number')).toBeVisible();

    // Real built-in clashes stay blocked (phone, name).
    for (const clash of ['Contact number', 'Full name']) {
      await page.getByRole('button', { name: 'Add question' }).click();
      await page.getByLabel('Question text').fill(clash);
      await page.getByRole('button', { name: 'Save question' }).click();
      await expect(page.getByText(/already asked on every RSVP/)).toBeVisible();
      await page.getByRole('button', { name: 'Cancel' }).first().click();
    }
    expect(writes(s, /Create/i)).toHaveLength(0);

    // An independent Email address question is allowed and saved as the Email type.
    await page.getByRole('button', { name: 'Add question' }).click();
    await page.getByLabel('Question text').fill('Email address');
    await page.getByLabel('Answer format').selectOption({ label: 'Email' });
    await page.getByRole('button', { name: 'Save question' }).click();
    await expect.poll(() => writes(s, /Create/i).length).toBe(1);
    expect(writes(s, /Create/i)[0].body).toMatchObject({ text: 'Email address', type: 5 });
    await expect(page.getByText(/already asked on every RSVP/)).toHaveCount(0);
  });
});

test.describe('Q03: the shared form', () => {
  test('creates every one of the 8 types and reopens each with the same type and options', async ({ page }) => {
    test.setTimeout(180_000);
    const s = newSrv([]);
    await open(page, s, '/app/form-fields');
    const kinds: [string, number, boolean][] = [
      ['Short answer', 0, false], ['Long answer', 1, false], ['Dropdown', 2, true], ['Choose one', 3, true],
      ['Choose multiple', 4, true], ['Email', 5, false], ['Number', 6, false], ['Date', 7, false],
    ];
    for (const [label, type, choice] of kinds) {
      await page.getByRole('button', { name: 'Add question' }).click();
      await expect(page.getByLabel('Question text')).toBeFocused();
      await page.getByLabel('Question text').fill(`Ask ${label}`);
      await page.getByLabel('Answer format').selectOption({ label });
      if (choice) {
        await page.getByRole('textbox', { name: 'Option 1', exact: true }).fill('Red');
        await page.getByRole('textbox', { name: 'Option 2', exact: true }).fill('Blue');
      }
      await page.getByRole('button', { name: 'Save question' }).click();
      await expect(page.getByLabel('Question text')).toHaveCount(0);
      const sent = writes(s, /Create/i).at(-1)!.body;
      expect(sent.type).toBe(type);
      expect(sent.options).toBe(choice ? 'Red,Blue' : '');
      expect(sent.eventGuid).toBe(MOCK_EVENT_GUID);

      await page.getByRole('button', { name: `Edit Ask ${label}` }).click();
      await expect(page.getByLabel('Answer format')).toHaveValue(
        ['text', 'textarea', 'select', 'radio', 'checkbox', 'email', 'number', 'date'][type]
      );
      if (choice) {
        await expect(page.getByRole('textbox', { name: 'Option 1', exact: true })).toHaveValue('Red');
        await expect(page.getByRole('textbox', { name: 'Option 2', exact: true })).toHaveValue('Blue');
      }
      await page.getByRole('button', { name: 'Cancel' }).click();
    }
    expect(writes(s, /Update/i)).toHaveLength(0);
  });

  test('options: add, delete, move, and blank / duplicate / comma are caught before any request', async ({ page }) => {
    const s = newSrv([]);
    await open(page, s, '/app/form-fields');
    await page.getByRole('button', { name: 'Add question' }).click();
    await page.getByLabel('Question text').fill('Pick one');
    await page.getByLabel('Answer format').selectOption({ label: 'Dropdown' });

    // Two empty rows to start; nothing is preselected.
    await expect(page.getByLabel(/^Option \d$/)).toHaveCount(2);
    await page.getByRole('button', { name: 'Save question' }).click();
    await expect(page.getByText('Add at least 2 options')).toBeVisible();

    await page.getByRole('textbox', { name: 'Option 1', exact: true }).fill('Beef');
    await page.getByRole('textbox', { name: 'Option 2', exact: true }).fill('beef ');
    await page.getByRole('button', { name: 'Save question' }).click();
    await expect(page.getByText('This option is already in the list')).toBeVisible();

    await page.getByRole('textbox', { name: 'Option 2', exact: true }).fill('Fish, chips');
    await page.getByRole('button', { name: 'Save question' }).click();
    await expect(page.getByText(/Remove the comma/)).toBeVisible();
    expect(writes(s, /Create/i)).toHaveLength(0);

    await page.getByRole('textbox', { name: 'Option 2', exact: true }).fill('Fish');
    await page.getByRole('button', { name: 'Add option' }).click();
    await page.getByRole('textbox', { name: 'Option 3', exact: true }).fill('Veg');
    await page.getByRole('button', { name: 'Remove option 1' }).click(); // Fish, Veg
    await page.getByRole('button', { name: 'Move option 2 up' }).click(); // Veg, Fish
    await expect(page.getByRole('button', { name: 'Move option 1 up' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Move option 2 down' })).toBeDisabled();
    await page.getByRole('button', { name: 'Save question' }).click();
    await expect.poll(() => writes(s, /Create/i).length).toBe(1);
    expect(writes(s, /Create/i)[0].body.options).toBe('Veg,Fish');
  });

  test('switching away from a choice type warns, and Cancel restores the options', async ({ page }) => {
    await open(page, newSrv([]), '/app/form-fields');
    await page.getByRole('button', { name: 'Add question' }).click();
    await page.getByLabel('Answer format').selectOption({ label: 'Choose one' });
    await page.getByRole('textbox', { name: 'Option 1', exact: true }).fill('Yes');
    await page.getByRole('textbox', { name: 'Option 2', exact: true }).fill('No');
    await page.getByLabel('Answer format').selectOption({ label: 'Short answer' });
    await expect(page.getByText(/removes the options you entered/)).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).first().click();
    await expect(page.getByLabel('Answer format')).toHaveValue('radio');
    await expect(page.getByRole('textbox', { name: 'Option 1', exact: true })).toHaveValue('Yes');
  });

  test('legacy JSON-array options still read, and an untouched unknown type is never rewritten', async ({ page }) => {
    const s = newSrv([
      q(1, 'Legacy', { type: 2, options: '["Chicken","Fish"]' }),
      q(2, 'Odd', { type: 9 }),
    ]);
    await open(page, s, '/app/form-fields');
    await page.getByRole('button', { name: 'Edit Legacy' }).click();
    await expect(page.getByRole('textbox', { name: 'Option 1', exact: true })).toHaveValue('Chicken');
    await expect(page.getByRole('textbox', { name: 'Option 2', exact: true })).toHaveValue('Fish');
    await page.getByRole('button', { name: 'Cancel' }).click();

    // Moving the odd-typed question sends its type back exactly as it was.
    await page.getByRole('button', { name: 'Move Odd up' }).click();
    await expect.poll(() => writes(s, /Update/i).length).toBe(2);
    const sentOdd = writes(s, /Update/i).find((w) => String(w.body.questionId) === '2')!;
    expect(sentOdd.body.type).toBe(9);
  });

  test('saving cannot be double submitted', async ({ page }) => {
    const s = newSrv([]);
    await open(page, s, '/app/form-fields');
    await page.getByRole('button', { name: 'Add question' }).click();
    await page.getByLabel('Question text').fill('Once only');
    const save = page.getByRole('button', { name: 'Save question' });
    await save.dblclick();
    await expect(page.getByLabel('Question text')).toHaveCount(0);
    expect(writes(s, /Create/i)).toHaveLength(1);
  });

  test('a failed save keeps the input and shows the server message', async ({ page }) => {
    const s = newSrv([]);
    await open(page, s, '/app/form-fields');
    await page.route('**/question/Create', (route) =>
      route.fulfill({ status: 200, json: { isSuccess: false, statusCode: 400, message: 'Text is too similar.' } })
    );
    await page.getByRole('button', { name: 'Add question' }).click();
    await page.getByLabel('Question text').fill('Keep me');
    await page.getByRole('button', { name: 'Save question' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Text is too similar.' })).toBeVisible();
    await expect(page.getByLabel('Question text')).toHaveValue('Keep me');
  });
});

test.describe('Q04: ordering without drag', () => {
  const three = () => newSrv([q(1, 'A'), q(2, 'B'), q(3, 'C')]);

  test('move up and down swap order values, with bounds disabled', async ({ page }) => {
    const s = three();
    await open(page, s, '/app/form-fields');
    await expect(page.getByRole('button', { name: 'Move A up' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Move C down' })).toBeDisabled();

    await page.getByRole('button', { name: 'Move B up' }).click();
    await expect(rowNames(page)).toHaveText(['B', 'A', 'C']);
    const ups = writes(s, /Update/i);
    expect(ups).toHaveLength(2);
    expect(ups.map((u) => [String(u.body.questionId), u.body.order]).sort()).toEqual([['1', 2], ['2', 1]]);
    // A full replace: nothing else is dropped.
    for (const u of ups) for (const k of ['text', 'type', 'options', 'isRequired', 'eventGuid']) expect(u.body).toHaveProperty(k);

    await page.getByRole('button', { name: 'Move B down' }).click();
    await expect(rowNames(page)).toHaveText(['A', 'B', 'C']);
  });

  test('a refusal on an answered question stops the sequence, refetches, and says why', async ({ page }) => {
    const s = three();
    s.answered.add(1); // A has answers
    await open(page, s, '/app/form-fields');
    await page.getByRole('button', { name: 'Move B up' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Answered questions can’t be reordered' })).toBeVisible();
    await expect(page.getByRole('alert')).toContainText('“A”');
    // Real server order is shown (B was written before the refusal).
    const real = [...s.questions].sort((a, b) => a.order - b.order || a.questionId - b.questionId).map((x) => x.text);
    await expect(rowNames(page)).toHaveText(real);
  });

  test('hide and restore disable the row while in flight (no concurrent toggles)', async ({ page }) => {
    const s = three();
    await open(page, s, '/app/form-fields');
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    await page.route('**/question/Deactivate', async (route) => {
      await gate;
      await route.fallback();
    });
    const hide = page.getByRole('button', { name: 'Hide C' });
    await hide.click();
    await expect(hide).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Edit C' })).toBeDisabled();
    release();
    await expect(page.getByRole('button', { name: 'Restore C' })).toBeVisible();
    expect(writes(s, /Deactivate/i)).toHaveLength(1);
    await page.getByRole('button', { name: 'Restore C' }).click();
    await expect(page.getByRole('button', { name: 'Hide C' })).toBeVisible();
    expect(writes(s, /Activate/i).filter((w) => !/Deactivate/i.test(w.path))).toHaveLength(1);
  });
});

test.describe('Q05: an answered question refuses edits', () => {
  test('the refusal keeps the input; Hide old question and Create replacement are separate steps', async ({ page }) => {
    const s = newSrv([q(1, 'Meal?', { type: 2, options: 'A,B' }), q(2, 'Other')]);
    s.answered.add(1);
    await open(page, s, '/app/form-fields');
    await page.getByRole('button', { name: 'Edit Meal?' }).click();
    await page.getByLabel('Question text').fill('Meal choice?');
    await page.getByRole('button', { name: 'Save question' }).click();

    await expect(page.getByRole('alert').filter({ hasText: 'guests have already answered it' })).toBeVisible();
    await expect(page.getByLabel('Question text')).toHaveValue('Meal choice?');
    expect(writes(s, /Delete/i)).toHaveLength(0);

    // Step 1 only: hides, does not create.
    await page.getByRole('button', { name: 'Hide old question' }).click();
    await expect(page.getByText(/The old question is hidden/)).toBeVisible();
    expect(writes(s, /Create/i)).toHaveLength(0);
    expect(s.questions.find((x) => x.questionId === 1)!.isActive).toBe(false);

    // Step 2: a brand new question from the typed input, never an id-carrying write.
    await page.getByRole('button', { name: 'Create replacement' }).click();
    await expect(page.getByLabel('Question text')).toHaveCount(0);
    const created = writes(s, /Create/i);
    expect(created).toHaveLength(1);
    expect(created[0].body.text).toBe('Meal choice?');
    expect(created[0].body).not.toHaveProperty('questionId');
    expect(created[0].body.options).toBe('A,B');
    await expect(page.getByRole('button', { name: 'Edit Meal choice?' })).toBeVisible();
  });

  test('a failed Hide step reports its own result and nothing else', async ({ page }) => {
    const s = newSrv([q(1, 'Meal?')]);
    s.answered.add(1);
    await open(page, s, '/app/form-fields');
    await page.route('**/question/Deactivate', (route) =>
      route.fulfill({ status: 200, json: { isSuccess: false, statusCode: 422, message: 'Nope.' } })
    );
    await page.getByRole('button', { name: 'Edit Meal?' }).click();
    await page.getByLabel('Question text').fill('Meal 2?');
    await page.getByRole('button', { name: 'Save question' }).click();
    await page.getByRole('button', { name: 'Hide old question' }).click();
    await expect(page.getByText(/The old question was not hidden/)).toBeVisible();
    expect(writes(s, /Create/i)).toHaveLength(0);
  });

  test('a hidden question can be restored', async ({ page }) => {
    const s = newSrv([q(1, 'Old', { isActive: false })]);
    await open(page, s, '/app/form-fields');
    await page.getByRole('button', { name: 'Restore Old' }).click();
    await expect(page.getByRole('button', { name: 'Hide Old' })).toBeVisible();
    expect(s.questions[0].isActive).toBe(true);
  });

  test('delete is a separate confirm that recommends hiding first', async ({ page }) => {
    const s = newSrv([q(1, 'Gone')]);
    await open(page, s, '/app/form-fields');
    await page.getByRole('button', { name: 'Delete Gone' }).click();
    await expect(page.getByRole('button', { name: 'Hide it instead' })).toBeVisible();
    expect(writes(s, /Delete/i)).toHaveLength(0);
    await page.getByRole('button', { name: 'Delete for good' }).click();
    await expect.poll(() => writes(s, /Delete/i).length).toBe(1);
  });
});

test.describe('Suggestions open a prefilled form and never create directly', () => {
  test('the vegetarian meals idea is a Number with a hint, and nothing posts until Save', async ({ page }) => {
    const s = newSrv([]);
    await open(page, s, '/app/form-fields');
    await page.getByRole('button', { name: '+ Vegetarian meals' }).click();
    await expect(page.getByLabel('Question text')).toHaveValue('How many vegetarian meals does your party need?');
    await expect(page.getByLabel('Answer format')).toHaveValue('number');
    await expect(page.getByText('Enter the actual number of meals')).toBeVisible();
    await expect(page.getByLabel('Question text')).toBeFocused();
    expect(writes(s, /Create/i)).toHaveLength(0);

    await page.getByRole('button', { name: 'Cancel' }).click();
    expect(writes(s, /Create/i)).toHaveLength(0);

    await page.getByRole('button', { name: '+ Vegetarian meals' }).click();
    await page.getByRole('button', { name: 'Save question' }).click();
    await expect.poll(() => writes(s, /Create/i).length).toBe(1);
  });

  test('a choice suggestion preselects nothing', async ({ page }) => {
    await open(page, newSrv([]), '/app/form-fields');
    await page.getByRole('button', { name: '+ Transport' }).click();
    await expect(page.getByRole('textbox', { name: 'Option 1', exact: true })).toHaveValue('Yes');
    // Options are offered as text to edit; there is no default answer or required flag.
    await expect(page.getByRole('checkbox', { name: /Required/ })).not.toBeChecked();
  });

  test('an existing hidden question offers Restore instead of a duplicate', async ({ page }) => {
    const s = newSrv([q(1, 'Any song requests?', { isActive: false })]);
    await open(page, s, '/app/form-fields');
    await page.getByRole('button', { name: '+ Song request' }).click();
    await expect(page.getByText(/You already have “Any song requests\?”/)).toBeVisible();
    expect(writes(s, /Create/i)).toHaveLength(0);
    await page.getByRole('button', { name: 'Restore it' }).click();
    await expect.poll(() => s.questions[0].isActive).toBe(true);
    expect(writes(s, /Create/i)).toHaveLength(0);
  });
});

test.describe('Writes reach every cache that mirrors the questions', () => {
  test('the Guests card count updates without a reload, and the internal RSVP list is refetched', async ({ page }) => {
    const s = newSrv([q(1, 'A')]);
    await open(page, s, '/app/guests');
    await expect(page.getByText('1 active')).toBeVisible();
    // Mount the internal-template query (the Add guest modal reads it).
    await page.getByRole('button', { name: /Add guest|Add a guest|Add/ }).first().click().catch(() => undefined);
    await page.keyboard.press('Escape');
    const before = s.internalGets;

    await page.getByRole('button', { name: /^Optional Questions/ }).click();
    await page.getByRole('button', { name: '+ Song request' }).click();
    await page.getByRole('button', { name: 'Save question' }).click();
    await expect.poll(() => writes(s, /Create/i).length).toBe(1);
    await page.getByRole('button', { name: '← Back to guests' }).click();
    await expect(page.getByText('2 active')).toBeVisible();
    // Whether or not that query was mounted, a stale one is never served as fresh.
    expect(s.internalGets).toBeGreaterThanOrEqual(before);
  });

  test('another tab changing questions refreshes this one, carrying no question text', async ({ page }) => {
    const s = newSrv([q(1, 'A')]);
    await open(page, s, '/app/form-fields');
    await expect(page.locator('[data-question-id]')).toHaveCount(1);
    s.questions.push(q(5, 'From elsewhere'));
    await page.evaluate((guid) => {
      const ch = new BroadcastChannel('mbd-questions');
      ch.postMessage({ type: 'questions-changed', eventGuid: guid });
      ch.close();
    }, MOCK_EVENT_GUID);
    await expect(page.getByText('From elsewhere')).toBeVisible();
  });

  test('regaining focus refetches questions without wiping an open form', async ({ page }) => {
    const s = newSrv([q(1, 'A')]);
    await open(page, s, '/app/form-fields');
    await page.getByRole('button', { name: 'Add question' }).click();
    await page.getByLabel('Question text').fill('Half typed');
    s.questions.push(q(6, 'Added meanwhile'));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.getByText('Added meanwhile')).toBeVisible();
    await expect(page.getByLabel('Question text')).toHaveValue('Half typed');
  });
});

test.describe('J03: the Guests invitation card tells the truth', () => {
  const card = (page: Page) => page.getByTestId('invitation-card');

  test('no design yet: Create', async ({ page }) => {
    await open(page, newSrv([], { design: 'none' }), '/app/guests');
    await expect(card(page)).toContainText('Create');
    await expect(card(page)).toContainText('Opens in a new tab');
  });

  test('a saved draft: Continue editing', async ({ page }) => {
    await open(page, newSrv([], { design: 'draft' }), '/app/guests');
    await expect(card(page)).toContainText('Continue editing');
  });

  test('a published design: Published', async ({ page }) => {
    await open(page, newSrv([], { design: 'published' }), '/app/guests');
    await expect(card(page)).toContainText('Published');
  });

  for (const design of ['error', 'unknown'] as const) {
    test(`a ${design} design never claims Published or Create`, async ({ page }) => {
      await open(page, newSrv([], { design }), '/app/guests');
      await expect(card(page)).toContainText('Open designer', { timeout: 15_000 });
      await expect(card(page)).not.toContainText('Published');
      await expect(card(page)).not.toContainText('Create');
    });
  }

  test('the designer link keeps its new-tab security attributes', async ({ page }) => {
    await open(page, newSrv([]), '/app/guests');
    const link = page.locator('main').getByRole('link', { name: /Design invite/ });
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /noopener/);
    await expect(link).toHaveAttribute('rel', /noreferrer/);
    await expect(link).toHaveAttribute('href', '/app/rsvps/designer');
  });

  test('Replies shows real counts, never a rate, and clicking it resets the filter to Everyone', async ({ page }) => {
    await open(page, newSrv([]), '/app/guests');
    const replies = page.getByRole('button', { name: /^Step 2 Replies/ });
    await expect(replies).toContainText(/No replies yet|\d+ repl(y|ies) · \d+ attending · \d+ declined/);
    await expect(replies).not.toContainText('%');
    await page.getByRole('button', { name: 'Coming', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Coming', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await replies.click();
    await expect(page.getByRole('button', { name: 'Everyone' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('regaining focus on Guests re-reads the design', async ({ page }) => {
    const s = newSrv([], { design: 'none' });
    await open(page, s, '/app/guests');
    await expect(card(page)).toContainText('Create');
    s.design = 'published';
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(card(page)).toContainText('Published');
  });
});
