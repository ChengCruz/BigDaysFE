/**
 * R6 / S02: table and decor drag, decor resize, Save Layout, reopen. The PUT
 * payload is asserted on the mocked API and the reloaded page is built from what
 * the mock stored (nothing is carried over in the browser). Both palettes.
 */
import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { mockApi, setMockAuth } from './helpers';

const EVIDENCE = 'C:/Users/User/Desktop/MYBigDay RSVP Evidence/R6';
const T4 = 'table-guid-0004';
const T5 = 'table-guid-0005';

type Item = { id: string; type: string; x: number; y: number; width: number; height: number; meta?: Record<string, unknown> };

async function seed(page: Page, palette: 'rose' | 'slate') {
  await mockApi(page);
  await page.addInitScript((p) => {
    localStorage.setItem('palette', p);
    localStorage.setItem('mbd_help_bubble_hint_seen', '1');
  }, palette);
  const store: { items: Item[]; puts: Item[][] } = { items: [], puts: [] };
  const tbl = (id: string, name: string, maxSeats: number) => ({ tableId: id, tableName: name, maxSeats, guests: [], assignedCount: 0 });
  await page.route('**/__mock_api__/**', async (route) => {
    const url = route.request().url();
    const method = route.request().method();
    if (/\/FloorPlan\//i.test(url)) {
      if (method === 'PUT') {
        const body = route.request().postDataJSON() as { items: Item[] };
        store.items = body.items;
        store.puts.push(body.items);
        return route.fulfill({ status: 200, json: { isSuccess: true, data: null } });
      }
      return route.fulfill({ status: 200, json: { isSuccess: true, data: { eventGuid: 'x', items: store.items } } });
    }
    if (/tablearrangement\/summary/i.test(url) && method === 'GET') {
      return route.fulfill({ status: 200, json: { isSuccess: true, data: [tbl(T4, 'Table 3', 4), tbl(T5, 'Table 5', 5)] } });
    }
    if (/\/Guest\//i.test(url) && method === 'GET') {
      return route.fulfill({ status: 200, json: { isSuccess: true, data: [] } });
    }
    return route.fallback();
  });
  await page.goto('/login');
  await setMockAuth(page);
  return store;
}

const pos = (page: Page, sel: string) =>
  page.locator(sel).evaluate((el) => {
    const s = (el as HTMLElement).style;
    return { x: parseFloat(s.left), y: parseFloat(s.top), w: parseFloat(s.width), h: parseFloat(s.height) };
  });

for (const palette of ['rose', 'slate'] as const) {
  test(`S02 drag table + decor, resize decor, save, reopen (${palette})`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'pointer drag on the canvas is verified at desktop width; tablet/mobile use the same handlers');
    const store = await seed(page, palette);
    await page.goto('/app/tables/floorplan');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('.numbers')).toContainText('2 tables');
    await expect(page.locator('.numbers')).toContainText('0/9');

    // --- drag a table with the pointer
    const t3 = page.locator('[data-table="Table 3"]');
    const before = await pos(page, '[data-table="Table 3"]');
    const box = (await t3.boundingBox())!;
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 60, cy + 40, { steps: 6 });
    await page.mouse.move(cx + 140, cy + 90, { steps: 6 });
    await page.mouse.up();
    const afterTable = await pos(page, '[data-table="Table 3"]');
    expect(afterTable.x).toBeGreaterThan(before.x + 40);
    expect(afterTable.y).toBeGreaterThan(before.y + 20);

    // --- place a decoration, drag it, resize it
    await page.getByTitle('Add decoration').click();
    await page.locator('[data-piece="palm"]').click();
    await page.locator('.stamp').click();
    const palm = page.locator('[data-art="palm"]');
    await expect(palm).toHaveCount(1);
    const pBefore = await pos(page, '[data-art="palm"]');
    const pb = (await palm.boundingBox())!;
    await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2);
    await page.mouse.down();
    await page.mouse.move(pb.x + pb.width / 2 + 50, pb.y + pb.height / 2 + 30, { steps: 5 });
    await page.mouse.up();
    const pMoved = await pos(page, '[data-art="palm"]');
    expect(pMoved.x).toBeGreaterThan(pBefore.x + 20);
    // resize with the corner handle (shown while selected)
    const handle = palm.locator('.fp-no-print');
    await expect(handle).toBeVisible();
    const hb = (await handle.boundingBox())!;
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await page.mouse.move(hb.x + hb.width / 2 + 40, hb.y + hb.height / 2 + 40, { steps: 5 });
    await page.mouse.up();
    const pSized = await pos(page, '[data-art="palm"]');
    expect(pSized.w).toBeGreaterThan(pBefore.w + 15);
    expect(pSized.h).toBeGreaterThan(pBefore.h + 15);

    await page.screenshot({ path: path.join(EVIDENCE, `S02-floorplan-edited-before-save-${palette}.png`) });

    // --- save: assert the PUT payload
    const put = page.waitForRequest((r) => r.method() === 'PUT' && /\/FloorPlan\//i.test(r.url()));
    await page.locator('button:has-text("Save Layout")').click();
    await put;
    await expect(page.getByText('Layout saved')).toBeVisible();
    expect(store.puts).toHaveLength(1);
    const saved = store.puts[0];
    const savedT3 = saved.find((i) => i.id === T4)!;
    const savedPalm = saved.find((i) => i.type === 'deco' && (i.meta as { kind?: string; art?: string } | undefined) !== undefined) ?? saved.find((i) => i.type !== 'table')!;
    expect(saved.filter((i) => i.type === 'table').map((i) => i.id).sort()).toEqual([T4, T5].sort());
    expect(savedT3.x).toBeCloseTo(afterTable.x, 0);
    expect(savedT3.y).toBeCloseTo(afterTable.y, 0);
    expect(savedPalm.width).toBeCloseTo(pSized.w, 0);
    expect(savedPalm.height).toBeCloseTo(pSized.h, 0);
    expect(savedPalm.x).toBeCloseTo(pSized.x, 0);

    // --- reopen: a fresh page load, state comes only from the mocked server
    await page.evaluate(() => localStorage.removeItem('floorplan-11111111-1111-1111-1111-111111111111'));
    await page.reload();
    await page.waitForLoadState('networkidle');
    const reT3 = await pos(page, '[data-table="Table 3"]');
    expect(reT3.x).toBeCloseTo(afterTable.x, 0);
    expect(reT3.y).toBeCloseTo(afterTable.y, 0);
    const rePalm = await pos(page, '[data-art="palm"]');
    expect(rePalm.w).toBeCloseTo(pSized.w, 0);
    expect(rePalm.h).toBeCloseTo(pSized.h, 0);
    expect(rePalm.x).toBeCloseTo(pSized.x, 0);
    await expect(page.locator('.numbers')).toContainText('2 tables');
    await expect(page.locator('.numbers')).toContainText('0/9');
    await page.screenshot({ path: path.join(EVIDENCE, `S02-floorplan-reopened-${palette}.png`) });
  });
}
