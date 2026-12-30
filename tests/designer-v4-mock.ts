/**
 * Shared stateful mock for the V4 designer touch/mobile specs: one in-memory
 * server for the design API, the questions API and the public slug endpoint.
 * It records every write so a test can prove what was (and was not) sent.
 */
import { expect, type Page, type Route } from '@playwright/test';
import { MOCK_EVENT, MOCK_EVENT_GUID, gotoAuthenticated } from './helpers';

export const SLUG = 'test-wedding';
export const EVENT_WITH_SLUG = { ...MOCK_EVENT, slug: SLUG, designerVersion: 4 };

export type Block = Record<string, unknown>;
export type Q = {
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

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface Srv {
  questions: Q[];
  blocks: Block[];
  nextId: number;
  version: number;
  live: number | null;
  /** Bodies of every design POST. */
  designPosts: Array<Record<string, any>>;
  publishes: number[];
  questionWrites: { path: string; body: Record<string, unknown> }[];
  writes: string[];
  /** GET design answers 404 (no design yet) until the first save. */
  noDesign: boolean;
  /** How PUT publish answers. ok: data true. refuse: 200 isSuccess:false. false: 200 isSuccess:true data:false. empty: 200 with an empty object. */
  publishMode: 'ok' | 'refuse' | 'false' | 'empty';
  /** How POST design answers. ok: the saved design. badVersion: success envelope, version 0. refuse: isSuccess:false carrying a real version. */
  saveMode: 'ok' | 'badVersion' | 'refuse';
  /** The next N GetQuestions answer HTTP 500. */
  questionsFail: number;
  /** ok: the list. refuse: HTTP 200 with isSuccess:false. */
  questionsMode: 'ok' | 'refuse';
  /** When set, GetQuestions waits for it. */
  questionsGate?: Promise<void>;
  /** When set, Media/Upload waits for it. */
  mediaGate?: Promise<void>;
  /** When set, question Create/Update answers only after it opens. */
  questionWriteGate?: Promise<void>;
  /** When set, the served design uses this (already uploaded) page background image. */
  bgAsset?: string;
  /** When set, served as the design's theme, and replaced by the theme of every accepted save. */
  theme?: Record<string, any>;
  /** Number of Media/Upload requests that arrived. */
  uploads: number;
  /** URLs handed out by Media/Upload, in order. */
  uploaded: string[];
}

export const q = (id: number, text: string, extra: Partial<Q> = {}): Q => ({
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

export const LONG_TITLE =
  'The wedding of Alexandrina Wilhelmina Featherstonehaugh and Maximilian Bartholomew Cholmondeley-Warner-Smythe';

export const DEFAULT_BLOCKS: Block[] = [
  { id: 'hl1', type: 'headline', title: 'Wong and Tan', subtitle: 'Save the date', align: 'center', accent: 'text-white' },
  { id: 'tx1', type: 'text', title: 'Our story', body: 'Tell your guests what to expect.', align: 'center' },
  { id: 'att1', type: 'attendance', title: 'Will you be attending?', subtitle: '' },
  {
    id: 'gd1', type: 'guestDetails', title: 'Your details', subtitle: '',
    showFields: { name: true, phone: true, pax: true, remarks: true },
  },
  { id: 'cta1', type: 'cta', ctaLabel: 'Send reply', align: 'center' },
];

export function designBody(s: Pick<Srv, 'blocks' | 'version' | 'live'> & { bgAsset?: string; theme?: Record<string, any> }) {
  return {
    rsvpDesignId: 1,
    eventGuid: MOCK_EVENT_GUID,
    eventId: 1,
    designerVersion: 4,
    version: s.version,
    isPublished: s.live === s.version,
    isDraft: s.live !== s.version,
    shareToken: null,
    lastUpdated: '2026-12-01T10:00:00Z',
    design: {
      blocks: s.blocks,
      theme: s.theme ?? { background: s.bgAsset ? { type: 'image', color: '#0f172a', assetUrl: s.bgAsset } : { type: 'color', color: '#0f172a', assetUrl: '' }, accentColor: '#f97316', overlayOpacity: 0.3 },
      layout: { width: 393, maxHeight: 0 },
      flowPreset: 'serene',
      previewModes: ['mobile', 'desktop'],
    },
  };
}

export async function openDesignerV4(page: Page, init: Partial<Srv> = {}, opts: { wait?: boolean } = {}): Promise<Srv> {
  const s: Srv = {
    questions: [q(1, 'Dietary preference'), q(2, 'Any allergies?'), q(3, 'Song request')],
    blocks: DEFAULT_BLOCKS.map((b) => ({ ...b })),
    nextId: 100,
    version: 3,
    live: null,
    designPosts: [],
    publishes: [],
    questionWrites: [],
    writes: [],
    noDesign: false,
    publishMode: 'ok',
    saveMode: 'ok',
    questionsFail: 0,
    questionsMode: 'ok',
    uploads: 0,
    uploaded: [],
    ...init,
  };
  await gotoAuthenticated(page, '/app/events');
  await page.route('**/__mock_api__/**', async (route: Route) => {
    const req = route.request();
    const url = req.url();
    const path = new URL(url).pathname;
    const method = req.method();
    let body: Record<string, any> = {};
    if (method !== 'GET') {
      s.writes.push(`${method} ${path.replace(/^.*__mock_api__/, '')}`);
      try { body = JSON.parse(req.postData() || '{}'); } catch { body = {}; }
    }
    if (/\/event\/GetEventByGuid\//i.test(url) && method === 'GET') {
      return route.fulfill({ status: 200, json: { isSuccess: true, data: EVENT_WITH_SLUG } });
    }
    if (/\/event\//i.test(url) && method === 'GET' && !/\/event\/eventRsvp\//i.test(url)) {
      return route.fulfill({ status: 200, json: { isSuccess: true, data: [EVENT_WITH_SLUG] } });
    }
    if (/\/Media\/Upload/i.test(path) && method === 'POST') {
      s.uploads += 1;
      const n = s.uploads;
      if (s.mediaGate) await s.mediaGate;
      const url = `https://cdn.test/up-${n}.webp`;
      s.uploaded.push(url);
      return route.fulfill({ status: 200, json: { success: true, data: { mediaId: `m${n}`, url } } });
    }
    if (/\/Media\//i.test(path) && method === 'DELETE') {
      return route.fulfill({ status: 200, json: { isSuccess: true, data: true } });
    }
    if (/\/question\/GetQuestions\//i.test(path)) {
      if (s.questionsGate) await s.questionsGate;
      if (s.questionsFail > 0) {
        s.questionsFail -= 1;
        return route.fulfill({ status: 500, json: { isSuccess: false, message: 'boom' } });
      }
      if (s.questionsMode === 'refuse') {
        return route.fulfill({ status: 200, json: { isSuccess: false, statusCode: 422, message: 'Questions are unavailable.' } });
      }
      return route.fulfill({ status: 200, json: { isSuccess: true, data: s.questions.filter((x) => !x.isDeleted) } });
    }
    if (/\/question\/(Create|Update|Activate|Deactivate|Delete)/i.test(path) && method === 'POST') {
      s.questionWrites.push({ path, body });
      if (s.questionWriteGate && /Create|Update/i.test(path)) await s.questionWriteGate;
      if (/Create/i.test(path)) {
        const nid = s.nextId++;
        s.questions.push({
          questionId: nid, eventGuid: MOCK_EVENT_GUID, text: String(body.text), type: Number(body.type),
          options: String(body.options ?? ''), order: Number(body.order), isRequired: !!body.isRequired, isActive: true,
        });
        return route.fulfill({ status: 200, json: { isSuccess: true, statusCode: 200, data: nid } });
      }
      if (/Update/i.test(path)) {
        const id = Number(body.questionId);
        s.questions = s.questions.map((x) => (x.questionId === id
          ? { ...x, text: body.text !== undefined ? String(body.text) : x.text, order: body.order !== undefined ? Number(body.order) : x.order }
          : x));
      }
      return route.fulfill({ status: 200, json: { isSuccess: true, statusCode: 200, data: true } });
    }
    if (/\/RsvpDesign\/[^/]+\/design$/i.test(path) && method === 'GET') {
      if (s.noDesign) return route.fulfill({ status: 404, json: { isSuccess: false, statusCode: 404 } });
      return route.fulfill({ status: 200, json: { isSuccess: true, data: designBody(s) } });
    }
    if (/\/RsvpDesign\/[^/]+\/design$/i.test(path) && method === 'POST') {
      s.designPosts.push(body);
      if (s.saveMode === 'refuse') {
        return route.fulfill({ status: 200, json: { isSuccess: false, statusCode: 422, message: 'Refused.', data: { version: s.version + 1 } } });
      }
      s.noDesign = false;
      s.version += 1;
      if (Array.isArray(body?.design?.blocks)) s.blocks = body.design.blocks;
      if (s.theme && body?.design?.theme) s.theme = body.design.theme;
      if (s.saveMode === 'badVersion') {
        return route.fulfill({ status: 200, json: { isSuccess: true, data: { ...designBody(s), version: 0 } } });
      }
      return route.fulfill({ status: 200, json: { isSuccess: true, data: designBody(s) } });
    }
    const pub = path.match(/\/RsvpDesign\/[^/]+\/design\/(\d+)\/publish$/i);
    if (pub && method === 'PUT') {
      s.publishes.push(Number(pub[1]));
      if (s.publishMode === 'refuse') return route.fulfill({ status: 200, json: { isSuccess: false, statusCode: 422, message: 'Nothing to publish.' } });
      if (s.publishMode === 'false') return route.fulfill({ status: 200, json: { isSuccess: true, data: false } });
      if (s.publishMode === 'empty') return route.fulfill({ status: 200, json: {} });
      s.live = Number(pub[1]);
      return route.fulfill({ status: 200, json: { isSuccess: true, data: true } });
    }
    return route.fallback();
  });
  await page.goto('/app/rsvps/designer-v4');
  if (opts.wait !== false) {
    await expect(page.getByTestId('save-status')).toContainText(s.noDesign ? /Unsaved changes/ : /Draft saved v3|Published v3/, { timeout: 20_000 });
  }
  return s;
}
