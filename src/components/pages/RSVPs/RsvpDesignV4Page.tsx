// src/components/pages/RSVPs/RsvpDesignV4Page.tsx
// RSVP Designer V4: the reworked builder (guard, Questions tab, publish flow). Events whose design is V3 stay on RsvpDesignV3Page.
// Improvements over V2:
//   - useReducer for consolidated state (replaces 15+ useState)
//   - Undo / Redo (Ctrl+Z / Ctrl+Y)
//   - Keyboard shortcuts (Delete, Ctrl+D duplicate, Escape deselect)
//   - Canvas zoom controls + tablet preview
//   - Drop zones between blocks on canvas
//   - Block duplication
//   - Collapsible left panel with search
//   - Better empty states & onboarding
// Reuses same types, API hooks, and mappers as V1/V2.

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";
import toast from "react-hot-toast";
import { useLocation, useNavigate } from "react-router";
import { ArrowSquareOut, FloppyDisk, Palette, PencilSimple } from "@phosphor-icons/react";
import { useEventContext } from "../../../context/EventContext";
import { formatEventTime } from "../../../utils/eventUtils";
import type { Event } from "../../../api/hooks/useEventsApi";
import { useFormFields, useQuestionsLiveSync, type FormFieldConfig } from "../../../api/hooks/useFormFieldsApi";
import { useQueryClient } from "@tanstack/react-query";
import { envelopeError } from "../../../utils/apiEnvelope";
import { createQuestionDraftStore } from "../../molecules/questions/questionDraftStore";
import { useRsvpDesign, useSaveRsvpDesign, usePublishRsvpDesign, fetchRsvpDesign, RsvpDesignWriteError, type LoadedRsvpDesign } from "../../../api/hooks/useRsvpDesignApi";
import { useUploadMedia } from "../../../api/hooks/useMediaApi";
import type { RsvpBlock, RsvpDesign } from "../../../types/rsvpDesign";
import {
  saveImageToCache,
  getImageFromCache,
  getCachedImagesByEvent,
  removeCachedImage,
  cleanupExpiredImages,
} from "../../../utils/designImageCache";
import { resizeImageToWebp, validateImageFile, MAX_UPLOAD_MB } from "../../../utils/imageResize";
import {
  CONTENT_WIDTHS,
  CONTENT_WIDTH_ORDER,
  DEFAULT_CONTENT_WIDTH,
  contentWidthOption,
  normalizeContentWidth,
  type ContentWidthKey,
} from "../../../utils/rsvpContentWidths";
import { DEFAULT_BACKDROP_COLOR } from "../../../utils/rsvpBackdrops";
import { coveredQuestionIds } from "../../../utils/rsvpQuestionCoverage";
import { NoEventsState } from "../../molecules/NoEventsState";
import { PageLoader } from "../../atoms/PageLoader";
import { BlockEditor } from "./designer/BlockEditor";
import { GlobalSettingsPanel, BACKDROP_OPTIONS } from "./designer/GlobalSettingsPanel";
import { Spinner } from "../../atoms/Spinner";
import { BrandWordmark } from "../../atoms/BrandWordmark";
import { SharePanel } from "./designer/SharePanel";
import { GuestPreviewModal } from "./designer/GuestPreviewModal";
import { UnsavedDialog } from "./designer/UnsavedDialog";
import { DESIGNER_PATH } from "./RsvpDesignRouting";
import { useUnsavedGuard } from "./designer/useUnsavedGuard";
import { QuestionsTab } from "./designer/QuestionsTab";
import { useIsNarrow, useMediaQuery } from "./designer/useIsNarrow";
import { TemplatesPanel } from "./designer/TemplatesPanel";
import { PhotosPanel, type PhotoInDesign } from "./designer/PhotosPanel";
import { STUDIO_TOOLS, toolLabel, type StudioTool } from "./designer/studioTools";
import { STUDIO_SECTIONS, sectionOf, sectionTarget, type StudioSection } from "./designer/studioSections";
import { RSVP_TEMPLATES, applyTemplateLook, isTemplateActive, keepsOwnBackground, templateArtThumb, type RsvpTemplate } from "../../../utils/rsvpTemplates";
import { resolveVisibleQuestions } from "../../../utils/rsvpForm";
import { designHasBlocks } from "../../../utils/rsvpDesignMapper";
import { describeDesignStatus, buildGuestUrl } from "./designer/designStatus";

// ─── Helpers ─────────────────────────────────────────────────────────────────

// Disabled 7 Aug 2026: per-instance custom-question placement (the "Custom
// Questions" panel in BlockEditor.tsx, and this canvas's own legacyQuestions
// rendering below) retired in favour of the Questions page being the only
// source of truth for what guests are asked -- see askedQuestions. Typed as
// `boolean` (not left to infer the `false` literal): TypeScript proves a
// literal-`false` condition statically unreachable and skips full narrowing
// inside it, which defeats the point of keeping this code alive for reuse.
// Flip to true, and re-enable the matching flag in RsvpFormRenderer.tsx and
// the panel in BlockEditor.tsx, to reinstate.
const LEGACY_CUSTOM_QUESTIONS_ENABLED: boolean = false;
// Shown when a discard, leave or event switch would drop a question that is still being written.
const QUESTION_SAVING_MSG = "A question is still being saved. Wait for it to finish, then try again.";
// Shown once a slow question save has landed while a leave/switch prompt was open: it is not lost.
const QUESTION_SAVED_MSG = "Your question was saved, so nothing will be lost.";

const uid = () => Math.random().toString(36).slice(2, 9);

const isValidSrc = (src?: string | null): src is string =>
  !!src && (src.startsWith("http://") || src.startsWith("https://") || src.startsWith("blob:") || src.startsWith("/"));

const isBlob = (url: string) => url.startsWith("blob:");

const isPositiveInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;

/** Publish is confirmed only by a success answer whose result is `true` (or a bare `true`). */
const isConfirmedPublish = (res: unknown): boolean => {
  if (res === true) return true;
  if (!res || typeof res !== "object") return false;
  return envelopeError(res) === null && (res as { data?: unknown }).data === true;
};

function isLightColor(hex: string): boolean {
  const c = hex.replace("#", "");
  if (c.length !== 6) return false;
  const r = parseInt(c.slice(0, 2), 16);
  const g = parseInt(c.slice(2, 4), 16);
  const b = parseInt(c.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.55;
}

const sanitizeBlocks = (rawBlocks: RsvpBlock[]): RsvpBlock[] =>
  rawBlocks.map((b) => ({
    ...b,
    sectionImage: b.sectionImage
      ? { ...b.sectionImage, src: isBlob(b.sectionImage.src) ? "" : b.sectionImage.src }
      : b.sectionImage,
    background: b.background
      ? { ...b.background, images: b.background.images.map((img) => ({ ...img, src: isBlob(img.src) ? "" : img.src })) }
      : b.background,
    ...(b.type === "image"
      ? { images: b.images.map((img) => ({ ...img, src: isBlob(img.src) ? "" : img.src })) }
      : {}),
  })) as RsvpBlock[];

/** Replaces the blob address of each image whose id is in `swaps`; nothing else changes. */
function swapUploadedImages(rawBlocks: RsvpBlock[], swaps: Record<string, string>): RsvpBlock[] {
  const swap = <T extends { id: string; src: string }>(img: T): T =>
    isBlob(img.src) && swaps[img.id] ? { ...img, src: swaps[img.id] } : img;
  return rawBlocks.map((b) => ({
    ...b,
    ...(b.sectionImage ? { sectionImage: swap(b.sectionImage) } : {}),
    ...(b.background ? { background: { ...b.background, images: b.background.images.map(swap) } } : {}),
    ...(b.type === "image" ? { images: b.images.map(swap) } : {}),
  })) as RsvpBlock[];
}

// ─── Block library ──────────────────────────────────────────────────────���────

const CONTENT_BLOCKS: { type: RsvpBlock["type"]; icon: string; label: string; desc: string }[] = [
  { type: "headline",     icon: "Hₜ", label: "Headline",      desc: "Title & subtitle banner" },
  { type: "text",         icon: "¶",  label: "Text",          desc: "Body paragraph" },
  { type: "info",         icon: "ⓘ",  label: "Info badge",    desc: "Pill with label & value" },
  { type: "image",        icon: "🖼", label: "Image",         desc: "Photo or gallery block" },
];

const FROM_EVENT_BLOCKS: { type: RsvpBlock["type"]; icon: string; label: string; desc: string }[] = [
  { type: "eventDetails", icon: "📅", label: "Event Details", desc: "Date · time · location" },
  { type: "countdown",    icon: "⏳", label: "Countdown",     desc: "Live timer to event day" },
  { type: "map",          icon: "📍", label: "Map / Venue",   desc: "Location + directions" },
];

const ALL_BLOCKS = [...CONTENT_BLOCKS, ...FROM_EVENT_BLOCKS];

const BLOCK_LABEL: Record<string, string> = {
  // The RSVP section is added by the preset / "Add RSVP section", not the block
  // palette, so it has no ALL_BLOCKS entry; without this the label read blank.
  guestDetails: "Guest details",
  ...Object.fromEntries(ALL_BLOCKS.map(({ type, label }) => [type, label])),
};

// ─── Reducer-based state management ─────────────────────────────────────────

interface DesignState {
  blocks: RsvpBlock[];
  selectedId: string | null;
  globalBackgroundType: "color" | "image" | "video";
  globalBackgroundAsset: string;
  globalBackgroundColor: string;
  globalOverlay: number;
  accentColor: string;
  globalMusicUrl: string;
  submitButtonColor: string;
  submitButtonTextColor: string;
  submitButtonLabel: string;
  globalFontFamily: string;
  contentWidth: ContentWidthKey;
  blockMarginX: number;
  blockMarginY: number;
  version: number | undefined;
  isDesignLoaded: boolean;
  previewBackdropColor: string;
  previewBackdropImage: string;
  /** The server confirmed (404) that this event has no design yet. Server bookkeeping, never part of an edit. */
  confirmedNoDesign: boolean;
}

const initialState: DesignState = {
  blocks: [
    { id: uid(), type: "headline", title: "Welcome to our wedding", subtitle: "Save the date and RSVP below", align: "center", accent: "text-white", background: { images: [], overlay: 0.4 } },
    { id: uid(), type: "guestDetails", title: "Your details", subtitle: "Tell us about yourself", showFields: { name: true, phone: true, pax: true, remarks: true }, background: { images: [], overlay: 0.4 } },
    { id: uid(), type: "cta", label: "Submit RSVP", href: "#", align: "center", background: { images: [], overlay: 0.4 } },
  ],
  selectedId: null,
  globalBackgroundType: "color",
  globalBackgroundAsset: "",
  globalBackgroundColor: "#0f172a",
  globalOverlay: 0.35,
  accentColor: "#f97316",
  globalMusicUrl: "",
  submitButtonColor: "",
  submitButtonTextColor: "",
  submitButtonLabel: "",
  globalFontFamily: "",
  contentWidth: DEFAULT_CONTENT_WIDTH,
  blockMarginX: 0,
  blockMarginY: 0,
  version: undefined,
  isDesignLoaded: false,
  confirmedNoDesign: false,
  previewBackdropColor: DEFAULT_BACKDROP_COLOR,
  // Default for a brand-new design only: loading a saved design always replaces
  // it, so a saved "None" stays none (see applyServerDesign).
  previewBackdropImage: BACKDROP_OPTIONS.find((o) => o.label === "Ocean Horizon")?.value ?? "",
};

type DesignAction =
  | { type: "LOAD_DESIGN"; payload: Partial<DesignState> }
  | { type: "SET_BLOCKS"; payload: RsvpBlock[] }
  /** Edits the CURRENT blocks (never a stale copy captured before an await). */
  | { type: "UPDATE_BLOCKS"; fn: (blocks: RsvpBlock[]) => RsvpBlock[] }
  /**
   * An upload finished: swap the local (blob) address of each uploaded image for
   * its uploaded one, by resource id, in whatever the blocks look like NOW. A
   * block or image deleted meanwhile is not brought back, and a newer edit is kept.
   */
  | { type: "APPLY_UPLOADS"; swaps: Record<string, string>; bg: { from: string; to: string } | null }
  | { type: "ADD_BLOCK"; payload: RsvpBlock }
  | { type: "ADD_BLOCKS"; payload: RsvpBlock[] }
  | { type: "UPDATE_BLOCK"; payload: { id: string; patch: Partial<RsvpBlock> } }
  | { type: "REMOVE_BLOCK"; payload: string }
  | { type: "DUPLICATE_BLOCK"; payload: string }
  | { type: "MOVE_BLOCK"; payload: { id: string; dir: "up" | "down" } }
  | { type: "REORDER_BLOCKS"; payload: { sourceId: string; targetId: string } }
  | { type: "SELECT"; payload: string | null }
  | { type: "SET_GLOBAL"; payload: Partial<DesignState> }
  /** Puts a template's look on the CURRENT design; content is left alone (see utils/rsvpTemplates). */
  | { type: "APPLY_TEMPLATE"; template: RsvpTemplate }
  | { type: "SET_VERSION"; payload: number }
  | { type: "RESTORE"; payload: DesignState };

// A cta block with no external link is the submit button (mirrors
// RsvpFormRenderer's submitCtaId) -- "#" is this designer's own default href.
const isSubmitCta = (b: RsvpBlock) => b.type === "cta" && (!b.href || b.href === "#");

/**
 * The contiguous index range that should move together as one unit when the
 * block at `index` is moved or dragged. A guestDetails block and an
 * immediately-adjacent submit-cta block are bundled -- separately reordering
 * the form from its own submit button left couples with the button stranded
 * wherever it happened to be when they last moved the form (reported 8 Aug
 * 2026). Returns [index, index] for any block with no such neighbor.
 */
function getMoveGroup(blocks: RsvpBlock[], index: number): [number, number] {
  const block = blocks[index];
  if (block.type === "guestDetails" && blocks[index + 1] && isSubmitCta(blocks[index + 1]!)) {
    return [index, index + 1];
  }
  if (isSubmitCta(block) && blocks[index - 1]?.type === "guestDetails") {
    return [index - 1, index];
  }
  return [index, index];
}

/**
 * Cloning a guestDetails block always produces a broken copy: only the block
 * matching `firstGuestDetailsBlockId` renders the couple's live questions
 * (see askedQuestions / isFirstGuestDetailsBlock), so a duplicate silently
 * ships with none. Blocked here the same way the "RSVP Form" preset button
 * is blocked once a form already exists. Its paired submit CTA is blocked
 * alongside it for the same reason getMoveGroup pairs them -- duplicating
 * just the button orphaned from "its" form is not a meaningful action.
 */
function isFormPairBlock(blocks: RsvpBlock[], index: number): boolean {
  const block = blocks[index];
  if (block.type === "guestDetails") return true;
  if (isSubmitCta(block) && blocks[index - 1]?.type === "guestDetails") return true;
  return false;
}

function designReducer(state: DesignState, action: DesignAction): DesignState {
  switch (action.type) {
    case "LOAD_DESIGN":
      return { ...state, ...action.payload, isDesignLoaded: true };

    case "SET_BLOCKS":
      return { ...state, blocks: action.payload };

    case "UPDATE_BLOCKS":
      return { ...state, blocks: action.fn(state.blocks) };

    case "APPLY_UPLOADS":
      return {
        ...state,
        blocks: swapUploadedImages(state.blocks, action.swaps),
        // Only if the background is still the very image that was uploaded.
        globalBackgroundAsset:
          action.bg && state.globalBackgroundAsset === action.bg.from ? action.bg.to : state.globalBackgroundAsset,
      };

    case "ADD_BLOCK":
      return { ...state, blocks: [...state.blocks, action.payload], selectedId: action.payload.id };

    case "ADD_BLOCKS":
      return {
        ...state,
        blocks: [...state.blocks, ...action.payload],
        selectedId: action.payload[action.payload.length - 1]?.id ?? state.selectedId,
      };

    case "UPDATE_BLOCK":
      return {
        ...state,
        blocks: state.blocks.map((b) =>
          b.id === action.payload.id ? ({ ...b, ...action.payload.patch } as RsvpBlock) : b
        ),
      };

    case "REMOVE_BLOCK": {
      const i = state.blocks.findIndex((b) => b.id === action.payload);
      if (i === -1) return state;
      // Remove the form and its submit button together -- same pairing as
      // MOVE_BLOCK/REORDER_BLOCKS above, so deleting one never strands the
      // other with nothing to click, or nothing to submit.
      const [start, end] = getMoveGroup(state.blocks, i);
      const removedIds = new Set(state.blocks.slice(start, end + 1).map((b) => b.id));
      return {
        ...state,
        blocks: state.blocks.filter((b) => !removedIds.has(b.id)),
        selectedId: state.selectedId && removedIds.has(state.selectedId) ? null : state.selectedId,
      };
    }

    case "DUPLICATE_BLOCK": {
      const idx = state.blocks.findIndex((b) => b.id === action.payload);
      if (idx === -1) return state;
      const clone = { ...state.blocks[idx], id: uid() } as RsvpBlock;
      const next = [...state.blocks];
      next.splice(idx + 1, 0, clone);
      return { ...state, blocks: next, selectedId: clone.id };
    }

    case "MOVE_BLOCK": {
      const { id, dir } = action.payload;
      const i = state.blocks.findIndex((b) => b.id === id);
      if (i === -1) return state;
      const [start, end] = getMoveGroup(state.blocks, i);
      const next = [...state.blocks];
      if (dir === "up") {
        if (start === 0) return state;
        const group = next.splice(start, end - start + 1);
        next.splice(start - 1, 0, ...group);
      } else {
        if (end === state.blocks.length - 1) return state;
        const group = next.splice(start, end - start + 1);
        next.splice(start + 1, 0, ...group);
      }
      return { ...state, blocks: next };
    }

    case "REORDER_BLOCKS": {
      const { sourceId, targetId } = action.payload;
      const si = state.blocks.findIndex((b) => b.id === sourceId);
      const ti = state.blocks.findIndex((b) => b.id === targetId);
      if (si === -1 || ti === -1 || si === ti) return state;
      // Drag the form and its submit button together -- same reasoning as
      // MOVE_BLOCK above.
      const [start, end] = getMoveGroup(state.blocks, si);
      const next = [...state.blocks];
      const group = next.splice(start, end - start + 1);
      let insertAt = next.findIndex((b) => b.id === targetId);
      if (insertAt === -1) insertAt = next.length; // target was part of the dragged group
      next.splice(insertAt, 0, ...group);
      return { ...state, blocks: next };
    }

    case "SELECT":
      return { ...state, selectedId: action.payload };

    case "SET_GLOBAL":
      return { ...state, ...action.payload };

    case "APPLY_TEMPLATE":
      return { ...state, ...applyTemplateLook(state, action.template) };

    case "SET_VERSION":
      return { ...state, version: action.payload };

    case "RESTORE":
      // Undo/redo only travels through DESIGN edits. The server bookkeeping
      // (which version this is, whether it loaded) is not part of a design
      // edit, so an old snapshot must not roll it back.
      return { ...action.payload, version: state.version, isDesignLoaded: state.isDesignLoaded, confirmedNoDesign: state.confirmedNoDesign };

    default:
      return state;
  }
}

// ─── Undo/Redo hook ─────────────────────────────────────────────────────────

function useUndoRedo(state: DesignState, dispatch: React.Dispatch<DesignAction>) {
  // History holds DESIGN states only. Nothing else (saves, publishes, question
  // or reply writes) is ever recorded, so Undo can never reach back into them.
  const historyRef = useRef<DesignState[]>([]);
  const futureRef = useRef<DesignState[]>([]);
  const currentRef = useRef(state);
  useEffect(() => { currentRef.current = state; });

  // Called right BEFORE an edit, so `state` is the state the edit starts from.
  // Reads the latest committed state, not the render closure: an edit that lands
  // after an await (an image picked while something else changed) must record
  // what the editor looks like NOW, or Undo would roll back the newer work.
  // `mergeKey` folds a burst of the same edit (dragging a slider or a colour) into
  // one step; without it every call is its own step.
  const burstRef = useRef<{ key: string; at: number } | null>(null);
  const pushSnapshot = useCallback((mergeKey?: string) => {
    const now = Date.now();
    const burst = burstRef.current;
    const sameBurst = !!mergeKey && burst?.key === mergeKey && now - burst.at < 800;
    burstRef.current = mergeKey ? { key: mergeKey, at: now } : null;
    if (sameBurst) return;
    historyRef.current = [...historyRef.current.slice(-29), currentRef.current];
    futureRef.current = [];
  }, []);

  const undo = useCallback(() => {
    const prev = historyRef.current.pop();
    if (!prev) return;
    burstRef.current = null;
    futureRef.current = [currentRef.current, ...futureRef.current];
    dispatch({ type: "RESTORE", payload: prev });
  }, [dispatch]);

  const redo = useCallback(() => {
    const next = futureRef.current.shift();
    if (!next) return;
    burstRef.current = null;
    historyRef.current = [...historyRef.current, currentRef.current];
    dispatch({ type: "RESTORE", payload: next });
  }, [dispatch]);

  return { pushSnapshot, undo, redo, canUndo: historyRef.current.length > 0, canRedo: futureRef.current.length > 0 };
}

// ─── Default block factories ────────────────────────────────────────────────

function createDefaultBlock(type: RsvpBlock["type"]): RsvpBlock {
  const id = uid();
  const bg = { images: [] as any[], overlay: 0.4 };
  const defaults: Record<RsvpBlock["type"], RsvpBlock> = {
    headline:     { id, type: "headline",     title: "Custom headline",    subtitle: "Add a subheader", align: "center", accent: "text-white", background: bg },
    text:         { id, type: "text",         body: "Tell your guests what to expect.", width: "full", align: "left", muted: false, background: bg },
    info:         { id, type: "info",         label: "Highlight", content: "Dress code, parking, or venue info", accent: "bg-white/20 text-white border border-white/30", background: bg },
    attendance:   { id, type: "attendance",   title: "Will you be attending?", subtitle: "Please let us know", background: bg },
    guestDetails: { id, type: "guestDetails", title: "Guest Information", subtitle: "", showFields: { name: true, phone: true, pax: true, remarks: true }, background: bg },
    formField:    { id, type: "formField",    label: "Custom field", placeholder: "Placeholder", required: false, width: "full", background: bg },
    cta:          { id, type: "cta",          label: "Submit RSVP", href: "#", align: "center", background: bg },
    image:        { id, type: "image",        images: [], activeImageId: undefined, caption: "Add a caption", height: "medium", background: bg },
    eventDetails: { id, type: "eventDetails", showDate: true, showTime: true, showLocation: true, background: bg },
    countdown:    { id, type: "countdown",    background: bg },
    map:          { id, type: "map",          showDirections: true, background: bg },
  };
  return defaults[type];
}

// ─── Countdown component ────────────────────────────────────────────────────

function CountdownDisplay({
  targetDate, label, accentColor, headingColor, bodyColor,
}: {
  targetDate?: string; label?: string; accentColor: string; headingColor: string; bodyColor: string;
}) {
  const calcDiff = (iso?: string) => {
    if (!iso) return null;
    const diff = new Date(iso).getTime() - Date.now();
    if (diff <= 0) return null;
    return { days: Math.floor(diff / 86_400_000), hrs: Math.floor((diff % 86_400_000) / 3_600_000), min: Math.floor((diff % 3_600_000) / 60_000), sec: Math.floor((diff % 60_000) / 1_000) };
  };
  const [diff, setDiff] = useState(() => calcDiff(targetDate));
  useEffect(() => { const t = setInterval(() => setDiff(calcDiff(targetDate)), 1_000); return () => clearInterval(t); }, [targetDate]);

  const units = diff ? [{ v: diff.days, u: "Days" }, { v: diff.hrs, u: "Hrs" }, { v: diff.min, u: "Min" }, { v: diff.sec, u: "Sec" }] : null;

  return (
    <div className="px-4 py-10 text-center">
      <p className="text-[10px] uppercase tracking-[0.28em] mb-6 font-semibold" style={{ color: accentColor }}>
        {label || "Counting down to our big day"}
      </p>
      {units ? (
        <div className="flex items-end justify-center gap-1.5 w-full">
          {units.map(({ v, u }, i) => (
            <React.Fragment key={u}>
              <div className="text-center flex-1 min-w-0">
                <div className="font-bold leading-none" style={{ fontFamily: "Georgia, serif", color: headingColor, fontSize: "2rem" }}>
                  {String(v).padStart(2, "0")}
                </div>
                <div className="text-[9px] uppercase tracking-widest mt-1.5 font-semibold" style={{ color: bodyColor, opacity: 0.55 }}>{u}</div>
              </div>
              {i < 3 && <div className="text-xl pb-3 font-light shrink-0" style={{ color: headingColor, opacity: 0.25 }}>:</div>}
            </React.Fragment>
          ))}
        </div>
      ) : (
        <p className="text-lg font-semibold" style={{ color: headingColor }}>The big day is here!</p>
      )}
    </div>
  );
}

// ─── Canvas block renderer ──────────────────────────────────────────────────

/**
 * The canvas mock for a linked question's input used to be a single generic
 * placeholder box regardless of type, so checkbox/select/radio questions
 * previewed identically to a plain text field. Mirrors the actual controls
 * guests get in RsvpFormRenderer (checkbox → tick list, select/radio →
 * dropdown-look box).
 */
function renderFieldPreviewMock(
  fieldType: string,
  opts: string[] | undefined,
  placeholder: string | undefined,
  clr: { inputBg: string; inputBdr: string; faint: string },
): React.ReactNode {
  if (fieldType === "checkbox") {
    const items = opts && opts.length > 0 ? opts : [placeholder || "Option"];
    return (
      <div className="flex flex-wrap gap-x-4 gap-y-1.5">
        {items.map((opt) => (
          <div key={opt} className="flex items-center gap-2">
            <span className="h-3.5 w-3.5 rounded shrink-0" style={{ border: `1px solid ${clr.inputBdr}` }} />
            <span className="text-[12px]" style={{ color: clr.faint }}>{opt}</span>
          </div>
        ))}
      </div>
    );
  }

  if (fieldType === "radio") {
    const items = opts && opts.length > 0 ? opts : [placeholder || "Option"];
    return (
      <div className="flex flex-wrap gap-x-4 gap-y-1.5">
        {items.map((opt) => (
          <div key={opt} className="flex items-center gap-2">
            <span className="h-3.5 w-3.5 rounded-full shrink-0" style={{ border: `1px solid ${clr.inputBdr}` }} />
            <span className="text-[12px]" style={{ color: clr.faint }}>{opt}</span>
          </div>
        ))}
      </div>
    );
  }

  if (fieldType === "select") {
    return (
      <div
        className="rounded-xl px-4 py-3 text-[12px] flex items-center justify-between"
        style={{ background: clr.inputBg, border: `1px solid ${clr.inputBdr}`, color: clr.faint }}
      >
        <span>{opts?.[0] || placeholder || "Select..."}</span>
        <span aria-hidden="true">⌄</span>
      </div>
    );
  }

  return (
    <div className="rounded-xl px-4 py-3 text-[12px]" style={{ background: clr.inputBg, border: `1px solid ${clr.inputBdr}`, color: clr.faint }}>
      {placeholder || "Guest response here..."}
    </div>
  );
}

function fieldOptionsOf(cfg?: FormFieldConfig): string[] | undefined {
  const raw = cfg?.options;
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string") {
    const parsed = raw.split(",").map((s) => s.trim()).filter(Boolean);
    return parsed.length > 0 ? parsed : undefined;
  }
  return undefined;
}

/**
 * Mirrors BlockEditor.tsx's questionLinkStatus (same "hidden" vs "missing"
 * distinction), but the canvas already has `cfg` from questionFor() so it's
 * cheaper to just classify that instead of doing a second lookup.
 *
 * Narrower job than it used to have: before 7 Aug 2026 this also covered
 * customQuestions entries inside a guestDetails block, but that whole path
 * (the "Custom Questions" panel) is now retired -- see
 * LEGACY_CUSTOM_QUESTIONS_ENABLED above. What's left is legacy standalone
 * formField blocks only: a design built before that date could have placed
 * one specific question as its own block at a deliberate spot in the layout
 * (between the headline and a photo, say). New formField blocks can't be
 * added anymore, but an existing one still needs this -- unlike the
 * auto-listed questions in guestDetails (which simply omit a hidden
 * question), a formField block is a fixed position in the couple's layout.
 * If its question goes hidden, silently rendering nothing there would leave
 * an unexplained gap; the dim + badge tells the couple why.
 */
function fieldLinkStatus(
  questionId: string | undefined,
  cfg: FormFieldConfig | undefined,
): "unlinked" | "active" | "hidden" | "missing" {
  if (!questionId) return "unlinked";
  if (!cfg) return "missing";
  return cfg.isActive === false ? "hidden" : "active";
}

/**
 * The canvas used to render a formField block identically whether its linked
 * question was active, hidden, or deleted, so a couple could stare at the live
 * design and have no idea a field wouldn't actually reach guests. This is the
 * ONLY on-canvas signal; BlockEditor.tsx's side panel has its own (textual)
 * version of the same status, but that requires opening the block first.
 */
function questionStatusBadge(status: "hidden" | "missing" | "duplicate"): React.ReactNode {
  if (status === "duplicate") {
    return (
      <span
        className="ml-2 inline-block whitespace-nowrap rounded-full px-2 py-0.5 align-middle text-[9px] font-bold normal-case tracking-normal"
        style={{ background: "rgba(100,116,139,0.2)", color: "#64748b" }}
      >
        Duplicate, not shown to guests
      </span>
    );
  }
  return status === "hidden" ? (
    <span
      className="ml-2 inline-block whitespace-nowrap rounded-full px-2 py-0.5 align-middle text-[9px] font-bold normal-case tracking-normal"
      style={{ background: "rgba(245,158,11,0.18)", color: "#d97706" }}
    >
      Hidden from invite
    </span>
  ) : (
    <span
      className="ml-2 inline-block whitespace-nowrap rounded-full px-2 py-0.5 align-middle text-[9px] font-bold normal-case tracking-normal"
      style={{ background: "rgba(244,63,94,0.18)", color: "#e11d48" }}
    >
      Question deleted
    </span>
  );
}

function renderSectionContent(
  block: RsvpBlock, accentColor: string, isLight: boolean, event?: Event,
  // Blocks no longer copy a question's label or required flag onto themselves, so
  // the canvas has to resolve them the same way the guest page does. Without this
  // every linked field would preview as "Field" / "Question".
  questions?: FormFieldConfig[],
  // Every active question the couple's guests are actually asked (Questions
  // page is the only source of truth -- see askedQuestions in the component
  // body). Rendered inline in a guestDetails block, same as the guest form.
  askedQuestions?: FormFieldConfig[],
  // Only the first guestDetails block renders askedQuestions, so a duplicated
  // block doesn't ask every question twice.
  isFirstGuestDetailsBlock?: boolean,
  // A second formField block for a question an earlier block already asks: the
  // guest page collects each question once, so this copy is only explained here.
  isDuplicateFormField?: boolean
): React.ReactNode {
  const questionFor = (questionId?: string) =>
    questionId ? questions?.find((f) => String(f.questionId ?? f.id) === String(questionId)) : undefined;
  const clr = {
    heading:    isLight ? "#1e293b" : "#ffffff",
    body:       isLight ? "#475569" : "rgba(255,255,255,0.75)",
    muted:      isLight ? "#94a3b8" : "rgba(255,255,255,0.45)",
    faint:      isLight ? "#cbd5e1" : "rgba(255,255,255,0.28)",
    pillBg:     isLight ? "rgba(0,0,0,0.06)"  : "rgba(255,255,255,0.08)",
    pillBorder: isLight ? "rgba(0,0,0,0.10)"  : "rgba(255,255,255,0.15)",
    inputBg:    isLight ? "rgba(0,0,0,0.04)"  : "rgba(255,255,255,0.06)",
    inputBdr:   isLight ? "rgba(0,0,0,0.12)"  : "rgba(255,255,255,0.12)",
  };

  switch (block.type) {
    case "headline":
      return (
        <div className={`px-8 py-14 text-${block.align ?? "center"}`} style={{ fontFamily: block.fontFamily || "Georgia, 'Times New Roman', serif" }}>
          <h2 className="text-[2.2rem] font-normal leading-[1.15] mb-2" style={{ color: clr.heading, letterSpacing: "-0.01em" }}>{block.title || "Your Headline"}</h2>
          {block.subtitle && <p className="text-[13px] leading-relaxed mt-3 max-w-[85%] mx-auto" style={{ color: clr.body }}>{block.subtitle}</p>}
          <div className="w-12 h-px mx-auto mt-7" style={{ background: `linear-gradient(90deg, transparent, ${accentColor}88, transparent)` }} />
        </div>
      );

    case "text":
      return (
        <div className={`px-8 py-6 text-${block.align ?? "left"}`} style={{ fontFamily: block.fontFamily || undefined }}>
          <p className="text-[13px] leading-[1.7]" style={{ color: block.muted ? clr.muted : clr.body }}>{block.body || "Add your text here..."}</p>
        </div>
      );

    case "info":
      return (
        <div className="px-8 py-5 flex justify-center">
          <div className="inline-flex items-center gap-3 rounded-full px-5 py-2.5 backdrop-blur-sm" style={{ background: clr.pillBg, border: `1px solid ${clr.pillBorder}` }}>
            <span className="text-[11px] font-bold uppercase tracking-widest" style={{ color: clr.body }}>{block.label || "Highlight"}</span>
            <span className="w-px h-3 shrink-0" style={{ background: clr.pillBorder }} />
            <span className="text-[11px]" style={{ color: clr.muted }}>{block.content || "Value"}</span>
          </div>
        </div>
      );

    case "attendance":
      return (
        <div className="px-8 py-8">
          <p className="text-[13px] font-semibold mb-1" style={{ color: clr.heading }}>{block.title || "Will you be attending?"}</p>
          {block.subtitle && <p className="text-xs mb-4" style={{ color: clr.muted }}>{block.subtitle}</p>}
          {!block.subtitle && <div className="mb-4" />}
          <div className="flex gap-2.5">
            {/* Exactly the two choices guests get on the public form. */}
            {["Attending", "Can’t attend"].map((v) => (
              <div key={v} className="flex-1 text-center py-2.5 rounded-xl text-xs font-medium" style={{ background: clr.inputBg, border: `1px solid ${clr.inputBdr}`, color: clr.body }}>{v}</div>
            ))}
          </div>
        </div>
      );

    case "guestDetails": {
      const fields = block.showFields ?? { name: true, phone: true, pax: true, remarks: true };
      const KNOWN_GUEST_KEYS = ["name", "phone", "pax", "remarks"] as const;
      const visible = KNOWN_GUEST_KEYS.filter((k) => fields[k] !== false);
      const placeholders: Record<string, string> = { name: "Full name", phone: "Phone number", pax: "Number of guests", remarks: "Remarks" };
      const legacyCustomQuestions = block.customQuestions ?? [];

      // Disabled 7 Aug 2026 -- see LEGACY_CUSTOM_QUESTIONS_ENABLED above.
      // Real `if` rather than an inline `{cond && }` in the JSX for the same
      // reason as RsvpFormRenderer.tsx's legacyQuestionsSection.
      let legacyQuestionsSection: React.ReactNode = null;
      if (LEGACY_CUSTOM_QUESTIONS_ENABLED && legacyCustomQuestions.length > 0) {
        legacyQuestionsSection = (
          <div className="mt-5 pt-5 border-t space-y-3" style={{ borderColor: clr.inputBdr }}>
            <p className="text-[10px] uppercase tracking-[0.28em] font-semibold" style={{ color: accentColor }}>
              Additional questions
            </p>
            {legacyCustomQuestions.map((q) => {
              const cfg = questionFor(q.questionId);
              const qLabel = q.label || cfg?.label || cfg?.text || "Question";
              const qRequired = q.required ?? cfg?.isRequired ?? false;
              const qFieldType = cfg?.typeKey ?? "text";
              const qOpts = fieldOptionsOf(cfg);
              const qStatus = fieldLinkStatus(q.questionId, cfg);
              const qGhosted = qStatus === "hidden" || qStatus === "missing";
              return (
              <div key={q.id} className="space-y-1.5" style={qGhosted ? { opacity: 0.45 } : undefined}>
                <label className="block text-[11px] font-semibold" style={{ color: clr.body }}>
                  {qLabel}{qRequired && <span className="ml-1" style={{ color: accentColor }}>*</span>}
                  {qGhosted && questionStatusBadge(qStatus)}
                </label>
                {renderFieldPreviewMock(qFieldType, qOpts, q.placeholder, clr)}
                {q.hint && <p className="text-[10px]" style={{ color: clr.faint }}>{q.hint}</p>}
              </div>
              );
            })}
          </div>
        );
      }

      return (
        <div className="px-8 py-8">
          <p className="text-[13px] font-semibold mb-1" style={{ color: clr.heading }}>{block.title || "Guest Information"}</p>
          {block.subtitle && <p className="text-xs mb-4" style={{ color: clr.muted }}>{block.subtitle}</p>}
          {!block.subtitle && <div className="mb-4" />}
          <div className="space-y-2">
            {visible.map((f) => (
              <div key={f} className="rounded-xl px-4 py-3 text-[12px]" style={{ background: clr.inputBg, border: `1px solid ${clr.inputBdr}`, color: clr.faint }}>
                {placeholders[f] ?? f}
              </div>
            ))}
          </div>

          {legacyQuestionsSection}

          {isFirstGuestDetailsBlock === false && (
            <p data-testid="canvas-duplicate-rsvp-note" className="mt-4 text-[11px] italic" style={{ color: clr.muted }}>
              Extra RSVP section. Guests only see the first one, so this copy asks nothing.
            </p>
          )}

          {/* Every active question, live from the Questions page -- see
              askedQuestions in the component body. Only the first guestDetails
              block renders these, so a duplicated block doesn't ask twice. */}
          {isFirstGuestDetailsBlock && askedQuestions && askedQuestions.length > 0 && (
            <div className="mt-5 pt-5 border-t space-y-3" style={{ borderColor: clr.inputBdr }}>
              <p className="text-[10px] uppercase tracking-[0.28em] font-semibold" style={{ color: accentColor }}>
                Additional questions
              </p>
              {askedQuestions.map((fc) => {
                const qid = fc.questionId ?? fc.id ?? "";
                const qLabel = fc.label || fc.text || "Question";
                const qFieldType = fc.typeKey ?? "text";
                const qOpts = fieldOptionsOf(fc);
                return (
                  <div key={qid} data-canvas-question={String(qid)} className="space-y-1.5">
                    <label className="block text-[11px] font-semibold" style={{ color: clr.body }}>
                      {qLabel}{fc.isRequired && <span className="ml-1" style={{ color: accentColor }}>*</span>}
                    </label>
                    {renderFieldPreviewMock(qFieldType, qOpts, undefined, clr)}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      );
    }

    case "formField": {
      const cfg = questionFor(block.questionId);
      const fieldLabel = block.label || cfg?.label || cfg?.text || "Field";
      const fieldRequired = block.required ?? cfg?.isRequired ?? false;
      const fieldType = cfg?.typeKey ?? "text";
      const opts = fieldOptionsOf(cfg);
      const status = fieldLinkStatus(block.questionId, cfg);
      const isGhosted = status === "hidden" || status === "missing" || !!isDuplicateFormField;
      return (
        <div className="px-8 py-5" style={isGhosted ? { opacity: 0.45 } : undefined}
          {...(block.questionId && !isDuplicateFormField && status === "active" ? { "data-canvas-question": block.questionId } : {})}>
          <label className="block text-[11px] font-bold uppercase tracking-wider mb-2" style={{ color: clr.muted }}>
            {fieldLabel}{fieldRequired && <span className="ml-1 text-rose-400">*</span>}
            {isDuplicateFormField ? questionStatusBadge("duplicate") : (status === "hidden" || status === "missing") && questionStatusBadge(status)}
          </label>
          {renderFieldPreviewMock(fieldType, opts, block.placeholder, clr)}
          {block.hint && <p className="text-[10px] mt-1.5" style={{ color: clr.faint }}>{block.hint}</p>}
        </div>
      );
    }

    case "cta":
      return (
        <div className={`px-8 py-8 flex ${block.align === "center" ? "justify-center" : block.align === "right" ? "justify-end" : "justify-start"}`}>
          <button className="rounded-full px-10 py-3.5 text-sm font-semibold pointer-events-none transition-shadow"
            style={{
              background: (block as any).ctaColor || accentColor,
              color: (block as any).ctaTextColor || "#fff",
              boxShadow: `0 4px 14px ${((block as any).ctaColor || accentColor)}44`,
            }}>
            {block.label || "Submit RSVP"}
          </button>
        </div>
      );

    case "image": {
      const active = block.images?.find((img) => img.id === block.activeImageId) ?? block.images?.[0];
      const ratio = block.height === "tall" ? "4 / 3" : block.height === "short" ? "16 / 5" : "16 / 7";
      return (
        <div style={{ aspectRatio: ratio }}>
          {isValidSrc(active?.src) ? (
            <img src={active.src} alt={active.alt ?? ""} className="w-full h-full object-cover" loading="lazy" />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center gap-2" style={{ background: clr.inputBg }}>
              <span className="text-3xl" style={{ opacity: 0.2 }}>🖼</span>
              <span className="text-xs" style={{ color: clr.faint }}>Upload an image</span>
            </div>
          )}
        </div>
      );
    }

    case "eventDetails": {
      const showDate = block.showDate ?? true;
      const showTime = block.showTime ?? true;
      const showLocation = block.showLocation ?? true;
      const rawDate = event?.date ?? event?.raw?.eventDate;
      const formattedDate = rawDate
        ? (() => { try { return new Date(rawDate).toLocaleDateString("en-US", { weekday: "long", day: "numeric", month: "long", year: "numeric" }); } catch { return rawDate; } })()
        : "Date TBC";
      const rawTime = event?.raw?.eventTime ?? "";
      // The date above is formatted for guests, so the time must be too:
      // printing rawTime verbatim showed invitees "18:00:00".
      const formattedTime = formatEventTime(rawDate, rawTime) || "Time TBC";
      const location = event?.location ?? event?.raw?.eventLocation ?? "Venue TBC";

      const cards = [
        showDate     && { icon: "📅", label: "Date",  value: formattedDate },
        showTime     && { icon: "⏰", label: "Time",  value: formattedTime },
        showLocation && { icon: "📍", label: "Venue", value: location },
      ].filter(Boolean) as { icon: string; label: string; value: string }[];

      return (
        <div className="px-6 py-10 text-center">
          {block.title && <p className="text-[13px] font-semibold mb-5" style={{ color: clr.body }}>{block.title}</p>}
          <div className="flex gap-2.5 justify-center flex-wrap">
            {cards.map(({ icon, label, value }) => (
              <div key={label} className="flex-1 min-w-[85px] max-w-[150px] rounded-2xl px-3 py-4" style={{ background: clr.pillBg, border: `1px solid ${clr.pillBorder}` }}>
                <div className="text-xl mb-1.5">{icon}</div>
                <div className="text-[9px] font-bold uppercase tracking-widest mb-1" style={{ color: accentColor }}>{label}</div>
                <div className="text-[11px] font-semibold leading-snug" style={{ color: clr.heading }}>{value}</div>
              </div>
            ))}
          </div>
        </div>
      );
    }

    case "countdown": {
      const targetDate = block.targetDate ?? event?.date ?? event?.raw?.eventDate;
      return <CountdownDisplay targetDate={targetDate} label={block.label} accentColor={accentColor} headingColor={clr.heading} bodyColor={clr.body} />;
    }

    case "map": {
      const address = block.address ?? event?.location ?? event?.raw?.eventLocation ?? "";
      const mapLabel = block.mapLabel ?? "Venue";
      const showDirections = block.showDirections ?? true;
      const hasAddress = !!address;
      const embedUrl = `https://maps.google.com/maps?q=${encodeURIComponent(address)}&output=embed&hl=en`;
      return (
        <div className="relative overflow-hidden" style={{ aspectRatio: "16 / 7" }}>
          {hasAddress ? (
            <iframe title="Venue map" src={embedUrl} className="absolute inset-0 w-full h-full border-0" loading="lazy" referrerPolicy="no-referrer-when-downgrade" style={{ pointerEvents: "none" }} />
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2" style={{ background: isLight ? "#e8ebe0" : "#1a2035" }}>
              <span className="text-3xl opacity-30">📍</span>
              <p className="text-xs text-center px-6" style={{ color: clr.muted }}>Add an address in the block settings to show a live map</p>
            </div>
          )}
          {hasAddress && (
            <div className="absolute bottom-3 left-0 right-0 flex flex-col items-center gap-1.5 pointer-events-none">
              <div className="rounded-xl px-4 py-2 text-center shadow-lg" style={{ background: isLight ? "rgba(255,255,255,0.92)" : "rgba(15,23,42,0.85)", border: `1px solid ${clr.pillBorder}` }}>
                <p className="text-[9px] font-bold uppercase tracking-widest mb-0.5" style={{ color: accentColor }}>{mapLabel}</p>
                <p className="text-xs font-semibold" style={{ color: clr.heading }}>{address}</p>
              </div>
              {showDirections && <span className="text-[10px] font-semibold underline" style={{ color: accentColor }}>Get Directions</span>}
            </div>
          )}
        </div>
      );
    }

    default:
      return null;
  }
}

// ─── Canvas block wrapper (V4, with drop zone + duplicate) ─────────────────

/** A section's own picture as CSS, drawn the way the guest page draws it. */
function sectionPhoto(block: RsvpBlock): React.CSSProperties | null {
  const img = block.background?.images?.find((i) => i.id === block.background?.activeImageId) ?? block.background?.images?.[0] ?? block.sectionImage;
  const overlay = block.background?.overlay ?? 0.4;
  return img?.src
    ? { backgroundImage: `linear-gradient(rgba(15,23,42,${overlay}),rgba(15,23,42,${overlay})), url(${img.src})`, backgroundSize: "cover", backgroundPosition: "center" }
    : null;
}

// Left out of thumbnails: a live timer and a map frame per tile are not worth their cost.
const NO_THUMB = new Set<RsvpBlock["type"]>(["countdown", "map"]);
const THUMB_SCALE = 0.27;

/** The top of the host's own invitation in a template's look, scaled down. */
function TemplateThumb({ look, template, event }: { look: DesignState; template: RsvpTemplate; event?: Event }) {
  const isLight = look.globalBackgroundType === "color" && isLightColor(look.globalBackgroundColor);
  const showsPicture = look.globalBackgroundType === "image" && !!look.globalBackgroundAsset;
  return (
    <div className="absolute inset-0 bg-cover bg-center" style={{ backgroundImage: `url(${templateArtThumb(template)})` }}>
      <div className="absolute left-1/2 top-4 overflow-hidden rounded-[2rem] shadow-2xl"
        style={{ width: 393, height: 700, transform: `translateX(-50%) scale(${THUMB_SCALE})`, transformOrigin: "top center", backgroundColor: look.globalBackgroundColor, fontFamily: look.globalFontFamily || "Georgia, 'Times New Roman', serif" }}>
        {showsPicture && <div className="absolute inset-0 bg-cover bg-center" style={{ backgroundImage: `url(${look.globalBackgroundAsset})` }} />}
        <div className="absolute inset-0" style={{ background: `rgba(15,23,42,${look.globalOverlay})` }} />
        <div className="relative">
          {look.blocks.filter((b) => !NO_THUMB.has(b.type)).slice(0, 5).map((b) => {
            const photo = sectionPhoto(b);
            return <div key={b.id} style={photo ?? undefined}>{renderSectionContent(b, look.accentColor, photo ? false : isLight, event)}</div>;
          })}
        </div>
      </div>
    </div>
  );
}

function V4CanvasBlock({
  block, isSelected, accentColor, globalIsLight, event, questions, askedQuestions, isFirstGuestDetailsBlock, isDuplicateFormField, isFirst, isLast, duplicateDisabled,
  onSelect, onMoveUp, onMoveDown, onRemove, onDuplicate, onDropAbove,
}: {
  block: RsvpBlock; isSelected: boolean; accentColor: string; globalIsLight: boolean;
  event?: Event; questions?: FormFieldConfig[]; askedQuestions?: FormFieldConfig[]; isFirstGuestDetailsBlock?: boolean; isDuplicateFormField?: boolean;
  isFirst: boolean; isLast: boolean; duplicateDisabled?: boolean;
  onSelect: () => void; onMoveUp: () => void; onMoveDown: () => void;
  onRemove: () => void; onDuplicate: () => void;
  onDropAbove: (sourceId: string) => void;
}) {
  const [dropHighlight, setDropHighlight] = useState(false);

  const photo = sectionPhoto(block);
  const isLight = photo ? false : globalIsLight;

  return (
      <div
        className="relative group cursor-pointer"
        data-block-id={block.id}
        style={photo ?? {}}
        onClick={onSelect}
        draggable
        onDragStart={(e) => e.dataTransfer.setData("text/plain", block.id)}
      >
        {/* Drop zone: absolute so it adds no layout height (keeps canvas spacing identical to preview/public) */}
        <div
          className={`absolute left-4 right-4 rounded-full transition-all duration-150 z-20 ${dropHighlight ? "bg-primary/60 h-1.5" : "h-2"}`}
          style={{ top: -4 }}
          onDragOver={(e) => { e.preventDefault(); setDropHighlight(true); }}
          onDragLeave={() => setDropHighlight(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDropHighlight(false);
            const sourceId = e.dataTransfer.getData("text/plain");
            if (sourceId && sourceId !== block.id) onDropAbove(sourceId);
          }}
        />
        {/* Selection border */}
        {isSelected && <div className="absolute inset-0 border-2 border-primary pointer-events-none z-10 rounded-sm" />}
        {!isSelected && <div className="absolute inset-0 border-2 border-dashed border-transparent group-hover:border-primary/30 pointer-events-none z-10 transition-colors" />}

        {/* Label badge */}
        {isSelected && (
          <div className="absolute z-20 text-white text-[10px] font-bold px-2.5 py-0.5 uppercase tracking-wider rounded-t" style={{ top: -22, left: 0, background: "var(--color-primary, #6366f1)" }}>
            {BLOCK_LABEL[block.type] ?? block.type}
          </div>
        )}

        {/* V4 Action bar, includes Duplicate */}
        {isSelected && (
          <div className="absolute z-20 flex bg-white border border-gray-200 shadow-md rounded-t overflow-hidden -top-6 right-0 max-md:top-1 max-md:right-1 max-md:rounded-md" onClick={(e) => e.stopPropagation()}>
            {[
              { label: "↑", title: "Move up",    fn: onMoveUp,    disabled: isFirst },
              { label: "↓", title: "Move down",  fn: onMoveDown,  disabled: isLast },
              { label: "⧉", title: duplicateDisabled ? "Can't duplicate the RSVP form" : "Duplicate (Ctrl+D)", fn: onDuplicate, disabled: duplicateDisabled },
              { label: "✕", title: "Remove (Del)",       fn: onRemove },
            ].map(({ label, title, fn, disabled }, i, arr) => (
              <button key={label} title={title} onClick={disabled ? undefined : fn}
                className={`px-2.5 py-1 text-[11px] max-md:min-h-[40px] max-md:min-w-[40px] max-md:text-sm transition ${disabled ? "text-gray-200 cursor-not-allowed" : "text-gray-500 hover:bg-rose-50 hover:text-rose-500"} ${i < arr.length - 1 ? "border-r border-gray-100" : ""}`}>
                {label}
              </button>
            ))}
          </div>
        )}

        <div>{renderSectionContent(block, accentColor, isLight, event, questions, askedQuestions, isFirstGuestDetailsBlock, isDuplicateFormField)}</div>
        <div className="h-px" style={{ background: "rgba(255,255,255,0.04)" }} />
      </div>
  );
}

// ─── Left panel block item ──────────────────────────────────────────────────

function BlockItem({ icon, label, desc, onAdd }: { icon: string; label: string; desc: string; onAdd: () => void }) {
  return (
    <button type="button" onClick={onAdd}
      className="flex items-center gap-3 w-full px-3 py-2.5 rounded-lg text-left border border-transparent hover:bg-primary/5 hover:border-primary/20 group transition-all mb-0.5">
      <div className="w-7 h-7 rounded-md bg-gray-100 flex items-center justify-center text-sm shrink-0 group-hover:bg-primary/10 transition">{icon}</div>
      <div className="min-w-0">
        <p className="text-[13px] font-medium text-gray-600 group-hover:text-primary leading-tight truncate">{label}</p>
        <p className="text-[10px] text-gray-400 truncate">{desc}</p>
      </div>
      <span aria-hidden="true" className="ml-auto text-gray-300 group-hover:text-rose-300 text-xs shrink-0">+</span>
    </button>
  );
}

// ─── Left panel layer row ───────────────────────────────────────────────────

function LayerRow({
  block, index, isSelected, isDragging, accentColor, duplicateDisabled,
  onSelect, onDragStart, onDragOver, onDragEnd, onMoveUp, onMoveDown, onRemove, onDuplicate,
}: {
  block: RsvpBlock; index: number; isSelected: boolean; isDragging: boolean; accentColor: string; duplicateDisabled?: boolean;
  onSelect: () => void; onDragStart: React.DragEventHandler; onDragOver: React.DragEventHandler;
  onDragEnd: () => void; onMoveUp: () => void; onMoveDown: () => void; onRemove: () => void; onDuplicate: () => void;
}) {
  return (
    <div draggable onDragStart={onDragStart} onDragOver={onDragOver} onDragEnd={onDragEnd} onClick={onSelect}
      className={`flex items-center gap-2.5 px-3 py-2 rounded-lg cursor-pointer border transition-all select-none group mb-0.5 ${
        isSelected ? "border-rose-200 bg-rose-50" : isDragging ? "border-dashed border-gray-300 bg-gray-50 opacity-50" : "border-transparent hover:border-gray-100 hover:bg-gray-50"
      }`}>
      <span className="text-gray-300 text-xs cursor-grab active:cursor-grabbing shrink-0">⠿</span>
      <div className="w-6 h-6 rounded-md flex items-center justify-center text-[11px] font-bold text-white shrink-0" style={{ background: accentColor }}>
        {ALL_BLOCKS.find((b) => b.type === block.type)?.icon ?? block.type[0].toUpperCase()}
      </div>
      <div className="flex-1 min-w-0">
        <p className={`text-[12px] font-semibold truncate leading-tight ${isSelected ? "text-primary" : "text-gray-600"}`}>
          {BLOCK_LABEL[block.type] ?? block.type}
        </p>
        <p className="text-[10px] text-gray-400">#{index + 1}</p>
      </div>
      <div className="flex items-center gap-0.5 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100 transition" onClick={(e) => e.stopPropagation()}>
        <button onClick={onMoveUp}    title="Move up"    className="w-5 h-5 max-md:w-10 max-md:h-10 flex items-center justify-center rounded text-gray-400 hover:bg-gray-200 hover:text-gray-600 text-xs transition">↑</button>
        <button onClick={onMoveDown}  title="Move down"  className="w-5 h-5 max-md:w-10 max-md:h-10 flex items-center justify-center rounded text-gray-400 hover:bg-gray-200 hover:text-gray-600 text-xs transition">↓</button>
        <button onClick={duplicateDisabled ? undefined : onDuplicate} disabled={duplicateDisabled}
          title={duplicateDisabled ? "Can't duplicate the RSVP form" : "Duplicate"}
          className={`w-5 h-5 max-md:w-10 max-md:h-10 flex items-center justify-center rounded text-xs transition ${duplicateDisabled ? "text-gray-200 cursor-not-allowed" : "text-gray-400 hover:bg-primary/10 hover:text-primary"}`}>⧉</button>
        <button onClick={onRemove}    title="Remove"     className="w-5 h-5 max-md:w-10 max-md:h-10 flex items-center justify-center rounded text-gray-400 hover:bg-rose-50 hover:text-rose-500 text-xs transition">✕</button>
      </div>
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Main V4 Page
// ═════════════════════════════════════════════════════════════════════════════

/**
 * A comparable fingerprint of everything the host can edit (not the server
 * bookkeeping: version, selection, loaded flag). Equal fingerprints mean there
 * is nothing unsaved, so Undo back to the saved state reads as clean again.
 */
function designSignature(d: Pick<DesignState,
  "blocks" | "globalBackgroundType" | "globalBackgroundAsset" | "globalBackgroundColor" | "globalOverlay" | "accentColor" |
  "globalMusicUrl" | "submitButtonColor" | "submitButtonTextColor" | "submitButtonLabel" | "globalFontFamily" |
  "contentWidth" | "blockMarginX" | "blockMarginY" | "previewBackdropColor" | "previewBackdropImage">): string {
  return JSON.stringify([
    d.blocks, d.globalBackgroundType, d.globalBackgroundAsset, d.globalBackgroundColor, d.globalOverlay, d.accentColor,
    d.globalMusicUrl, d.submitButtonColor, d.submitButtonTextColor, d.submitButtonLabel, d.globalFontFamily,
    d.contentWidth, d.blockMarginX, d.blockMarginY, d.previewBackdropColor, d.previewBackdropImage,
  ]);
}

function formatSavedAt(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

/**
 * Keyed by event so that switching A -> B remounts the editor: B starts with
 * its own blocks, undo stack, version and links, and nothing A was still
 * loading or saving can land in B. (react-query keys A's late response under
 * A's own cache entry; the editor instance that wanted it is already gone.)
 */
export default function RsvpDesignV4Page() {
  // Toasts open below the designer's 52px top bar, never over Save draft or Publish.
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--toast-top", "64px");
    return () => { root.style.removeProperty("--toast-top"); };
  }, []);
  const ctx = useEventContext();
  const { eventId: ctxEventId, event: ctxEvent, events, setEventId } = ctx ?? {};
  // The event the editor is actually showing. It follows the context except
  // while the host has unsaved edits: then it is held here until they choose
  // Save / Discard / Stay, so the remount below cannot silently drop their work.
  const [heldId, setHeldId] = useState<string | undefined>(ctxEventId);
  const [switching, setSwitching] = useState<{ to: string | undefined } | null>(null);
  const [isSavingForSwitch, setIsSavingForSwitch] = useState(false);
  const bridge = useRef<EditorBridge>({ dirty: false, questionDirty: false, questionSaving: false, save: async () => null });
  // Mirrors bridge.questionSaving so the switch dialog re-renders when the write lands.
  const [childQuestionSaving, setChildQuestionSaving] = useState(false);
  // Live copies of the editor's other flags: the switch dialog is worded from what is unsaved NOW,
  // not from what was unsaved when it opened (a slow question save can land while it is open).
  const [childDirty, setChildDirty] = useState(false);
  const [childQuestionDirty, setChildQuestionDirty] = useState(false);

  const heldEvent = ctxEventId === heldId ? ctxEvent : events?.find((e) => e.id === heldId);

  useEffect(() => {
    // Responds to an outside change (the event switcher) and must read the editor's
    // live dirty flags from the bridge ref, which a render-time update cannot do.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (ctxEventId === heldId) { setSwitching(null); return; }
    const qHeld = bridge.current.questionDirty || bridge.current.questionSaving;
    if (!bridge.current.dirty && !qHeld) { setHeldId(ctxEventId); setSwitching(null); return; }
    // Only the target is kept: the dialog's wording follows the editor's live flags.
    setSwitching({ to: ctxEventId });
  }, [ctxEventId, heldId]);

  // Which designer an event uses is stored per event. After the host moves to a
  // different event here, go back through the dispatcher so a v3 event is opened
  // in v3 and never edited (and re-saved as v4) in this page.
  const navigate = useNavigate();
  const location = useLocation();
  const prevHeldId = useRef(heldId);
  useEffect(() => {
    const prev = prevHeldId.current;
    prevHeldId.current = heldId;
    if (prev && heldId && prev !== heldId) navigate({ pathname: DESIGNER_PATH, search: location.search }, { replace: true });
  }, [heldId, navigate, location.search]);

  const adoptSwitch = () => {
    // A question write still in flight is never dropped by a switch: wait for it.
    if (bridge.current.questionSaving) return;
    setHeldId(switching?.to); setSwitching(null);
  };
  const stayOnEvent = () => {
    // Put the shared selection back, so the rest of the app agrees with the editor.
    if (heldId) setEventId?.(heldId);
    setSwitching(null);
  };
  const saveThenSwitch = async () => {
    if (bridge.current.questionSaving) return;
    setIsSavingForSwitch(true);
    try {
      const v = await bridge.current.save();
      if (v !== null) adoptSwitch();
    } finally { setIsSavingForSwitch(false); }
  };

  return (
    <>
      <RsvpDesignV4Editor key={heldId ?? "none"} eventId={heldId} event={heldEvent} suspended={!!switching} onBridge={(b) => { bridge.current = b; setChildQuestionSaving(b.questionSaving); setChildDirty(b.dirty); setChildQuestionDirty(b.questionDirty); }} />
      {switching && (
        <div className="fixed inset-0 z-[70]">
          {!childDirty && !childQuestionSaving && !childQuestionDirty ? (
            // The question save landed while this was open and the design has nothing unsaved.
            <UnsavedDialog
              testId="switch-event-dialog"
              title="Switch event?"
              message={`${QUESTION_SAVED_MSG} You can switch events now.`}
              onDismiss={stayOnEvent}
              actions={[
                { label: "Stay on this event", onClick: stayOnEvent },
                { label: "Switch event", onClick: adoptSwitch, variant: "primary" },
              ]}
            />
          ) : !childDirty ? (
            <UnsavedDialog
              testId="switch-event-dialog"
              title="Switch event with an unfinished question?"
              message={childQuestionSaving
                ? QUESTION_SAVING_MSG
                : "You have typed into a question that is not saved. Switching events now would lose it."}
              onDismiss={stayOnEvent}
              actions={[
                { label: "Keep editing", onClick: stayOnEvent },
                { label: "Discard and switch", onClick: adoptSwitch, variant: "danger", disabled: childQuestionSaving },
              ]}
            />
          ) : (
            <UnsavedDialog
              testId="switch-event-dialog"
              title="Switch event with unsaved changes?"
              message={childQuestionSaving
                ? QUESTION_SAVING_MSG
                : childQuestionDirty
                  ? "You have unsaved changes to this RSVP design and an unfinished question. Saving the draft saves only the design: the question is not saved and would be lost."
                  : "You have unsaved changes to this RSVP design. Switching events now would lose them."}
              busy={isSavingForSwitch}
              onDismiss={stayOnEvent}
              actions={[
                { label: "Stay on this event", onClick: stayOnEvent },
                { label: isSavingForSwitch ? "Saving..." : childQuestionDirty ? "Save draft and switch (question is dropped)" : "Save draft and switch", onClick: () => void saveThenSwitch(), variant: "primary", disabled: childQuestionSaving },
                { label: "Discard and switch", onClick: adoptSwitch, variant: "danger", disabled: childQuestionSaving },
              ]}
            />
          )}
        </div>
      )}
    </>
  );
}

/** What the page wrapper needs from the editor to guard an event switch. */
interface EditorBridge {
  dirty: boolean;
  /** The inline question form holds input that is not saved (not part of the design). */
  questionDirty: boolean;
  /** A question write is in flight: no discard or switch may drop it until it lands. */
  questionSaving: boolean;
  /** Saves a draft; resolves to the new version or null when it did not save. */
  save: () => Promise<number | null>;
}

function RsvpDesignV4Editor({ eventId, event, suspended = false, onBridge }: { eventId?: string; event?: Event; /** A dialog owned by the page wrapper is open: editor shortcuts stand down. */ suspended?: boolean; onBridge: (b: EditorBridge) => void }) {
  const { eventsLoading } = useEventContext() ?? {};
  const qc = useQueryClient();

  // isLoading (not isPending) so a disabled query -- no eventId yet -- reads as
  // settled rather than blocking the seed below forever.
  const {
    data: serverFormFieldsData,
    isLoading: isLoadingQuestions,
    isError: isQuestionsError,
    isFetching: isFetchingQuestions,
    fetchStatus: questionsFetchStatus,
    refetch: refetchQuestions,
  } = useFormFields(eventId, { enabled: !!eventId });
  // TanStack parks a query while the browser is offline: isLoading is then false
  // with no data and no error. That is not "loaded", so the first initialisation
  // waits for real data (an empty array counts as a successful read).
  const questionsPaused = questionsFetchStatus === "paused" && serverFormFieldsData === undefined;
  const serverFormFields = useMemo(() => serverFormFieldsData ?? [], [serverFormFieldsData]);
  // The question bank could not be read AND there is nothing cached: this is not
  // "no questions". The editor stays closed (nothing seeded, saved or previewed)
  // until a Retry succeeds. A failed BACKGROUND refresh keeps the list we have.
  const questionsLoadFailed = isQuestionsError && serverFormFieldsData === undefined;
  const questionsRefreshFailed = isQuestionsError && serverFormFieldsData !== undefined;
  // The canvas shows the live question list, so it must follow edits made in
  // another tab (and a return to the foreground) even while the Questions tab
  // is closed. Scoped to THIS event: a message for another event is ignored.
  useQuestionsLiveSync(eventId);
  const {
    data: savedDesign,
    isLoading: isLoadingDesign,
    isError: isDesignError,
    error: designError,
    refetch: refetchDesign,
    isFetching: isFetchingDesign,
  } = useRsvpDesign(eventId ?? "");
  const { mutateAsync: saveDesignAsync, isPending: isSaving, data: saveResponse } = useSaveRsvpDesign(eventId ?? "");
  const { mutateAsync: publishDesignAsync, isPending: isPublishing } = usePublishRsvpDesign(eventId ?? "");
  const { mutateAsync: uploadMedia } = useUploadMedia();

  // ── Consolidated state ────────────────────────────────────────────────────
  const [state, dispatch] = useReducer(designReducer, initialState);
  const { blocks, selectedId, globalBackgroundType, globalBackgroundAsset, globalBackgroundColor, globalOverlay, accentColor, globalMusicUrl, submitButtonColor, submitButtonTextColor, submitButtonLabel, globalFontFamily, contentWidth, blockMarginX, blockMarginY, version, isDesignLoaded, previewBackdropColor, previewBackdropImage, confirmedNoDesign } = state;

  const { pushSnapshot, undo, redo, canUndo, canRedo } = useUndoRedo(state, dispatch);
  // The latest committed editor state, for async work (save, uploads) that must
  // not trust the render closure it started in.
  const stateRef = useRef(state);
  useEffect(() => { stateRef.current = state; });

  // ── Unsaved-changes tracking ──────────────────────────────────────────────
  // Last confirmed save/load, compared with the live editor to know about unsaved edits.
  const [savedSig, setSavedSig]           = useState<string | null>(null);
  const designSig = useMemo(
    () => designSignature(state),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [blocks, globalBackgroundType, globalBackgroundAsset, globalBackgroundColor, globalOverlay, accentColor, globalMusicUrl,
     submitButtonColor, submitButtonTextColor, submitButtonLabel, globalFontFamily, contentWidth, blockMarginX, blockMarginY,
     previewBackdropColor, previewBackdropImage]
  );
  // The first fingerprint after the design (or the starter) is in place is the
  // baseline. Setting savedSig to null re-baselines on the next render. Adjusted
  // during render (React's pattern for state derived from a change) rather than in
  // an effect, so there is no extra commit with a stale "dirty" reading.
  if (isDesignLoaded && savedSig === null) setSavedSig(designSig);
  const isDirty = isDesignLoaded && savedSig !== null && savedSig !== designSig;

  // ── V4 UI state ───────────────────────────────────────────────────────────
  const [leftTab, setLeftTab]       = useState<StudioTool>("blocks");
  const [rightTab, setRightTab]     = useState<"block" | "page">("block");
  const [zoom, setZoom]             = useState(100);
  // A template shown on the canvas but not accepted. Never part of the design: it
  // is not saved, not undoable and does not make the draft read as unsaved.
  const [trial, setTrial]           = useState<RsvpTemplate | null>(null);
  // Tablets and small laptops: the tool panel floats over the canvas, so it starts closed.
  const isCompact = useMediaQuery("(max-width: 1099px)");
  const [leftCollapsed, setLeftCollapsed] = useState(isCompact);
  const [blockSearch, setBlockSearch]     = useState("");
  const [contentOpen, setContentOpen]     = useState(true);
  const [fromEventOpen, setFromEventOpen] = useState(true);
  const [presetsOpen, setPresetsOpen]     = useState(true);
  const [draggingId, setDraggingId]       = useState<string | null>(null);
  const [isUploadingForSave, setIsUploadingForSave] = useState(false);
  const [showPreview, setShowPreview]     = useState(false);
  // Separate signals, never one shared "success" flag (see designer/designStatus).
  // liveVersion: the version the server confirmed as published; null = unknown.
  const [liveVersion, setLiveVersion]     = useState<number | null>(null);
  const [savePhase, setSavePhase]         = useState<"idle" | "uploading" | "saving">("idle");
  const [publishingVersion, setPublishingVersion] = useState<number | null>(null);
  const [shareToken, setShareToken]       = useState<string | null>(null);
  // The only guest link: the event's slug URL, or null when it has no slug.
  const guestUrl = buildGuestUrl(event?.slug);
  const publicLink = guestUrl;
  const [showSharePanel, setShowSharePanel] = useState(false);
  const [justPublished, setJustPublished] = useState(false);
  const [isRetryingLink, setIsRetryingLink] = useState(false);
  const [moreOpen, setMoreOpen]           = useState(false);
  const [leaveAttempt, setLeaveAttempt]   = useState<null | { stay: () => void; leave: () => void; inApp?: boolean }>(null);
  const [isSavingForLeave, setIsSavingForLeave] = useState(false);
  const previewButtonRef = useRef<HTMLButtonElement>(null);
  const previewButtonNarrowRef = useRef<HTMLButtonElement>(null);
  // Questions tab / drawer. Question writes are API writes, not design edits:
  // nothing here goes through pushSnapshot or the dirty fingerprint.
  const isNarrow = useIsNarrow();
  const [questionDirty, setQuestionDirty] = useState(false);
  const [questionExit, setQuestionExit]   = useState<null | { run: () => void }>(null);
  const [drawerOpen, setDrawerOpen]       = useState(false);
  // Narrow screens show ONE sheet at a time: Questions (drawerOpen) or one of these.
  const [narrowPanel, setNarrowPanel]     = useState<null | Exclude<StudioTool, "questions"> | "properties">(null);
  const drawerTriggerRef = useRef<HTMLElement | null>(null);
  // Crossing the phone/desktop breakpoint swaps the Questions drawer for the left
  // tab (or back). The unsaved question lives in questionDraftStore, so it comes
  // along: land where the host can see it instead of leaving it hidden.
  const [wasNarrow, setWasNarrow] = useState(isNarrow);
  if (wasNarrow !== isNarrow) {
    setWasNarrow(isNarrow);
    if (isNarrow) {
      setNarrowPanel(null);
      if (leftTab === "questions") { setLeftTab("blocks"); if (questionDirty) setDrawerOpen(true); }
    } else {
      setNarrowPanel(null);
      if (drawerOpen) { setDrawerOpen(false); setLeftTab("questions"); }
    }
  }
  const drawerRef = useRef<HTMLDivElement>(null);
  const leftPanelRef = useRef<HTMLElement>(null);
  const rightPanelRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLElement>(null);
  const [pendingScroll, setPendingScroll] = useState<string | null>(null);
  const [vv, setVv] = useState<{ bottom: number; height: number } | null>(null);
  // Local (blob) address of a page background -> the cache id holding its file.
  // Keyed by address, not "the last one", so Undo back to an older background
  // still knows where its file is.
  const bgCacheIdByUrlRef = useRef(new Map<string, string>());
  // Cache entries whose image is already uploaded. They are NOT cleared at save:
  // Undo can still bring the local address back, and it must stay usable. They go
  // when the editor closes.
  const settledCacheIdsRef = useRef(new Set<string>());
  // NOTE: the editor never deletes remote media. A replaced file may still be used
  // by the published version or an older version (Undo, history restore), and the
  // server does not check that. Orphans are left alone on purpose.
  // One save at a time, decided synchronously: Ctrl+S, the buttons and "save then
  // leave" all go through the same latch, so two cannot overlap.
  const saveLockRef = useRef(false);
  const publishLockRef = useRef(false);
  // A local image that can no longer be saved (its stored copy is gone).
  const [assetProblem, setAssetProblem] = useState<null | { message: string; blockId: string | null }>(null);
  // Unsaved question input lives outside the panel so a breakpoint change cannot drop it.
  const [questionDraftStore] = useState(createQuestionDraftStore);
  // A question write in flight. Nothing may discard that question or leave until it lands.
  const questionSaving = useSyncExternalStore(questionDraftStore.subscribe, () => questionDraftStore.get().saving);
  // Dirty or still being written: either way leaving would drop it.
  const questionHeld = questionDirty || questionSaving;
  const warnQuestionSaving = () => { toast(QUESTION_SAVING_MSG, { id: "question-saving" }); };
  // Where focus returns when the last modal closes.
  const focusReturnRef = useRef<HTMLElement | null>(null);
  // The server version this editor was loaded from (null = started from the
  // starter template, i.e. the server confirmed there was no design). Compared
  // with the server's latest right before every save.
  const baseVersionRef = useRef<number | null>(null);
  // Set while the editor is unmounted (event switched), so a slow save started
  // for event A cannot touch the screen for event B.
  const aliveRef = useRef(true);
  // Re-armed on mount too: StrictMode runs mount, cleanup, mount in development.
  useEffect(() => { aliveRef.current = true; return () => { aliveRef.current = false; }; }, []);
  // Local copies of images that were uploaded and saved are dropped when the editor
  // closes, never earlier (Undo may still need them).
  useEffect(() => {
    const settled = settledCacheIdsRef.current;
    return () => { settled.forEach((id) => { removeCachedImage(id).catch(() => {}); }); };
  }, []);
  // Someone else saved a newer version since this editor loaded.
  // `retryOf`: set when this came from retrying the publish of that (older) version.
  const [conflict, setConflict] = useState<{ latest: LoadedRsvpDesign; intent: "save" | "publish"; base: number | null; retryOf?: number } | null>(null);
  // Draft saved but Publish was refused or failed: retry publishes ONLY this version.
  const [publishFailure, setPublishFailure] = useState<{ version: number; message: string; outcome: "refused" | "unknown" } | null>(null);
  const [isRetryingPublish, setIsRetryingPublish] = useState(false);
  // The saved design could not be loaded (as opposed to there being none). Until
  // it loads, nothing is seeded and nothing can be saved.
  const designLoadFailed = isDesignError && !savedDesign;

  // GetQuestions deliberately returns hidden questions too, since the Questions page
  // needs them to offer "unhide". The designer must not: a hidden question is not
  // on the invite, so offering it to link would create a field guests never see.
  const availableQuestions = useMemo<FormFieldConfig[]>(
    () =>
      serverFormFields
        .filter((q) => q.isActive !== false && q.isDeleted !== true)
        .slice()
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    [serverFormFields]
  );

  // The unfiltered list, for diagnosing an EXISTING link only. A block pointing at
  // a hidden or deleted question still needs to be explained to the couple, even
  // though that question can no longer be chosen. See BlockEditor's link status.
  const allQuestions = useMemo<FormFieldConfig[]>(
    () => serverFormFields.slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    [serverFormFields]
  );

  // Every questionId covered by a standalone formField block. New formField
  // blocks can no longer be added (see BlockEditor.tsx), so this only matters
  // for a design built before this change -- its question keeps asking in its
  // own designed position instead of being asked twice.
  // A second formField block for the same question: the guest page asks it once
  // (at the first position), so the canvas marks the extra copy instead of
  // showing it as a second input.
  const duplicateFormFieldBlockIds = useMemo(() => {
    const seen = new Set<string>();
    const dup = new Set<string>();
    for (const b of blocks) {
      if (b.type !== "formField" || !b.questionId) continue;
      if (seen.has(b.questionId)) dup.add(b.id); else seen.add(b.questionId);
    }
    return dup;
  }, [blocks]);

  // Every active question the couple's guests are actually asked. The
  // Questions page (isActive + Order) is the only source of truth for this --
  // mirrors RsvpFormRenderer's identical askedQuestions on the guest side.
  // Same resolver as the guest form: active, not owned by a legacy standalone
  // formField block, de-duplicated by id.
  const askedQuestions = useMemo(
    () => resolveVisibleQuestions(blocks, availableQuestions),
    [blocks, availableQuestions]
  );
  const hiddenQuestionCount = useMemo(
    () => allQuestions.filter((q) => q.isActive === false && q.isDeleted !== true).length,
    [allQuestions]
  );

  // Drives the "RSVP Form" preset button's disabled state. Reads live `blocks`
  // rather than `savedDesign`/`isDesignLoaded`, so it's correct with no extra
  // cases to special-case: a brand-new, never-saved design still starts from
  // initialState's seeded guestDetails block (see line ~138), so this is
  // already truthy on first render, before any fetch resolves and before the
  // couple has saved anything -- the preset stays disabled from the start
  // instead of only after a save. It only goes empty once a *loaded* design
  // genuinely has no guestDetails block (couple deleted it, saved or not).
  const firstGuestDetailsBlockId = useMemo(
    () => blocks.find((b) => b.type === "guestDetails")?.id,
    [blocks]
  );

  // One shape for questions carried inside a guestDetails block, shared by the
  // first-time seed, the auto-merge-on-load below, and the RSVP-form preset so
  // the three can't drift apart. label/required stay unset on purpose -- the
  // live question owns them, see applyQuestionToBlock. Takes an explicit field
  // list (rather than always using availableQuestions) so callers can build
  // entries for just the questions they care about -- e.g. only the ones not
  // yet covered by any block, without touching entries that already exist.
  const buildCustomQuestionEntries = useCallback(
    (fields: FormFieldConfig[]) =>
      fields.map((field) => ({
        id: uid(),
        questionId: String(field.id ?? (field as any).questionId ?? ""),
        label: undefined as string | undefined,
        placeholder: Array.isArray(field.options) ? String(field.options[0] ?? "") : "",
        required: undefined as boolean | undefined,
        hint: undefined as string | undefined,
      })),
    []
  );

  // Appends any active question not yet covered by any block into the first
  // guestDetails block, non-destructively -- existing entries (and any custom
  // label/order the couple already set) are left untouched. No-op if every
  // active question is already covered, or if the design has no guestDetails
  // block to append into.
  const mergeUncoveredQuestions = useCallback(
    (designBlocks: RsvpBlock[]): RsvpBlock[] => {
      const covered = coveredQuestionIds(designBlocks);
      const missing = availableQuestions.filter(
        (q) => !covered.has(String(q.id ?? q.questionId ?? ""))
      );
      if (missing.length === 0) return designBlocks;

      const target = designBlocks.find((b) => b.type === "guestDetails");
      if (!target || target.type !== "guestDetails") return designBlocks;

      const withMerged: RsvpBlock = {
        ...target,
        customQuestions: [...(target.customQuestions ?? []), ...buildCustomQuestionEntries(missing)],
      };

      return designBlocks.map((b) => (b === target ? withMerged : b));
    },
    [availableQuestions, buildCustomQuestionEntries]
  );

  const selectedBlock = useMemo(
    () => blocks.find((b) => b.id === selectedId) ?? null,
    [blocks, selectedId]
  );

  // Filter blocks in search
  const filteredContentBlocks = blockSearch
    ? CONTENT_BLOCKS.filter((b) => b.label.toLowerCase().includes(blockSearch.toLowerCase()) || b.desc.toLowerCase().includes(blockSearch.toLowerCase()))
    : CONTENT_BLOCKS;
  const filteredEventBlocks = blockSearch
    ? FROM_EVENT_BLOCKS.filter((b) => b.label.toLowerCase().includes(blockSearch.toLowerCase()) || b.desc.toLowerCase().includes(blockSearch.toLowerCase()))
    : FROM_EVENT_BLOCKS;

  // ── Cleanup expired cache on mount ────────────────────────────────────────
  useEffect(() => { cleanupExpiredImages(7).catch(() => {}); }, []);

  // ── Sync version from save response ───────────────────────────────────────
  useEffect(() => {
    // Only a confirmed save carries a version: a refusal that happens to include
    // one must not make the draft read as saved.
    if (saveResponse && envelopeError(saveResponse) === null && isPositiveInt(saveResponse.data?.version))
      dispatch({ type: "SET_VERSION", payload: saveResponse.data.version });
  }, [saveResponse]);

  // The server tells us the LATEST version's published flag. When it is true,
  // that version is live. A newer API also reports publishedVersion: a number is
  // the live version, null means nothing has been published. Without it (older
  // API) a draft says nothing about older versions, so unknown stays unknown.
  useEffect(() => {
    if (savedDesign?.isPublished === true && typeof savedDesign.version === "number") {
      setLiveVersion(savedDesign.version);
    } else if (typeof savedDesign?.publishedVersion === "number") {
      setLiveVersion(savedDesign.publishedVersion);
    }
  }, [savedDesign?.isPublished, savedDesign?.version, savedDesign?.publishedVersion]);

  // "never": the server confirmed nothing is published, so the guest link shows no
  // invitation and must not be offered for sharing. "unknown": older API.
  // A confirmed absence of any design (404) is "never" too: there is nothing to
  // publish yet, so the link must not be offered. Only an older API that answers
  // with a design but no publishedVersion stays "unknown".
  const publishState: "live" | "never" | "unknown" =
    liveVersion != null
      ? "live"
      : savedDesign === null || confirmedNoDesign || savedDesign?.publishedVersion === null
        ? "never"
        : "unknown";

  // ── Load saved design ─────────────────────────────────────────────────────
  // Puts a server design into the editor. `reset` also clears anything the
  // design does not carry (used by "Reload server version", so local-only
  // values cannot leak into what is supposed to be the server's copy).
  const applyServerDesign = useCallback((design: LoadedRsvpDesign, reset = false) => {
    if (!design.blocks?.length) return;
    // Disabled 7 Aug 2026: superseded by askedQuestions, which renders every
    // active question live instead of needing one merged into customQuestions
    // on load. See LEGACY_CUSTOM_QUESTIONS_ENABLED above.
    const loaded = LEGACY_CUSTOM_QUESTIONS_ENABLED
      ? mergeUncoveredQuestions(sanitizeBlocks(design.blocks))
      : sanitizeBlocks(design.blocks);
    const patch: Partial<DesignState> = { blocks: loaded };
    if (design.globalBackgroundType)  patch.globalBackgroundType = design.globalBackgroundType;
    if (design.globalBackgroundAsset && !isBlob(design.globalBackgroundAsset)) patch.globalBackgroundAsset = design.globalBackgroundAsset;
    if (design.globalBackgroundColor) patch.globalBackgroundColor = design.globalBackgroundColor;
    if (design.globalOverlay !== undefined) patch.globalOverlay = design.globalOverlay;
    if (design.accentColor)        patch.accentColor = design.accentColor;
    if (design.globalMusicUrl)     patch.globalMusicUrl = design.globalMusicUrl;
    if (design.submitButtonColor)  patch.submitButtonColor = design.submitButtonColor;
    if (design.submitButtonTextColor) patch.submitButtonTextColor = design.submitButtonTextColor;
    if (design.submitButtonLabel)  patch.submitButtonLabel = design.submitButtonLabel;
    if (design.globalFontFamily)   patch.globalFontFamily = design.globalFontFamily;
    // Normalised because old designs may carry the retired "full".
    if (design.contentWidth)       patch.contentWidth = normalizeContentWidth(design.contentWidth);
    if (design.blockMarginX !== undefined) patch.blockMarginX = design.blockMarginX;
    if (design.blockMarginY !== undefined) patch.blockMarginY = design.blockMarginY;
    if (design.version !== undefined) patch.version = design.version;
    // The mapper resolves previewBackdropLabel (the only field the backend keeps)
    // back into image + color, so both arrive already populated here.
    if (design.previewBackdropColor) patch.previewBackdropColor = design.previewBackdropColor;
    // Always set: "None" and older designs without a backdrop load as "", or they
    // would pick up the new-design default here and save it back.
    patch.previewBackdropImage = design.previewBackdropImage && !isBlob(design.previewBackdropImage) ? design.previewBackdropImage : "";
    dispatch({ type: "LOAD_DESIGN", payload: reset ? { ...initialState, ...patch } : patch });

    // Keep the stored token as the BE sent it (it is saved back unchanged), but
    // the only guest link is the event's slug URL. The /rsvp/submit/:token URL is
    // never built: anonymous guests cannot use the share-token endpoints.
    if (design.shareToken) {
      setShareToken(design.shareToken);
    }

    // Restore cached images
    if (eventId) {
      getCachedImagesByEvent(eventId).then((cached) => {
        if (!cached.length) return;
        const cacheMap = new Map(cached.map((c) => [c.id, c]));
        // Fills only images that are still empty in the CURRENT blocks, so an edit
        // made while the cache was being read is never overwritten.
        dispatch({
          type: "UPDATE_BLOCKS",
          fn: (current) => current.map((b) => {
            const pSI = b.sectionImage && !b.sectionImage.src && cacheMap.has(b.sectionImage.id)
              ? { ...b.sectionImage, src: URL.createObjectURL(cacheMap.get(b.sectionImage.id)!.file) } : b.sectionImage;
            const pBg = b.background?.images.map((img) => !img.src && cacheMap.has(img.id) ? { ...img, src: URL.createObjectURL(cacheMap.get(img.id)!.file) } : img) ?? [];
            const pImg = b.type === "image" ? b.images.map((img) => !img.src && cacheMap.has(img.id) ? { ...img, src: URL.createObjectURL(cacheMap.get(img.id)!.file) } : img) : undefined;
            return { ...b, sectionImage: pSI, background: b.background ? { ...b.background, images: pBg } : b.background, ...(pImg ? { images: pImg } : {}) } as RsvpBlock;
          }),
        });
      }).catch(() => {});
    }
  }, [mergeUncoveredQuestions, eventId]);

  useEffect(() => {
    // Wait for the event and the questions too, not just the design. This effect
    // latches on isDesignLoaded, so whatever has not arrived by the first run is
    // lost for good -- and the seed below needs all three. Running early took the
    // do-nothing `else` branch (no event.title yet) and left the couple with the
    // stock "Welcome to our wedding" headline and none of their questions,
    // intermittently, depending on which response won the race.
    if (eventsLoading || isLoadingDesign || isLoadingQuestions || isDesignLoaded) return;
    // The question bank FAILED to load: it is not an empty one. Opening the canvas
    // now would let the host edit a default design that the late questions (or a
    // save) then overwrite. Retry re-runs this effect.
    if (questionsLoadFailed) return;
    // No question list yet (still fetching, or parked while offline): never
    // initialise from a missing bank.
    if (serverFormFieldsData === undefined) return;
    // A design that FAILED to load is not a missing design. Seeding here would
    // show the starter template, and the next Save would overwrite the real one.
    if (designLoadFailed) return;
    // Still undefined with no error means the query is not running (no event).
    if (savedDesign === undefined) return;
    // The version this editor is based on, for the conflict check at save time.
    // null = confirmed no design on the server (starter template).
    baseVersionRef.current = typeof savedDesign?.version === "number" ? savedDesign.version : null;
    if (savedDesign?.blocks?.length) {
      applyServerDesign(savedDesign);
    } else if (event?.title) {
      toast("No RSVP design found. Start building one below!", { icon: "ℹ️" });
      const parts: string[] = [];
      if (event.date) { try { parts.push(new Date(event.date).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })); } catch { parts.push(event.date); } }
      if (event.time) parts.push(event.time);
      if (event.location) parts.push(event.location);
      const subtitle = parts.length > 0 ? `Save the date: ${parts.join(" · ")}` : "Save the date and RSVP below";
      // The starter design is a static constant, so it used to open with the
      // built-in name/phone/pax fields and none of the couple's own questions --
      // even when they had written them before ever opening the designer.
      // Disabled 7 Aug 2026: no longer needs seeding into customQuestions,
      // since askedQuestions renders every active question live regardless.
      const seededQuestions = LEGACY_CUSTOM_QUESTIONS_ENABLED
        ? buildCustomQuestionEntries(availableQuestions)
        : undefined;
      dispatch({
        type: "SET_BLOCKS",
        payload: state.blocks.map((b) => {
          if (b.type === "headline") return { ...b, title: event.title, subtitle };
          if (seededQuestions && b.type === "guestDetails") return { ...b, customQuestions: seededQuestions };
          return b;
        }),
      });
      dispatch({ type: "LOAD_DESIGN", payload: { confirmedNoDesign: savedDesign === null } });
      // Nothing designed yet: start from the look. An existing draft opens on Blocks as before.
      if (savedDesign === null) setLeftTab("templates");
    } else {
      dispatch({ type: "LOAD_DESIGN", payload: { confirmedNoDesign: savedDesign === null } });
    }
  }, [eventsLoading, isLoadingDesign, isLoadingQuestions, questionsLoadFailed, serverFormFieldsData, designLoadFailed, applyServerDesign, buildCustomQuestionEntries, availableQuestions, savedDesign, isDesignLoaded, event?.title, event?.slug, eventId]);

  // ── Google Fonts ──────────────────────────────────────────────────────────
  useEffect(() => {
    const id = "rsvp-designer-google-fonts";
    if (document.getElementById(id)) return;
    const link = document.createElement("link");
    link.id = id; link.rel = "stylesheet";
    link.href = "https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;600&family=Cormorant+Garamond:wght@400;600&family=Lato:wght@400;700&family=Montserrat:wght@400;600&family=Dancing+Script:wght@400;700&family=Raleway:wght@400;600;700&display=swap";
    document.head.appendChild(link);
  }, []);

  // ── Keyboard shortcuts ────────────────────────────────────────────────────
  // Ctrl+S goes through a ref: the listener below is registered with a short
  // dependency list, so calling handleSave directly would run a stale copy
  // (old blocks, old load-failed flag).
  const handleSaveRef = useRef<() => Promise<number | null>>(async () => null);
  // The editor is usable only after its first initialisation: design, event and
  // question bank all read. Until then (or when one failed) nothing may be edited,
  // previewed or saved, because the canvas is only a placeholder.
  const editorReady = isDesignLoaded && !designLoadFailed && !questionsLoadFailed;
  // A modal is open (preview, share, conflict, leave / discard / switch dialogs):
  // the editor underneath must not hear its keys or take its clicks.
  const modalOpen = showPreview || showSharePanel || !!conflict || !!leaveAttempt || !!questionExit || suspended;
  const shortcutsOffRef = useRef(true);
  // Layout effect: off in the same commit that shows the modal, with no gap a key could slip through.
  useLayoutEffect(() => { shortcutsOffRef.current = modalOpen || !editorReady; });

  // Focus goes back to whatever opened the modal once the last one closes.
  const rememberFocus = () => {
    const el = document.activeElement;
    if (!focusReturnRef.current && el instanceof HTMLElement && el !== document.body) focusReturnRef.current = el;
  };
  const wasModalOpenRef = useRef(false);
  useEffect(() => {
    if (wasModalOpenRef.current && !modalOpen) {
      const el = focusReturnRef.current;
      focusReturnRef.current = null;
      window.setTimeout(() => { if (el?.isConnected && !(el as HTMLButtonElement).disabled) el.focus(); }, 0);
    }
    wasModalOpenRef.current = modalOpen;
  }, [modalOpen]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // A modal is open or the editor is not ready: the shortcuts stand down. The
      // browser's own "save page" is still swallowed for Ctrl+S.
      if (shortcutsOffRef.current) {
        if ((e.ctrlKey || e.metaKey) && e.key === "s") e.preventDefault();
        return;
      }
      // Ignore if user is typing in an input
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      // Keys pressed inside the Questions panel belong to it (Delete on a
      // focused button must never remove the selected design block).
      if ((e.target as HTMLElement)?.closest?.("[data-designer-questions]")) return;

      // Ctrl+Z = Undo, Ctrl+Y / Ctrl+Shift+Z = Redo
      if ((e.ctrlKey || e.metaKey) && e.key === "z" && !e.shiftKey) { e.preventDefault(); undo(); return; }
      if ((e.ctrlKey || e.metaKey) && (e.key === "y" || (e.key === "z" && e.shiftKey))) { e.preventDefault(); redo(); return; }

      // Ctrl+D = Duplicate selected block (blocked for the RSVP form / its
      // submit CTA -- see isFormPairBlock, same rule as the toolbar button)
      if ((e.ctrlKey || e.metaKey) && e.key === "d" && selectedId) {
        e.preventDefault();
        const idx = blocks.findIndex((b) => b.id === selectedId);
        if (idx === -1 || isFormPairBlock(blocks, idx)) return;
        pushSnapshot(); dispatch({ type: "DUPLICATE_BLOCK", payload: selectedId }); return;
      }

      // Delete / Backspace = Remove selected block
      if ((e.key === "Delete" || e.key === "Backspace") && selectedId) {
        e.preventDefault(); pushSnapshot(); dispatch({ type: "REMOVE_BLOCK", payload: selectedId }); return;
      }

      // Escape = drop the template being tried, else deselect
      if (e.key === "Escape" && trial) { setTrial(null); return; }
      if (e.key === "Escape") { dispatch({ type: "SELECT", payload: null }); return; }

      // Ctrl+S = Save
      if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); void handleSaveRef.current(); return; }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [selectedId, undo, redo, pushSnapshot, blocks, trial]);

  // Close share panel on outside click
  useEffect(() => {
    if (!showSharePanel) return;
    const close = () => setShowSharePanel(false);
    const timer = setTimeout(() => document.addEventListener("click", close), 0);
    return () => { clearTimeout(timer); document.removeEventListener("click", close); };
  }, [showSharePanel]);

  // Wherever the tool panel covers the canvas (phone sheet, floating panel), close
  // it and bring the block into view.
  const showOnCanvas = (blockId: string) => {
    if (!isNarrow && !isCompact) return;
    if (isNarrow) { setNarrowPanel(null); focusBack(); }
    else setLeftCollapsed(true);
    setPendingScroll(`[data-block-id="${blockId}"]`);
  };

  // ── Block operations (wrapped to push undo snapshots) ─────────────────────
  const addBlock = (type: RsvpBlock["type"]) => {
    pushSnapshot();
    const created = createDefaultBlock(type);
    dispatch({ type: "ADD_BLOCK", payload: created });
    setRightTab("block");
    showOnCanvas(created.id);
  };

  const addRsvpFormPreset = () => {
    pushSnapshot();
    // No customQuestions to seed here anymore -- every active question renders
    // automatically inside the first guestDetails block (see askedQuestions),
    // so this preset only needs to lay down the block itself.
    const g: RsvpBlock = {
      id: uid(),
      type: "guestDetails",
      title: "Guest Information",
      subtitle: "",
      showFields: { name: true, phone: true, pax: true, remarks: true },
      background: { images: [], overlay: 0.4 },
    };
    const c: RsvpBlock = { id: uid(), type: "cta", label: "Submit RSVP", href: "#", align: "center", background: { images: [], overlay: 0.4 } };
    dispatch({ type: "ADD_BLOCKS", payload: [g, c] });
    setRightTab("block");
    showOnCanvas(g.id);
  };

  // ── Questions tab / drawer ────────────────────────────────────────────────
  const focusGuestDetails = () => {
    if (!firstGuestDetailsBlockId) return;
    dispatch({ type: "SELECT", payload: firstGuestDetailsBlockId });
    setRightTab("block");
    setPendingScroll(`[data-block-id="${firstGuestDetailsBlockId}"]`);
  };

  const openQuestions = (trigger?: HTMLElement | null) => {
    setLeftCollapsed(false);
    if (isNarrow) {
      if (!drawerOpen && !narrowPanel) drawerTriggerRef.current = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
      setNarrowPanel(null);
      setDrawerOpen(true);
    } else {
      setDrawerOpen(false);
      setLeftTab("questions");
    }
    focusGuestDetails();
  };

  // ?tool=questions opens straight on the Questions tool, once the design is in.
  const toolOpened = useRef(false);
  useEffect(() => {
    if (toolOpened.current || !isDesignLoaded || new URLSearchParams(location.search).get("tool") !== "questions") return;
    toolOpened.current = true;
    openQuestions();
  });

  // Leaving the Questions tab / drawer with a half-typed question asks first.
  const guardQuestionExit = (run: () => void) => {
    if (questionDraftStore.get().saving) { warnQuestionSaving(); return; }
    if (questionDirty) setQuestionExit({ run });
    else run();
  };
  const requestLeftTab = (tab: StudioTool) => {
    if (tab === "questions") { openQuestions(); return; }
    if (isNarrow) { openNarrowPanel(tab); return; }
    const go = () => {
      setLeftCollapsed(false);
      setLeftTab(tab);
      // Styles shows the page settings on the left, so the right side goes back to the block.
      if (tab === "styles") setRightTab("block");
    };
    if (leftTab === "questions") guardQuestionExit(go);
    else go();
  };
  const focusBack = () => {
    const back = drawerTriggerRef.current;
    window.setTimeout(() => { if (back?.isConnected) back.focus(); }, 0);
  };
  const closeDrawerNow = () => {
    setDrawerOpen(false);
    focusBack();
  };
  const requestCloseDrawer = () => guardQuestionExit(closeDrawerNow);
  // Narrow: open one sheet (Blocks / Layers / Properties). Tapping the open one's
  // button closes it; opening another replaces it, so two sheets never stack.
  const openNarrowPanel = (panel: Exclude<StudioTool, "questions"> | "properties", trigger?: HTMLElement | null) => {
    if (narrowPanel === panel && !drawerOpen) { closeNarrowPanel(); return; }
    const go = () => {
      if (!drawerOpen && !narrowPanel) drawerTriggerRef.current = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
      setDrawerOpen(false);
      if (panel !== "properties") setLeftTab(panel);
      setNarrowPanel(panel);
    };
    if (drawerOpen) guardQuestionExit(go); else go();
  };
  const closeNarrowPanel = () => {
    setNarrowPanel(null);
    focusBack();
  };
  const closeActiveSheet = () => { if (drawerOpen) requestCloseDrawer(); else closeNarrowPanel(); };

  // Cover / Details / RSVP: moves around the canvas. Selecting and scrolling are not
  // design edits, so this never touches the draft or the undo history.
  const goToSection = (section: StudioSection) => {
    const id = sectionTarget(blocks, section);
    if (!id) {
      // Questions carries the "Add RSVP section" repair; the others start from Blocks.
      if (section === "rsvp") { openQuestions(); return; }
      requestLeftTab("blocks");
      toast(`There is no ${section} section yet. Add a block to start one.`, { id: "no-section" });
      return;
    }
    dispatch({ type: "SELECT", payload: id });
    setRightTab("block");
    if (isCompact && !isNarrow) setLeftCollapsed(true);
    const canvas = canvasRef.current;
    const el = canvas?.querySelector(`[data-block-id="${id}"]`);
    if (!canvas || !el) return;
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const top = section === "cover" && blocks[0]?.id === id ? 0
      : canvas.scrollTop + el.getBoundingClientRect().top - canvas.getBoundingClientRect().top - 40;
    canvas.scrollTo({ top, behavior: calm ? "auto" : "smooth" });
  };

  // ── Templates ─────────────────────────────────────────────────────────────
  // Trying one only changes what the canvas and the guest preview show. The design
  // changes in one undoable step when the host accepts it.
  const tryTemplate = (t: RsvpTemplate) => {
    setTrial(isTemplateActive(state, t) ? null : t);
    if (isNarrow) closeNarrowPanel();
    else if (isCompact) setLeftCollapsed(true);
    canvasRef.current?.scrollTo({ top: 0 });
  };
  const endTrial = () => {
    const id = trial?.id;
    setTrial(null);
    // The banner's buttons are about to go; hand the focus back to the picker.
    window.setTimeout(() => {
      const tile = leftPanelRef.current?.querySelector<HTMLElement>(`[data-template-id="${id}"]`);
      (tile?.offsetParent && !isNarrow ? tile : drawerTriggerRef.current)?.focus();
    }, 0);
  };
  const acceptTemplate = () => {
    if (!trial) return;
    pushSnapshot();
    dispatch({ type: "APPLY_TEMPLATE", template: trial });
    toast.success(`${trial.name} is on your draft. Undo brings the old look back.`);
    endTrial();
  };
  /** Saving sends the design, not the template being tried, so ask for a choice first. */
  const trialPending = (): boolean => {
    if (!trial) return false;
    toast(`You are still trying ${trial.name}. Use it or cancel it, then save.`, { id: "template-trial" });
    return true;
  };

  // The design has no blocks at all: put the starter blocks back, as a normal
  // undoable edit. Nothing is saved until the host saves.
  const restoreStarterBlocks = () => {
    if (stateRef.current.blocks.length > 0) return;
    pushSnapshot();
    const restored = initialState.blocks.map((b) =>
      ({ ...b, id: uid(), ...(b.type === "headline" && event?.title ? { title: event.title } : {}) }) as RsvpBlock);
    dispatch({ type: "SET_BLOCKS", payload: restored });
    dispatch({ type: "SELECT", payload: restored[0]?.id ?? null });
    setRightTab("block");
  };

  // The design has no RSVP section: add exactly one, as a normal undoable edit.
  // Nothing is saved until the host saves.
  const addRsvpSection = () => {
    if (blocks.some((b) => b.type === "guestDetails")) { focusGuestDetails(); return; }
    pushSnapshot();
    const g = createDefaultBlock("guestDetails");
    const at = blocks.findIndex((b) => b.type === "attendance");
    const next = blocks.slice();
    next.splice(at >= 0 ? at + 1 : next.length, 0, g);
    dispatch({ type: "SET_BLOCKS", payload: next });
    dispatch({ type: "SELECT", payload: g.id });
    setRightTab("block");
    setPendingScroll(`[data-block-id="${g.id}"]`);
  };

  // Scroll the canvas to something that may only appear after a refetch / render.
  useEffect(() => {
    if (!pendingScroll) return;
    let tries = 0;
    const timer = window.setInterval(() => {
      const el = canvasRef.current?.querySelector(pendingScroll);
      if (el) {
        const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        el.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" });
        window.clearInterval(timer);
        setPendingScroll(null);
      } else if (++tries > 20) {
        window.clearInterval(timer);
        setPendingScroll(null);
      }
    }, 120);
    return () => window.clearInterval(timer);
  }, [pendingScroll]);

  const onQuestionSaved = (questionId: string) => {
    setPendingScroll(`[data-canvas-question="${String(questionId).replace(/["\\]/g, "")}"]`);
  };

  // Keyboard-safe drawer: follow the visual viewport so the on-screen keyboard
  // never covers the inline form.
  useEffect(() => {
    if (!isNarrow || !(drawerOpen || narrowPanel) || !window.visualViewport) return;
    const vp = window.visualViewport;
    const update = () => setVv({ bottom: Math.max(0, window.innerHeight - vp.height - vp.offsetTop), height: vp.height });
    update();
    vp.addEventListener("resize", update);
    vp.addEventListener("scroll", update);
    return () => { vp.removeEventListener("resize", update); vp.removeEventListener("scroll", update); setVv(null); };
  }, [isNarrow, drawerOpen, narrowPanel]);
  useEffect(() => { if (drawerOpen) drawerRef.current?.focus(); }, [drawerOpen]);
  useEffect(() => {
    if (narrowPanel === "properties") rightPanelRef.current?.focus();
    else if (narrowPanel) leftPanelRef.current?.focus();
  }, [narrowPanel]);
  // Escape closes the open sheet. Not a focus trap: the bottom bar stays reachable.
  const sheetKeys = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.stopPropagation(); closeActiveSheet(); }
  };

  const updateBlock = (blockId: string, patch: Partial<RsvpBlock>) => {
    pushSnapshot();
    dispatch({ type: "UPDATE_BLOCK", payload: { id: blockId, patch } });
  };

  const removeBlock = (blockId: string) => {
    pushSnapshot();
    dispatch({ type: "REMOVE_BLOCK", payload: blockId });
  };

  const duplicateBlock = (blockId: string) => {
    pushSnapshot();
    dispatch({ type: "DUPLICATE_BLOCK", payload: blockId });
  };

  const moveBlock = (id: string, dir: "up" | "down") => {
    pushSnapshot();
    dispatch({ type: "MOVE_BLOCK", payload: { id, dir } });
  };

  const reorderBlocks = (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    pushSnapshot();
    dispatch({ type: "REORDER_BLOCKS", payload: { sourceId, targetId } });
  };

  const applyQuestionToBlock = (blockId: string, questionId: string | undefined) => {
    if (!questionId) return;
    const field = availableQuestions.find((f) => String(f.id ?? f.questionId) === String(questionId));
    if (!field) return;
    pushSnapshot();
    dispatch({
      type: "UPDATE_BLOCK",
      payload: {
        id: blockId,
        patch: {
          // Deliberately NOT copying label/isRequired onto the block. The question
          // owns its wording and its required-ness; the renderer falls back to the
          // live config (`block.label || cfg.label`). Snapshotting them here meant a
          // later rename or "Must answer" tick never reached the invite.
          //
          // `required` in particular must stay undefined rather than false: the
          // renderer reads `block.required ?? cfg.isRequired`, and `false` is not
          // nullish, so a copied `false` would permanently pin the field optional.
          //
          // "Label override" in BlockEditor still writes block.label: an override
          // the couple typed deliberately is kept and still wins.
          label: undefined,
          required: undefined,
          placeholder: Array.isArray(field.options) ? String(field.options[0] ?? "") : undefined,
          questionId,
        },
      },
    });
  };

  // Page-wide settings, undoable like any block edit. White text needs some
  // darkening behind it, so a picture never starts on a fully clear overlay.
  const changePage = (patch: Partial<DesignState>) => {
    setTrial(null);
    pushSnapshot(`page:${Object.keys(patch).join()}`);
    const now = stateRef.current;
    const toPicture = !!patch.globalBackgroundType && patch.globalBackgroundType !== "color" && now.globalBackgroundType === "color";
    dispatch({ type: "SET_GLOBAL", payload: { ...patch, ...(toPicture && now.globalOverlay === 0 ? { globalOverlay: 0.35 } : {}) } });
  };

  // ── Image operations ──────────────────────────────────────────────────────
  const toImageAsset = async (file: File) => {
    const id = uid();
    const prepared = await resizeImageToWebp(file);
    const blobUrl = await saveImageToCache(id, prepared, eventId ?? "");
    return { id, src: blobUrl, alt: file.name };
  };

  // Validates + caches a batch of picked images; toasts and skips any that aren't
  // supported (GIF / non-image / oversize) instead of failing the whole batch.
  const collectImageAssets = async (files: FileList) => {
    const valid: File[] = [];
    const rejected: string[] = [];
    for (const file of Array.from(files)) {
      const err = validateImageFile(file);
      if (err) rejected.push(`"${file.name}" ${err}`);
      else valid.push(file);
    }
    if (rejected.length === 1) toast.error(rejected[0]);
    else if (rejected.length > 1) toast.error(`${rejected.length} files skipped. Use JPG, PNG or WebP up to ${MAX_UPLOAD_MB}MB.`);
    return Promise.all(valid.map(toImageAsset));
  };

  const handleBackgroundUpload = async (file: File) => {
    const isVideo = file.type.startsWith("video/");
    if (!isVideo) {
      const err = validateImageFile(file);
      if (err) { toast.error(`"${file.name}" ${err}`); return; }
    }
    const id = uid();
    const prepared = isVideo ? file : await resizeImageToWebp(file);
    const blobUrl = await saveImageToCache(id, prepared, eventId ?? "");
    // The replaced remote file is never deleted: the published version may use it.
    bgCacheIdByUrlRef.current.set(blobUrl, id);
    changePage({ globalBackgroundAsset: blobUrl, globalBackgroundType: isVideo ? "video" : "image" });
  };


  const handleImageUploadBlock = async (files: FileList) => {
    const gallery = await collectImageAssets(files);
    if (!gallery.length) return;
    const block: RsvpBlock = { id: uid(), type: "image", images: gallery, activeImageId: gallery[0]?.id, caption: "Add a caption or blessing", height: "medium", background: { images: [], overlay: 0.4 } };
    pushSnapshot();
    dispatch({ type: "ADD_BLOCK", payload: block });
    setRightTab("block");
    showOnCanvas(block.id);
  };

  const addBackgroundImagesToBlock = async (blockId: string, files: FileList) => {
    const gallery = await collectImageAssets(files);
    if (!gallery.length) return;
    pushSnapshot();
    // Every image edit below works on the blocks as they are WHEN it applies, never
    // on a copy captured before the picker / resize / cache awaits.
    dispatch({
      type: "UPDATE_BLOCKS",
      fn: (cur) => cur.map((b) => {
        if (b.id !== blockId) return b;
        const existing = b.background?.images ?? [];
        const merged = [...existing, ...gallery];
        return { ...b, background: { images: merged, activeImageId: b.background?.activeImageId ?? merged[0]?.id, overlay: b.background?.overlay ?? 0.4 } } as RsvpBlock;
      }),
    });
  };

  const setActiveBackgroundForBlock = (blockId: string, imageId: string) => {
    pushSnapshot();
    dispatch({ type: "UPDATE_BLOCKS", fn: (cur) => cur.map((b) => b.id === blockId ? ({ ...b, background: { ...(b.background ?? { images: [] }), activeImageId: imageId } } as RsvpBlock) : b) });
  };

  const removeBackgroundImageFromBlock = (blockId: string, imageId: string) => {
    pushSnapshot();
    dispatch({
      type: "UPDATE_BLOCKS",
      fn: (cur) => cur.map((b) => {
        if (b.id !== blockId) return b;
        const remaining = (b.background?.images ?? []).filter((img) => img.id !== imageId);
        return { ...b, background: { images: remaining, activeImageId: b.background?.activeImageId === imageId ? remaining[0]?.id : b.background?.activeImageId, overlay: b.background?.overlay ?? 0.4 } } as RsvpBlock;
      }),
    });
  };

  const setOverlayForBlock = (blockId: string, overlay: number) => {
    pushSnapshot(`overlay:${blockId}`);
    dispatch({ type: "UPDATE_BLOCKS", fn: (cur) => cur.map((b) => b.id === blockId ? ({ ...b, background: { ...(b.background ?? { images: [] }), overlay } } as RsvpBlock) : b) });
  };

  const setSectionImageForBlock = async (blockId: string, file: File) => {
    const err = validateImageFile(file);
    if (err) { toast.error(`"${file.name}" ${err}`); return; }
    const asset = await toImageAsset(file);
    // The picture being replaced is read NOW (the host may have changed it while
    // the new one was processed). Its local copy is kept (Undo may bring the old
    // picture back); its remote file is never deleted (the published version may use it).
    const oldSI = stateRef.current.blocks.find((b) => b.id === blockId)?.sectionImage;
    if (oldSI) settledCacheIdsRef.current.add(oldSI.id);
    pushSnapshot();
    dispatch({ type: "UPDATE_BLOCKS", fn: (cur) => cur.map((b) => b.id === blockId ? { ...b, sectionImage: asset } : b) });
  };

  const clearSectionImage = (blockId: string) => {
    pushSnapshot();
    dispatch({ type: "UPDATE_BLOCKS", fn: (cur) => cur.map((b) => b.id === blockId ? { ...b, sectionImage: null } : b) });
  };

  const replaceImageForBlock = async (blockId: string, file: File) => {
    const err = validateImageFile(file);
    if (err) { toast.error(`"${file.name}" ${err}`); return; }
    const asset = await toImageAsset(file);
    pushSnapshot();
    dispatch({ type: "UPDATE_BLOCKS", fn: (cur) => cur.map((b) => b.id !== blockId || b.type !== "image" ? b : { ...b, images: [asset, ...b.images], activeImageId: asset.id }) });
  };

  const appendImagesToBlock = async (blockId: string, files: FileList) => {
    const newAssets = await collectImageAssets(files);
    if (!newAssets.length) return;
    pushSnapshot();
    dispatch({
      type: "UPDATE_BLOCKS",
      fn: (cur) => cur.map((b) => {
        if (b.id !== blockId || b.type !== "image") return b;
        const next = [...b.images, ...newAssets];
        return { ...b, images: next, activeImageId: b.activeImageId ?? next[0]?.id };
      }),
    });
  };

  // ── Save ──────────────────────────────────────────────────────────────────
  // Resolves to the version number the server assigned to this save, or null if
  // it failed. Callers must use the returned value rather than reading `version`
  // or `saveResponse`, since those are render-closure state and are still stale on the
  // line after `await handleSave()`.
  //
  // What is sent is ONE snapshot taken at the start (`snap`). Uploads finishing
  // later are merged into whatever the editor holds by then (APPLY_UPLOADS, by
  // resource id), and the "nothing unsaved" baseline is the signature of exactly
  // what was sent, so edits made meanwhile stay dirty and are never overwritten.
  const handleSave = async (
    opts: { intent?: "save" | "publish"; force?: boolean } = {}
  ): Promise<number | null> => {
    if (!eventId) return null;
    // Not initialised (design, event and questions not all read): the canvas is a
    // placeholder and must never be saved.
    if (!isDesignLoaded || questionsLoadFailed) return null;
    // A design that failed to load must never be replaced by the starter template.
    // (`conflict` is the dialog being open; "Save mine" re-enters with force
    // in the same tick that closes it, before this closure sees it cleared.)
    if (designLoadFailed || (conflict && !opts.force)) return null;
    // An empty design is never saved (or published): guests would get "not found".
    // Checked on the live state, before the lock and before any request.
    if (!designHasBlocks(stateRef.current.blocks)) {
      toast.error("Nothing was saved. The invitation has no blocks, so guests would see nothing. Add the RSVP form back first.");
      return null;
    }
    // One save at a time, decided synchronously.
    if (saveLockRef.current) return null;
    saveLockRef.current = true;
    // Where the host was when they asked to save: a conflict dialog returns focus there.
    const opener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    setIsUploadingForSave(true);
    setSavePhase("saving");
    try {
      const snap = stateRef.current;

      // 1. Every local image the design refers to must still be persistable. This
      //    is checked before anything is sent, so a missing local copy blocks the
      //    save (and the publish after it) instead of saving an empty address.
      const pending: { id: string; block: RsvpBlock | null; what: string; alt?: string }[] = [];
      for (const b of snap.blocks) {
        if (b.sectionImage && isBlob(b.sectionImage.src)) pending.push({ id: b.sectionImage.id, block: b, what: "section image", alt: b.sectionImage.alt });
        for (const img of b.background?.images ?? []) { if (isBlob(img.src)) pending.push({ id: img.id, block: b, what: "background image", alt: img.alt }); }
        if (b.type === "image") { for (const img of b.images) { if (isBlob(img.src)) pending.push({ id: img.id, block: b, what: "gallery image", alt: img.alt }); } }
      }
      const bgIsLocal = isBlob(snap.globalBackgroundAsset);
      const bgCacheId = bgIsLocal ? bgCacheIdByUrlRef.current.get(snap.globalBackgroundAsset) : undefined;
      const files = new Map<string, File>();
      const missing: { block: RsvpBlock | null; what: string; alt?: string }[] = [];
      for (const a of pending) {
        if (files.has(a.id)) continue;
        const cached = await getImageFromCache(a.id).catch(() => null);
        if (cached) files.set(a.id, cached.file); else missing.push(a);
      }
      if (bgIsLocal) {
        const cached = bgCacheId ? await getImageFromCache(bgCacheId).catch(() => null) : null;
        if (cached) files.set(bgCacheId!, cached.file); else missing.push({ block: null, what: "page background image" });
      }
      if (missing.length > 0) {
        const m = missing[0]!;
        const where = m.block ? `the ${BLOCK_LABEL[m.block.type] ?? m.block.type} block's ${m.what}` : `the ${m.what}`;
        const message = `Nothing was saved. ${where}${m.alt ? ` (${m.alt})` : ""} is no longer stored on this device${missing.length > 1 ? `, and ${missing.length - 1} more image${missing.length > 2 ? "s are" : " is"} missing too` : ""}. Choose the picture again, then save.`;
        setAssetProblem({ message, blockId: m.block?.id ?? null });
        toast.error("Nothing was saved. A picture needs to be chosen again.");
        return null;
      }
      setAssetProblem(null);

      // 2. Measure both sides: if the server's newest version is not the one this
      // editor started from, someone saved elsewhere (or a design appeared after
      // we seeded a starter). Saving now would bury their work as "just another
      // version" without them knowing, so stop and ask. "Save mine" re-enters
      // with force. If the check itself fails we cannot know, so we do not save.
      if (!opts.force) {
        let latest: LoadedRsvpDesign | null;
        try {
          latest = await fetchRsvpDesign(eventId);
        } catch {
          if (aliveRef.current) toast.error("Couldn’t check for newer versions, so nothing was saved. Please try again.");
          return null;
        }
        if (!aliveRef.current) return null;
        if (latest && typeof latest.version === "number" && latest.version !== baseVersionRef.current) {
          dispatch({ type: "SET_GLOBAL", payload: { confirmedNoDesign: false } });
          if (!focusReturnRef.current) focusReturnRef.current = opener;
          setConflict({ latest, intent: opts.intent ?? "save", base: baseVersionRef.current });
          return null;
        }
      }
      setPublishFailure(null);

      // 3. Upload what is local. Results are applied BY ID to the latest state.
      if (pending.length > 0 || bgIsLocal) setSavePhase("uploading");
      const urlSwaps: Record<string, string> = {};
      const uploadedCacheIds: string[] = [];
      await Promise.all(
        [...files.entries()].filter(([id]) => id !== bgCacheId).map(async ([id, file]) => {
          const result = await uploadMedia({ file, eventGuid: eventId });
          if (!isValidSrc(result?.url)) throw new Error("Image upload returned an invalid URL.");
          urlSwaps[id] = result.url;
          uploadedCacheIds.push(id);
        })
      );
      let resolvedBgAsset = snap.globalBackgroundAsset;
      if (bgIsLocal && bgCacheId) {
        const result = await uploadMedia({ file: files.get(bgCacheId)!, eventGuid: eventId });
        if (!isValidSrc(result?.url)) throw new Error("Background upload returned an invalid URL.");
        resolvedBgAsset = result.url;
        uploadedCacheIds.push(bgCacheId);
      }
      if (aliveRef.current && (Object.keys(urlSwaps).length > 0 || resolvedBgAsset !== snap.globalBackgroundAsset)) {
        dispatch({
          type: "APPLY_UPLOADS",
          swaps: urlSwaps,
          bg: resolvedBgAsset !== snap.globalBackgroundAsset ? { from: snap.globalBackgroundAsset, to: resolvedBgAsset } : null,
        });
      }

      // The exact snapshot being sent, uploads swapped in.
      const sentBlocks = swapUploadedImages(snap.blocks, urlSwaps);
      const sent = {
        blocks: sentBlocks, globalBackgroundType: snap.globalBackgroundType, globalBackgroundAsset: resolvedBgAsset,
        globalBackgroundColor: snap.globalBackgroundColor, globalOverlay: snap.globalOverlay, accentColor: snap.accentColor,
        globalMusicUrl: snap.globalMusicUrl, submitButtonColor: snap.submitButtonColor,
        submitButtonTextColor: snap.submitButtonTextColor, submitButtonLabel: snap.submitButtonLabel,
        globalFontFamily: snap.globalFontFamily, contentWidth: snap.contentWidth, blockMarginX: snap.blockMarginX,
        blockMarginY: snap.blockMarginY, previewBackdropColor: snap.previewBackdropColor,
        previewBackdropImage: snap.previewBackdropImage,
      };

      const currentDesign: RsvpDesign = {
        blocks: sanitizeBlocks(sentBlocks),
        globalBackgroundType: sent.globalBackgroundType, globalBackgroundAsset: isBlob(resolvedBgAsset) ? "" : resolvedBgAsset, globalBackgroundColor: sent.globalBackgroundColor,
        globalOverlay: sent.globalOverlay, accentColor: sent.accentColor,
        globalMusicUrl: sent.globalMusicUrl || undefined,
        submitButtonColor: sent.submitButtonColor || undefined,
        submitButtonTextColor: sent.submitButtonTextColor || undefined,
        submitButtonLabel: sent.submitButtonLabel || undefined,
        globalFontFamily: sent.globalFontFamily || undefined,
        layoutStyle: "flush" as const,
        // Was hardcoded to the retired "full", which silently discarded whatever
        // width the couple picked and persisted a value we no longer support.
        contentWidth: sent.contentWidth,
        blockMarginX: sent.blockMarginX,
        blockMarginY: sent.blockMarginY,
        formFieldConfigs: availableQuestions,
        shareToken,
        publicLink,
        previewBackdropColor: sent.previewBackdropColor || undefined,
        previewBackdropImage: isBlob(sent.previewBackdropImage) ? "" : (sent.previewBackdropImage || undefined),
        previewBackdropLabel: BACKDROP_OPTIONS.find((o) => o.value === sent.previewBackdropImage)?.label,
        flowPreset: "serene",
      };
      setSavePhase("saving");
      const response = await saveDesignAsync({ design: currentDesign, isPublished: false, isDraft: true, shareToken, publicLink, designerVersion: 4 });

      // The API can answer 200 with an unsuccessful envelope, so only a success
      // answer that carries a real version counts as saved.
      const refusal = envelopeError(response);
      const savedVersion = response?.data?.version;
      if (refusal || !isPositiveInt(savedVersion)) {
        toast.error(refusal || "Design saved but the server returned no valid version. Please try again.");
        return null;
      }
      // Confirmed. The local copies of what was just uploaded are kept until the
      // editor closes (Undo may bring a local address back). Remote files are never
      // deleted from here.
      uploadedCacheIds.forEach((id) => settledCacheIdsRef.current.add(id));
      baseVersionRef.current = savedVersion;
      dispatch({ type: "SET_VERSION", payload: savedVersion });
      // The server confirmed exactly what was sent (uploads swapped in), so that
      // is the new "nothing unsaved" baseline. Edits made while saving stay dirty.
      setSavedSig(designSignature(sent));
      return savedVersion;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save design. Please try again.");
      return null;
    } finally {
      saveLockRef.current = false;
      if (aliveRef.current) {
        setIsUploadingForSave(false);
        setSavePhase("idle");
      }
    }
  };

  // What the Save and Publish controls call. (Save-then-leave and save-then-switch use
  // handleSave directly: there the host has already chosen what happens.)
  const requestSave = async (): Promise<number | null> => (trialPending() ? null : handleSave());
  const requestPublish = () => { if (!trialPending()) void handleSaveAndPublish(); };
  useEffect(() => { handleSaveRef.current = requestSave; });

  // Let the page wrapper ask this editor about unsaved edits and to save them
  // before an event switch.
  useEffect(() => {
    onBridge({ dirty: isDirty, questionDirty, questionSaving, save: () => handleSave({ intent: "save" }) });
  });

  // ── Guest link ──────────────────────────────────────────────────────────────
  // The only link offered to hosts is the event's slug URL (/rsvp/:slug): public,
  // stable across publishes, and it serves the latest PUBLISHED design. The
  // /rsvp/submit/:token and share-token routes cannot be used by anonymous
  // guests, so they are never built or shown. No slug means no link.

  const openSharePanel = () => { rememberFocus(); setJustPublished(false); setShowSharePanel(true); };
  const openPreview = () => { rememberFocus(); setShowPreview(true); };

  // Retry for the LINK only: re-read the event (a slug may have been added in
  // settings). Never publishes or saves.
  const retryGuestLink = async () => {
    setIsRetryingLink(true);
    try { await qc.invalidateQueries({ queryKey: ["events"] }); }
    finally { if (aliveRef.current) setIsRetryingLink(false); }
  };

  // ── Save & Publish (one action: save, then publish that exact version) ─────
  // Publish only. usePublishRsvpDesign throws when the server answers 200 with
  // isSuccess:false, so a resolved call really is a published version.
  const publishVersion = async (ver: number): Promise<boolean> => {
    setPublishingVersion(ver);
    try {
      const res = await publishDesignAsync({ version: ver, designerVersion: 4 });
      // A resolved request is not a published design: the answer has to say so.
      if (!isConfirmedPublish(res)) throw new Error(envelopeError(res) || "The server did not confirm the publish.");
      if (!aliveRef.current) return true;
      setLiveVersion(ver);
      setPublishFailure(null);
      toast.success("Design published! Guests can now see your RSVP page.");
      // Confirmed publish: show where it lives. If the link cannot be built the
      // panel says so and offers a link-only retry; the publish is never repeated.
      setJustPublished(true);
      setShowSharePanel(true);
      return true;
    } catch (err) {
      if (!aliveRef.current) return false;
      // An explicit refusal means nothing was published. Anything else (network
      // error, timeout, 5xx, a reply we cannot read) is an unknown outcome: the
      // publish may have landed, so Retry re-reads the server first.
      const refused = err instanceof RsvpDesignWriteError && err.kind === "refused";
      setPublishFailure({
        version: ver,
        outcome: refused ? "refused" : "unknown",
        message: refused && err instanceof Error && err.message ? err.message : "",
      });
      toast.error(refused ? "Draft saved. Publish failed." : "Draft saved. Publish not confirmed.");
      return false;
    } finally {
      if (aliveRef.current) setPublishingVersion(null);
    }
  };

  const handleSaveAndPublish = async (force = false) => {
    // One publish flow at a time, decided synchronously (a second tap, Enter or
    // Share panel button while this one runs must not publish twice).
    if (publishLockRef.current) return;
    publishLockRef.current = true;
    try {
      // Publish the version this save just produced. Reading `version` state here
      // instead would be stale on a first-ever save and wrongly report "save first".
      const ver = await handleSave({ intent: "publish", force });
      if (ver === null) return; // handleSave already surfaced the reason
      await publishVersion(ver);
    } finally {
      publishLockRef.current = false;
    }
  };

  // Retry re-publishes the draft that was already saved. It never saves again,
  // but it first re-reads the server: while the publish was failing, another tab
  // may have published the same version (nothing to do) or a NEWER one (publishing
  // this old one would silently roll that back).
  const retryPublish = async () => {
    if (!publishFailure || !eventId || publishLockRef.current) return;
    publishLockRef.current = true;
    setIsRetryingPublish(true);
    try {
      const ver = publishFailure.version;
      let latest: LoadedRsvpDesign | null;
      try {
        latest = await fetchRsvpDesign(eventId);
      } catch {
        if (aliveRef.current) toast.error("Couldn’t check the latest version, so nothing was published. Please try again.");
        return;
      }
      if (!aliveRef.current) return;
      if (!latest) {
        toast.error("Couldn’t find the saved design, so nothing was published. Please try again.");
        return;
      }
      const liveNow =
        typeof latest.publishedVersion === "number" ? latest.publishedVersion
        : latest.isPublished === true && typeof latest.version === "number" ? latest.version
        : null;
      if (liveNow === ver) {
        // Already live: the earlier attempt did land. Confirm, publish nothing.
        setLiveVersion(ver);
        setPublishFailure(null);
        setJustPublished(true);
        setShowSharePanel(true);
        toast.success(`Version ${ver} is already published.`);
        return;
      }
      const newerDraft = typeof latest.version === "number" && latest.version > ver;
      const newerLive = liveNow !== null && liveNow > ver;
      if (newerDraft || newerLive) {
        rememberFocus();
        setConflict({ latest, intent: "publish", base: baseVersionRef.current, retryOf: ver });
        return;
      }
      await publishVersion(ver);
    } finally {
      publishLockRef.current = false;
      if (aliveRef.current) setIsRetryingPublish(false);
    }
  };

  // ── Conflict choices ────────────────────────────────────────────────────────
  const reloadServerVersion = () => {
    if (!conflict) return;
    const latest = conflict.latest;
    applyServerDesign(latest, true);
    baseVersionRef.current = typeof latest.version === "number" ? latest.version : null;
    if (latest.isPublished === true && typeof latest.version === "number") setLiveVersion(latest.version);
    else if (typeof latest.publishedVersion === "number") setLiveVersion(latest.publishedVersion);
    setSavedSig(null);
    setPublishFailure(null);
    qc.setQueryData(["rsvpDesign", eventId], latest);
    setConflict(null);
    toast.success(`Loaded the latest saved version${typeof latest.version === "number" ? ` (v${latest.version})` : ""}.`);
  };
  const saveMineAsNewVersion = () => {
    if (!conflict) return;
    const intent = conflict.intent;
    setConflict(null);
    // force: skip the check we just answered. Older versions stay in history.
    if (intent === "publish") void handleSaveAndPublish(true);
    else void handleSave({ intent: "save", force: true });
  };

  // ── Leaving with unsaved edits ──────────────────────────────────────────────
  const bypassUnloadRef = useRef(false);
  const leaveGuard = useUnsavedGuard(isDirty || questionHeld, (choices) => { rememberFocus(); setLeaveAttempt(choices); }, bypassUnloadRef);
  const closeDesigner = () => {
    const closeTab = () => { bypassUnloadRef.current = true; window.close(); };
    if (isDirty || questionHeld) { rememberFocus(); setLeaveAttempt({ stay: () => {}, leave: closeTab }); }
    else window.close();
  };
  // In-app navigation (the Share panel's "Go to replies"). It would otherwise
  // swap the page without a beforeunload or popstate, dropping unsaved work.
  const navigateTo = useNavigate();
  const requestLeaveTo = (to: string) => {
    const go = () => { const hadSentinel = leaveGuard.beginLeave(); navigateTo(to, { replace: hadSentinel }); };
    if (isDirty || questionHeld) {
      setShowSharePanel(false);
      setLeaveAttempt({ stay: () => {}, leave: go, inApp: true });
    } else go();
  };
  const saveThenLeave = async () => {
    if (!leaveAttempt) return;
    if (questionDraftStore.get().saving) { warnQuestionSaving(); return; }
    setIsSavingForLeave(true);
    // An in-app leave must not race the guard's own history clean-up after the save.
    if (leaveAttempt.inApp) leaveGuard.beginLeave();
    try {
      const v = await handleSave({ intent: "save" });
      if (v !== null) { const go = leaveAttempt.leave; setLeaveAttempt(null); go(); }
      else if (leaveAttempt.inApp) leaveGuard.abortLeave();
    } finally { if (aliveRef.current) setIsSavingForLeave(false); }
  };
  const stayHere = () => { leaveAttempt?.stay(); setLeaveAttempt(null); };
  // Throw away the unfinished question on purpose (Discard buttons only).
  // Refused while that question is still being written: the host must wait, and
  // the panel stays open with its input, dirty flag and all.
  const discardQuestionDraft = () => {
    if (!questionDraftStore.clear()) { warnQuestionSaving(); return false; }
    setQuestionDirty(false);
    return true;
  };
  // Every "Discard and leave": only once no question write is in flight.
  const discardAndLeave = () => {
    if (!leaveAttempt) return;
    if (questionDraftStore.get().saving) { warnQuestionSaving(); return; }
    const go = leaveAttempt.leave; setLeaveAttempt(null); go();
  };

  // ── Early returns ─────────────────────────────────────────────────────────
  if (eventsLoading) return <PageLoader message="Loading..." />;
  if (!eventId) return <NoEventsState title="No Event for RSVP Design" message="Create your first event to start customising your RSVP page." />;

  // What the canvas shows: the design, or the design in the template being tried.
  const view: DesignState = trial ? { ...state, ...applyTemplateLook(state, trial) } : state;
  // The CURRENT editor state, exactly as the guest form would receive it.
  const previewDesign: RsvpDesign = {
    // Local (blob) pictures stay: the preview shows what the host sees. Only the
    // save strips them, and it refuses to save one it cannot upload.
    blocks: view.blocks,
    globalBackgroundType: view.globalBackgroundType, globalBackgroundAsset: view.globalBackgroundAsset,
    globalBackgroundColor: view.globalBackgroundColor, globalOverlay: view.globalOverlay, accentColor: view.accentColor,
    globalMusicUrl: globalMusicUrl || undefined,
    submitButtonColor: view.submitButtonColor || undefined,
    submitButtonTextColor: view.submitButtonTextColor || undefined,
    submitButtonLabel: submitButtonLabel || undefined,
    globalFontFamily: view.globalFontFamily || undefined,
    layoutStyle: "flush",
    contentWidth, blockMarginX, blockMarginY,
    previewBackdropColor: view.previewBackdropColor || undefined,
    previewBackdropImage: view.previewBackdropImage || undefined,
    flowPreset: "serene",
  };
  const closePreview = () => {
    setShowPreview(false);
    // Back to the same place: the editor stayed mounted, so selection and scroll
    // are untouched; only focus needs to return to the button that opened this.
    window.setTimeout(() => (isNarrow ? previewButtonNarrowRef : previewButtonRef).current?.focus(), 0);
  };

  const status = describeDesignStatus({
    phase: savePhase !== "idle" || isSaving
      ? (savePhase === "uploading" ? "uploading" : "saving")
      : (publishingVersion !== null || isPublishing || isRetryingPublish) ? "publishing" : "idle",
    publishingVersion,
    dirty: isDirty,
    savedVersion: version,
    liveVersion,
  });
  const statusTitle =
    status.tone === "dirty" ? "You have edits that are not saved yet."
    : status.tone === "draft" ? "The draft is saved. Guests see the published version, which updates when you Publish & Share."
    : status.tone === "live" ? "Published. This is the version your guests see at the RSVP link."
    : undefined;
  const statusBusy = status.tone === "busy";
  const actionsDisabled = isSaving || isUploadingForSave || isLoadingDesign || designLoadFailed || !editorReady;
  const statusClass =
    status.tone === "live" ? "bg-emerald-50 text-emerald-600 border-emerald-200"
    : status.tone === "draft" ? "bg-sky-50 text-sky-700 border-sky-200"
    : status.tone === "dirty" ? "bg-amber-50 text-amber-700 border-amber-200"
    : "bg-gray-100 text-gray-500 border-gray-200";

  const frameBg: React.CSSProperties = view.globalBackgroundType === "color" ? { background: view.globalBackgroundColor } : { background: "linear-gradient(to bottom, #0f172a, #020617)" };
  const globalIsLight = view.globalBackgroundType === "color" && isLightColor(view.globalBackgroundColor);
  const currentSection = sectionOf(blocks, selectedId);
  const stylesOpen = leftTab === "styles" && !leftCollapsed;
  // The Cover inspector is for the headline that opens the invitation, nothing else.
  const isCoverSelected = selectedBlock?.type === "headline" && blocks[0]?.id === selectedBlock.id;
  const photos: PhotoInDesign[] = blocks.flatMap((b) => {
    const where = BLOCK_LABEL[b.type] ?? b.type;
    const imgs = [...(b.type === "image" ? b.images : []), ...(b.background?.images ?? []), ...(b.sectionImage ? [b.sectionImage] : [])];
    return imgs.filter((i) => isValidSrc(i.src)).map((i) => ({ id: i.id, src: i.src, alt: i.alt ?? "", blockId: b.id, where }));
  });

  // The canvas IS the device: its width is the selected phone viewport, so the
  // couple composes against exactly what a guest will hold. No inner cap: the
  // card edge is the viewport edge, mirroring preview/public.
  const widthOption = contentWidthOption(contentWidth);
  // No grey bezel ring here either; rounded corners only. See rsvpContentWidths.
  const canvasClass = "rounded-[2.5rem] shadow-[0_22px_64px_-14px_rgba(15,23,42,0.45)]";

  // On a narrow screen Questions lives in the bottom drawer, never in the aside.
  const shownLeftTab: StudioTool = !isNarrow ? leftTab : narrowPanel && narrowPanel !== "properties" ? narrowPanel : "blocks";
  const leftSheetOpen = narrowPanel !== null && narrowPanel !== "properties";
  // Narrow layout: one bottom stack (actions + panel tabs). Sheets sit right above it.
  const STACK_H = "calc(105px + env(safe-area-inset-bottom))";
  const kbOpen = (vv?.bottom ?? 0) > 40;
  const sheetBottom = kbOpen ? vv!.bottom : STACK_H;
  const sheetMaxH = kbOpen ? Math.floor(vv!.height * 0.9) : "calc(85vh - 105px)";
  const activeSheet = !isNarrow ? null : drawerOpen ? "questions" : narrowPanel;
  const sheetBox = (open: boolean): { className: string; style: React.CSSProperties } | null =>
    isNarrow
      ? open
        ? { className: "absolute inset-x-0 z-[55] flex flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl outline-none", style: { bottom: sheetBottom, maxHeight: sheetMaxH, width: "100%" } }
        : { className: "hidden", style: {} }
      : null;
  const sheetHeader = (title: string) => !isNarrow ? null : (
    <div className="flex shrink-0 items-center justify-between border-b border-gray-100 px-4 py-2.5">
      <h2 className="text-sm font-semibold text-gray-900">{title}</h2>
      <button type="button" onClick={closeActiveSheet} aria-label={`Close ${title.toLowerCase()}`}
        className="min-h-[36px] rounded-md border border-gray-200 px-3 py-1 text-xs font-semibold text-gray-600 hover:bg-gray-50">Close</button>
    </div>
  );

  // One body, hosted by the aside (desktop) or the drawer (narrow).
  const questionsBody = (
    <div data-designer-questions className="space-y-3">
      {isDesignLoaded && !firstGuestDetailsBlockId && (
        <div role="alert" data-testid="no-rsvp-section" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
          <p className="font-semibold">This invitation has no RSVP section.</p>
          <p className="mt-1">Without one, guests get an automatic form (name, phone, number of guests, remarks and all your active questions) that you did not place. Add the section to control it, and to publish. Adding it is a normal edit: you can undo it, and nothing is saved until you save.</p>
          <button type="button" onClick={addRsvpSection} data-testid="add-rsvp-section"
            className="mt-2 rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary/90">
            Add RSVP section
          </button>
        </div>
      )}
      {eventId && <QuestionsTab eventGuid={eventId} onSaved={onQuestionSaved} onDirtyChange={setQuestionDirty} draftStore={questionDraftStore} />}
    </div>
  );

  // Page-wide settings: one panel, shown by the Styles tool and by the inspector's Page tab.
  const pageSettings = (
              <GlobalSettingsPanel
                globalBackgroundType={globalBackgroundType} globalBackgroundColor={globalBackgroundColor}
                globalOverlay={globalOverlay} accentColor={accentColor}
                globalMusicUrl={globalMusicUrl} submitButtonColor={submitButtonColor}
                submitButtonTextColor={submitButtonTextColor} submitButtonLabel={submitButtonLabel}
                globalFontFamily={globalFontFamily} contentWidth={contentWidth}
                blockMarginX={blockMarginX} blockMarginY={blockMarginY}
                hasBackgroundAsset={!!globalBackgroundAsset}
                previewBackdropColor={previewBackdropColor}
                previewBackdropImage={previewBackdropImage}
                onChange={(patch) => changePage(patch as Partial<DesignState>)}
                onUploadBackground={handleBackgroundUpload}
              />
  );

  // Status: each part is driven by its own real signal (designer/designStatus).
  const statusEl = isLoadingDesign ? (
    <span className="flex items-center gap-1.5 text-xs text-gray-400"><Spinner /> Loading...</span>
  ) : (
    <span data-testid="save-status" role="status" title={statusTitle}
      className="flex shrink-0 items-center gap-1.5 text-[11px] font-semibold">
      <span className={`flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border ${statusClass}`}>
        {statusBusy && <Spinner />}<span>{status.primary}</span>
      </span>
      {status.secondary && <span className="text-gray-500"><span aria-hidden>· </span>{status.secondary}</span>}
    </span>
  );

  const chevronSvg = (open: boolean) => (
    <svg aria-hidden width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      className={`shrink-0 motion-safe:transition-transform duration-200 ${open ? "rotate-0" : "-rotate-90"}`}>
      <polyline points="2 5 7 10 12 5" />
    </svg>
  );

  // ═════════════════════════════════════════════════════════════════════════
  return (
    <div className="fixed inset-0 z-50 flex flex-col overflow-hidden" style={{ fontFamily: "'Segoe UI', system-ui, sans-serif", background: "#f0f2f5" }}>

      {/* ═══ TOP TOOLBAR ═══ */}
      <header data-tour="designer-toolbar" inert={modalOpen} className="flex items-center gap-2 px-2 md:px-4 shrink-0 bg-white border-b border-gray-200 md:overflow-x-auto" style={{ height: 52, boxShadow: "0 2px 8px rgba(0,0,0,0.07)", zIndex: 10 }}>
        <button
          onClick={closeDesigner}
          className="flex items-center justify-center w-9 h-9 md:w-7 md:h-7 rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-800 transition shrink-0 md:mr-1"
          title="Close"
        >
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="1" y1="1" x2="13" y2="13" /><line x1="13" y1="1" x2="1" y2="13" />
          </svg>
        </button>
        <div className="w-px h-6 bg-gray-200 shrink-0 hidden md:block" />

        <div className="hidden lg:flex shrink-0 items-center gap-2">
          <BrandWordmark size="1.2rem" />
          <span className="text-xs font-medium text-gray-500">Studio</span>
          <span aria-hidden className="ml-1 h-6 w-px bg-gray-200" />
        </div>

        {/* Title and status share a line once there is room, and stack until then. */}
        <div className="flex min-w-0 flex-1 flex-col items-start gap-0.5 lg:flex-row lg:items-center lg:gap-2.5">
          <p title={event?.title} className="max-w-full min-w-0 text-sm font-semibold text-gray-800 truncate leading-tight">{event?.title ?? "Untitled event"}</p>
          <div className="flex min-w-0 max-w-full overflow-hidden lg:shrink-0">{statusEl}</div>
        </div>

        {/* Undo / Redo */}
        <div className="flex items-center gap-0.5">
          <button onClick={undo} disabled={!canUndo || !editorReady} title="Undo (Ctrl+Z)"
            className="px-2 py-1.5 max-md:min-h-[40px] max-md:min-w-[40px] flex items-center justify-center text-xs rounded-md text-gray-500 hover:bg-gray-100 disabled:opacity-30 disabled:cursor-not-allowed transition">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="1 4 1 10 7 10" /><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" /></svg>
          </button>
          <button onClick={redo} disabled={!canRedo || !editorReady} title="Redo (Ctrl+Y)"
            className="px-2 py-1.5 max-md:min-h-[40px] max-md:min-w-[40px] flex items-center justify-center text-xs rounded-md text-gray-500 hover:bg-gray-100 disabled:opacity-30 disabled:cursor-not-allowed transition">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="23 4 23 10 17 10" /><path d="M20.49 15a9 9 0 1 1-2.13-9.36L23 10" /></svg>
          </button>
        </div>

        {/* Same panel as the rail's Styles tool; phones reach it from the bottom bar. */}
        {!isNarrow && (
          <>
            <div className="w-px h-6 bg-gray-200 shrink-0" />
            <button type="button" data-testid="toolbar-styles" onClick={() => requestLeftTab("styles")} disabled={!editorReady}
              aria-pressed={stylesOpen} aria-label="Open Styles" title="Open Styles"
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md transition disabled:opacity-30 disabled:cursor-not-allowed ${stylesOpen ? "bg-primary/10 text-primary" : "text-gray-500 hover:bg-gray-100 hover:text-gray-800"}`}>
              <Palette size={18} weight={stylesOpen ? "fill" : "regular"} aria-hidden />
            </button>
          </>
        )}

        {/* Secondary actions: inline on wide screens, in a menu on narrow ones. */}
        <button data-tour="designer-save" onClick={() => void requestSave()} disabled={actionsDisabled}
          className="hidden md:flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold border border-primary text-primary rounded-md hover:bg-primary/5 disabled:opacity-50 transition bg-white shrink-0">
          {isSaving || isUploadingForSave ? <><Spinner />&nbsp;Saving...</> : <><FloppyDisk size={15} aria-hidden className="hidden lg:block" />Save draft</>}
        </button>

        <button ref={previewButtonRef} onClick={openPreview} disabled={!editorReady}
          className="hidden md:flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-gray-200 rounded-md text-gray-600 hover:border-primary hover:text-primary transition bg-white shrink-0">
          <svg className="hidden lg:block" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>
          Preview
        </button>

        <button onClick={openSharePanel}
          className="hidden md:flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-gray-200 rounded-md text-gray-600 hover:border-emerald-400 hover:text-emerald-600 transition bg-white shrink-0">
          <svg className="hidden lg:block" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></svg>
          {liveVersion != null ? "View live" : "Share"}
        </button>

        <div className="relative md:hidden shrink-0">
          <button type="button" data-testid="more-trigger" onClick={() => setMoreOpen((o) => !o)} aria-haspopup="menu" aria-expanded={moreOpen}
            className="px-3 py-1.5 max-md:min-h-[40px] text-xs font-semibold border border-gray-200 rounded-md text-gray-700 bg-white">
            More
          </button>
          {moreOpen && (
            <div role="menu" className="absolute right-0 top-full mt-1 w-44 rounded-lg border border-gray-200 bg-white py-1 shadow-xl z-50">
              <button role="menuitem" className="block w-full px-4 py-3 text-left text-xs hover:bg-gray-50"
                onClick={() => { setMoreOpen(false); openPreview(); }} disabled={!editorReady}>Preview</button>
              <button role="menuitem" data-testid="more-questions" className="block w-full px-4 py-3 text-left text-xs hover:bg-gray-50"
                onClick={() => { setMoreOpen(false); openQuestions(document.querySelector<HTMLElement>("[data-testid=more-trigger]")); }}>Questions</button>
              <button role="menuitem" className="block w-full px-4 py-3 text-left text-xs hover:bg-gray-50 disabled:opacity-50" disabled={actionsDisabled}
                onClick={() => { setMoreOpen(false); void requestSave(); }}>Save draft</button>
              <button role="menuitem" className="block w-full px-4 py-3 text-left text-xs hover:bg-gray-50"
                onClick={() => { setMoreOpen(false); openSharePanel(); }}>{liveVersion != null ? "View live" : "Share"}</button>
            </div>
          )}
        </div>

        {/* Main action: save the draft, publish exactly that version, then show the link. */}
        <button onClick={requestPublish} disabled={actionsDisabled || isPublishing || isRetryingPublish}
          className="hidden md:flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-primary text-white rounded-md hover:bg-primary/90 disabled:opacity-50 transition shadow-sm shrink-0">
          {isPublishing || isRetryingPublish ? <><Spinner />&nbsp;Publishing...</> : <><ArrowSquareOut size={15} aria-hidden className="hidden lg:block" />Publish &amp; Share</>}
        </button>
      </header>

      {/* Publish failed AFTER the draft saved: say both, and retry only the publish. */}
      {publishFailure && (
        <div role="alert" data-testid="publish-failed" inert={modalOpen} className="relative z-[57] flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-xs bg-red-50 border-b border-red-200 text-red-700 shrink-0">
          <span className="font-semibold">Draft v{publishFailure.version} saved. {publishFailure.outcome === "refused" ? "Publish failed." : "Publish not confirmed."}</span>
          <span data-testid="publish-failed-detail" className="min-w-0 flex-1 basis-40 md:truncate">
            {publishFailure.outcome === "refused"
              ? `${publishFailure.message} Your guest page was not updated by this publish.`
              : "We couldn’t confirm the publish. Your guest page may or may not have updated. Check again."}
          </span>
          <button onClick={() => void retryPublish()} disabled={isRetryingPublish || isPublishing}
            className="px-3 py-1 font-semibold rounded-md border border-red-300 bg-white hover:bg-red-100 disabled:opacity-50">
            {isRetryingPublish ? "Publishing..." : "Retry publish"}
          </button>
          <button onClick={() => setPublishFailure(null)} className="px-2 py-1 rounded-md hover:bg-red-100" aria-label="Dismiss">Dismiss</button>
        </div>
      )}

      {/* A local picture that can no longer be saved: nothing was sent, and here is which one. */}
      {assetProblem && (
        <div role="alert" data-testid="asset-problem" inert={modalOpen} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-xs bg-red-50 border-b border-red-200 text-red-700 shrink-0">
          <span className="min-w-0 flex-1 basis-40">{assetProblem.message}</span>
          {assetProblem.blockId && (
            <button type="button" onClick={() => {
              dispatch({ type: "SELECT", payload: assetProblem.blockId });
              setRightTab("block");
              setPendingScroll(`[data-block-id="${assetProblem.blockId}"]`);
              if (isNarrow) openNarrowPanel("properties");
            }} className="px-3 py-1 font-semibold rounded-md border border-red-300 bg-white hover:bg-red-100">Show me</button>
          )}
          <button type="button" onClick={() => setAssetProblem(null)} className="px-2 py-1 rounded-md hover:bg-red-100" aria-label="Dismiss">Dismiss</button>
        </div>
      )}

      {/* No blocks at all: guests get "Invitation not found", so this can be neither saved nor published. */}
      {isDesignLoaded && !designHasBlocks(blocks) && (
        <div role="alert" data-testid="empty-design" inert={modalOpen} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-xs bg-red-50 border-b border-red-200 text-red-700 shrink-0">
          <span className="min-w-0 flex-1 basis-40">
            <span className="font-semibold">This invitation is empty.</span> Guests would see “Invitation not found”, so it can’t be saved or published until it has at least one block.
          </span>
          <button type="button" onClick={restoreStarterBlocks} data-testid="restore-starter-blocks"
            className="px-3 py-1 font-semibold rounded-md border border-red-300 bg-white hover:bg-red-100">Add the RSVP form back</button>
        </div>
      )}

      {/* No RSVP section: the guest page would invent one (legacy designs depend on that, so publishing is allowed). Say so, here and in Preview. */}
      {isDesignLoaded && designHasBlocks(blocks) && !firstGuestDetailsBlockId && (
        <div role="alert" data-testid="no-rsvp-publish-block" inert={modalOpen} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-xs bg-amber-50 border-b border-amber-200 text-amber-900 shrink-0">
          <span className="min-w-0 flex-1 basis-40">
            <span className="font-semibold">No RSVP section.</span> Guests will still see an automatic form (name, phone, number of guests, remarks and all your active questions), placed for them below the headline. Preview shows exactly that. Add the section to choose where it goes.
          </span>
          <button type="button" onClick={addRsvpSection} data-testid="restore-rsvp-section"
            className="px-3 py-1 font-semibold rounded-md border border-amber-300 bg-white hover:bg-amber-100">Restore RSVP section</button>
        </div>
      )}

      {/* Questions refresh failed in the background: the list on screen is the last one that loaded. */}
      {questionsRefreshFailed && isDesignLoaded && (
        <div role="status" data-testid="questions-stale" inert={modalOpen} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-xs bg-amber-50 border-b border-amber-200 text-amber-900 shrink-0">
          <span className="min-w-0 flex-1 basis-40">Couldn’t refresh your questions. Showing the last list that loaded. Your edits are untouched.</span>
          <button type="button" onClick={() => void refetchQuestions()} disabled={isFetchingQuestions}
            className="px-3 py-1 font-semibold rounded-md border border-amber-300 bg-white hover:bg-amber-100 disabled:opacity-50">{isFetchingQuestions ? "Retrying..." : "Retry"}</button>
        </div>
      )}

      {/* ═══ MAIN AREA ═══ */}
      {/* Phone sheets are placed from the screen bottom (STACK_H), so only the wide layout anchors here. */}
      <div inert={modalOpen || !isDesignLoaded} className={`flex flex-1 overflow-hidden ${isNarrow ? "" : "relative"}`}>

        {/* ─── STUDIO RAIL ─── (phones use the bottom bar instead) */}
        {!isNarrow && (
          <nav aria-label="Studio tools" className="z-30 flex w-[76px] shrink-0 flex-col gap-1 overflow-y-auto border-r border-gray-200 bg-white px-1.5 py-3">
            {STUDIO_TOOLS.map(({ key, label, icon: ToolIcon }) => {
              const on = leftTab === key && !leftCollapsed;
              return (
                <button key={key} type="button" onClick={() => requestLeftTab(key)} data-testid={`left-tab-${key}`} aria-pressed={on}
                  className={`relative flex min-h-[60px] shrink-0 flex-col items-center justify-center gap-1.5 rounded-xl text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary ${on ? "bg-primary/10 text-primary" : "text-gray-600 hover:bg-gray-100 hover:text-gray-900"}`}>
                  <ToolIcon size={23} weight={on ? "fill" : "regular"} aria-hidden />
                  {label}
                  {key === "layers" && <span className="absolute right-1.5 top-1.5 text-[10px] tabular-nums text-gray-500">{blocks.length}</span>}
                </button>
              );
            })}
          </nav>
        )}

        {/* ─── LEFT PANEL ─── */}
        <aside ref={leftPanelRef} data-tour="designer-left-panel" inert={!isNarrow && leftCollapsed}
          {...(isNarrow ? { role: "dialog", "aria-label": toolLabel(shownLeftTab), tabIndex: -1, onKeyDown: sheetKeys, "data-testid": "left-sheet" } : { "aria-label": toolLabel(shownLeftTab) })}
          className={sheetBox(leftSheetOpen)?.className ?? `flex flex-col overflow-hidden bg-white border-gray-200 shrink-0 ${leftCollapsed ? "" : "border-r"} ${isCompact ? `absolute inset-y-0 left-[76px] z-20 ${leftCollapsed ? "" : "shadow-2xl"}` : ""}`}
          style={sheetBox(leftSheetOpen)?.style ?? { width: leftCollapsed ? 0 : shownLeftTab === "questions" || shownLeftTab === "styles" ? 340 : 288 }}>
          {sheetHeader(toolLabel(shownLeftTab))}
          {!isNarrow && (
            <div className="flex shrink-0 items-center justify-between px-4 pb-1 pt-4">
              <h2 className="font-[Georgia,serif] text-[22px] leading-tight tracking-tight text-gray-900">{toolLabel(shownLeftTab)}</h2>
              <button type="button" onClick={() => setLeftCollapsed(true)} title="Hide panel" aria-label="Hide panel"
                className="flex h-8 w-8 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-800">
                <svg aria-hidden width="14" height="14" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><polyline points="8 2 4 6 8 10" /></svg>
              </button>
            </div>
          )}

          {/* Only while showing: each thumbnail renders part of the real invitation. */}
          {shownLeftTab === "templates" && (isNarrow ? leftSheetOpen : !leftCollapsed) && (
            <TemplatesPanel
              tryingId={trial?.id ?? null}
              activeId={RSVP_TEMPLATES.find((t) => isTemplateActive(state, t))?.id ?? null}
              keepsPhoto={keepsOwnBackground(state)}
              renderThumb={(t) => <TemplateThumb look={{ ...state, ...applyTemplateLook(state, t) }} template={t} event={event} />}
              onTry={tryTemplate}
            />
          )}

          {shownLeftTab === "photos" && (
            <PhotosPanel
              background={{ type: globalBackgroundType, asset: globalBackgroundAsset, color: globalBackgroundColor }}
              photos={photos}
              onUploadBackground={(f) => void handleBackgroundUpload(f)}
              onUsePlainColour={() => changePage({ globalBackgroundType: "color" })}
              onAddPhotos={(f) => void handleImageUploadBlock(f)}
              onOpenPhoto={(id) => {
                dispatch({ type: "SELECT", payload: id });
                setRightTab("block");
                showOnCanvas(id);
                setPendingScroll(`[data-block-id="${id}"]`);
              }}
            />
          )}

          {shownLeftTab === "styles" && <div data-testid="styles-panel" className="flex-1 overflow-y-auto">{pageSettings}</div>}

          {/* Search: shown in blocks tab */}
          {shownLeftTab === "blocks" && (
            <div className="px-2 pt-2 pb-1 shrink-0">
              <input type="text" placeholder="Search blocks..." value={blockSearch} onChange={(e) => setBlockSearch(e.target.value)}
                className="w-full px-3 py-1.5 text-xs border border-gray-200 rounded-lg focus:outline-none focus:border-primary/50 transition placeholder:text-gray-400" />
            </div>
          )}

          {/* Questions tab */}
          {shownLeftTab === "questions" && (
            <div data-testid="questions-tab" className="flex-1 overflow-y-auto p-3">{questionsBody}</div>
          )}

          {/* Blocks tab */}
          {shownLeftTab === "blocks" && (
            <div className="flex-1 overflow-y-auto p-2">
              {filteredContentBlocks.length > 0 && (
                <>
                  <button type="button" onClick={() => setContentOpen((o) => !o)}
                    className="flex items-center justify-between w-full px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest text-gray-400 hover:text-gray-600 transition-colors">
                    <span>Content</span>{chevronSvg(contentOpen)}
                  </button>
                  {contentOpen && filteredContentBlocks.map(({ type, icon, label, desc }) => (
                    <BlockItem key={type} icon={icon} label={label} desc={desc} onAdd={() => addBlock(type)} />
                  ))}
                </>
              )}

              {filteredEventBlocks.length > 0 && (
                <div className="mt-3 border-t border-gray-100 pt-3">
                  <button type="button" onClick={() => setFromEventOpen((o) => !o)}
                    className="flex items-center justify-between w-full px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest text-gray-400 hover:text-gray-600 transition-colors">
                    <span>From event</span>{chevronSvg(fromEventOpen)}
                  </button>
                  {fromEventOpen && filteredEventBlocks.map(({ type, icon, label, desc }) => (
                    <BlockItem key={type} icon={icon} label={label} desc={desc} onAdd={() => addBlock(type)} />
                  ))}
                </div>
              )}

              {/* Presets */}
              <div className="mt-3 border-t border-gray-100 pt-3">
                <button type="button" onClick={() => setPresetsOpen((o) => !o)}
                  className="flex items-center justify-between w-full px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest text-gray-400 hover:text-gray-600 transition-colors">
                  <span>Presets</span>{chevronSvg(presetsOpen)}
                </button>
                {presetsOpen && (
                  <>
                    <button type="button" onClick={addRsvpFormPreset} disabled={!!firstGuestDetailsBlockId}
                      title={firstGuestDetailsBlockId ? "This design already has an RSVP form block. Delete it to add another." : undefined}
                      className="flex items-center gap-3 w-full px-3 py-2.5 rounded-lg text-left border border-dashed border-gray-200 hover:border-rose-200 hover:bg-rose-50 cursor-pointer group transition disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:border-gray-200 disabled:hover:bg-transparent">
                      <div className="w-7 h-7 rounded-md bg-gray-100 flex items-center justify-center text-sm shrink-0 group-hover:bg-rose-100 transition">📋</div>
                      <div>
                        <p className="text-[13px] font-medium text-gray-500 group-hover:text-primary leading-tight">RSVP Form</p>
                        <p className="text-[10px] text-gray-400">{firstGuestDetailsBlockId ? "Already added to this design" : "Guest details + questions + submit"}</p>
                      </div>
                    </button>
                    <label className="flex items-center gap-3 w-full px-3 py-2.5 rounded-lg text-left border border-dashed border-gray-200 hover:border-rose-200 hover:bg-rose-50 cursor-pointer group transition mt-1.5">
                      <div className="w-7 h-7 rounded-md bg-gray-100 flex items-center justify-center text-sm shrink-0 group-hover:bg-rose-100 transition">📷</div>
                      <div>
                        <p className="text-[13px] font-medium text-gray-500 group-hover:text-primary leading-tight">Upload image</p>
                        <p className="text-[10px] text-gray-400">Adds an image block</p>
                      </div>
                      <input type="file" accept="image/jpeg,image/png,image/webp" multiple className="hidden" onChange={(e) => e.target.files && handleImageUploadBlock(e.target.files)} />
                    </label>
                  </>
                )}
              </div>

              {blockSearch && filteredContentBlocks.length === 0 && filteredEventBlocks.length === 0 && (
                <div className="px-3 py-6 text-center">
                  <p className="text-xs text-gray-400">No blocks matching "{blockSearch}"</p>
                </div>
              )}
            </div>
          )}

          {/* Layers tab */}
          {shownLeftTab === "layers" && (
            <div className="flex-1 overflow-y-auto p-2">
              {blocks.length === 0 ? (
                <div className="px-3 py-10 text-center">
                  <p className="text-xs text-gray-400 mb-2">No blocks yet.</p>
                  <button onClick={() => requestLeftTab("blocks")} className="text-xs font-semibold text-primary hover:underline">Add your first block</button>
                </div>
              ) : (
                blocks.map((block, i) => (
                  <LayerRow key={block.id} block={block} index={i}
                    isSelected={selectedId === block.id} isDragging={draggingId === block.id}
                    accentColor={accentColor} duplicateDisabled={isFormPairBlock(blocks, i)}
                    onSelect={() => { dispatch({ type: "SELECT", payload: block.id }); setRightTab("block"); }}
                    onDragStart={(e) => { setDraggingId(block.id); e.dataTransfer.setData("text/plain", block.id); }}
                    onDragOver={(e) => { e.preventDefault(); if (draggingId && draggingId !== block.id) reorderBlocks(draggingId, block.id); }}
                    onDragEnd={() => setDraggingId(null)}
                    onMoveUp={() => moveBlock(block.id, "up")}
                    onMoveDown={() => moveBlock(block.id, "down")}
                    onRemove={() => removeBlock(block.id)}
                    onDuplicate={() => duplicateBlock(block.id)}
                  />
                ))
              )}
            </div>
          )}
        </aside>

        {/* ─── CANVAS ─── */}
        <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center justify-center gap-3 border-b border-gray-200 bg-white px-2 py-1.5">
          <div role="group" aria-label="Invitation sections" className="flex items-center gap-0.5 rounded-lg bg-gray-100 p-0.5">
            {STUDIO_SECTIONS.map(({ key, label }) => (
              <button key={key} type="button" onClick={() => goToSection(key)} aria-pressed={currentSection === key}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold max-md:min-h-[36px] max-md:px-5 ${currentSection === key ? "bg-white text-primary shadow-sm" : "text-gray-600 hover:text-gray-900"}`}>
                {label}
              </button>
            ))}
          </div>
          {/* Device switcher: the canvas, preview and guest page all follow this. */}
          {!isNarrow && (
        <div className="flex items-center gap-0.5" role="group" aria-label="Preview device width">
          {CONTENT_WIDTH_ORDER.map((key) => {
            const opt = CONTENT_WIDTHS[key];
            const active = normalizeContentWidth(contentWidth) === key;
            return (
              <button
                key={key}
                onClick={() => changePage({ contentWidth: key })}
                disabled={!editorReady}
                aria-pressed={active}
                title={`${opt.device}: ${opt.px}px · ${opt.hint}`}
                className={`px-2 py-1 text-[11px] font-medium rounded-md transition ${
                  active ? "bg-primary/10 text-primary" : "text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                }`}
              >
                {opt.px}
              </button>
            );
          })}
        </div>
          )}
        </div>

        {trial && (
          <div data-testid="template-trial" role="status" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-primary/30 bg-white px-4 py-2 text-xs text-gray-700">
            <span className="min-w-0 flex-1 basis-40">
              <span className="font-semibold text-gray-900">Trying {trial.name}.</span> Nothing has changed yet.{keepsOwnBackground(state) ? " Your own background stays." : ""}
            </span>
            <button type="button" onClick={endTrial} className="min-h-[36px] rounded-md border border-gray-300 bg-white px-3 font-semibold text-gray-700 hover:bg-gray-50">Cancel</button>
            <button type="button" onClick={acceptTemplate} className="min-h-[36px] rounded-md bg-primary px-3 font-semibold text-white hover:bg-primary/90">Use this look</button>
          </div>
        )}

        <main ref={canvasRef} data-tour="designer-canvas" className="min-h-0 flex-1 overflow-y-auto" style={{
          backgroundColor: view.previewBackdropColor || "#eaecf0",
          backgroundImage: view.previewBackdropImage ? `url(${view.previewBackdropImage})` : undefined,
          backgroundSize: "cover",
          backgroundPosition: "center",
          backgroundAttachment: "local",
        }}>
          <div className="p-2 md:p-6 flex flex-col items-center" onClick={(e) => { if (e.target === e.currentTarget) dispatch({ type: "SELECT", payload: null }); }}
            style={{ transform: `scale(${zoom / 100})`, transformOrigin: "top center", transition: "transform 0.2s ease" }}>

            {/* Canvas breadcrumb */}
            {/* Width matches the card so the labels sit over it, not floating wide of it */}
            <div className="mb-3 flex items-center justify-between gap-3" style={isNarrow ? { width: "100%", maxWidth: widthOption.px } : { width: widthOption.px }}>
              <p className="text-[11px] text-gray-600 min-w-0 truncate rounded-full bg-white/90 px-2.5 py-0.5">
                <span className="font-semibold text-gray-700">{blocks.length}</span> {blocks.length === 1 ? "block" : "blocks"}
                {selectedBlock && <span className="text-primary font-semibold"> · editing <em className="not-italic">{BLOCK_LABEL[selectedBlock.type]}</em></span>}
              </p>
              <p className="text-[10px] text-gray-600 uppercase tracking-widest whitespace-nowrap shrink-0 rounded-full bg-white/90 px-2.5 py-0.5 max-md:hidden">
                📱 {widthOption.px} PX · {widthOption.device}
              </p>
            </div>

            {/* Invitation card: width = the selected device viewport. */}
            <div className={`relative transition-all duration-300 overflow-hidden ${canvasClass}`}
              style={{ ...frameBg, ...(isNarrow ? { width: "100%", maxWidth: widthOption.px } : { width: widthOption.px }), minHeight: 700, fontFamily: view.globalFontFamily || "Georgia, 'Times New Roman', serif" }}
              onClick={(e) => { if (e.currentTarget === e.target) dispatch({ type: "SELECT", payload: null }); }}>

              {/* Global background image/video layer */}
              {view.globalBackgroundType === "image" && view.globalBackgroundAsset && (
                <div className="absolute inset-0 bg-cover bg-center pointer-events-none" style={{ backgroundImage: `url(${view.globalBackgroundAsset})` }} />
              )}
              {view.globalBackgroundType === "video" && view.globalBackgroundAsset && (
                <video className="absolute inset-0 w-full h-full object-cover pointer-events-none" src={view.globalBackgroundAsset} autoPlay loop muted playsInline />
              )}
              {/* Over plain colours too: the guest page always draws it. */}
              <div className="absolute inset-0 pointer-events-none" style={{ background: `rgba(15,23,42,${view.globalOverlay})` }} />

              {/* Blocks: no inner cap; the card edge is the viewport edge, same as preview/public */}
              <div
                className="relative z-10 mx-auto flex flex-col w-full"
                style={{
                  paddingLeft: blockMarginX,
                  paddingRight: blockMarginX,
                  rowGap: blockMarginY,
                }}
              >
                {blocks.length === 0 && (
                  <div className="flex flex-col items-center justify-center py-28 gap-4" style={{ color: globalIsLight ? "rgba(0,0,0,0.2)" : "rgba(255,255,255,0.2)" }}>
                    <span className="text-5xl">✦</span>
                    <p className="text-xs text-center leading-relaxed">Add blocks from the {isNarrow ? "Blocks tab" : "left panel"}<br />to start building your RSVP page</p>
                    <button onClick={restoreStarterBlocks} data-testid="canvas-restore-starter-blocks"
                      className="mt-2 px-4 py-2 rounded-lg border text-xs font-semibold transition hover:opacity-80"
                      style={{ borderColor: globalIsLight ? "rgba(0,0,0,0.15)" : "rgba(255,255,255,0.15)", color: globalIsLight ? "rgba(0,0,0,0.4)" : "rgba(255,255,255,0.4)" }}>
                      Add the RSVP form back
                    </button>
                    <button onClick={() => { setLeftCollapsed(false); requestLeftTab("blocks"); }}
                      className="px-4 py-2 rounded-lg border text-xs font-semibold transition hover:opacity-80"
                      style={{ borderColor: globalIsLight ? "rgba(0,0,0,0.15)" : "rgba(255,255,255,0.15)", color: globalIsLight ? "rgba(0,0,0,0.4)" : "rgba(255,255,255,0.4)" }}>
                      Open block panel
                    </button>
                  </div>
                )}

                {view.blocks.map((block, i) => (
                  <V4CanvasBlock
                    key={block.id} block={block}
                    isSelected={selectedId === block.id}
                    accentColor={view.accentColor} globalIsLight={globalIsLight}
                    event={event} questions={allQuestions}
                    askedQuestions={askedQuestions} isFirstGuestDetailsBlock={block.id === firstGuestDetailsBlockId}
                    isDuplicateFormField={duplicateFormFieldBlockIds.has(block.id)}
                    isFirst={i === 0} isLast={i === blocks.length - 1} duplicateDisabled={isFormPairBlock(blocks, i)}
                    onSelect={() => { dispatch({ type: "SELECT", payload: block.id }); setRightTab("block"); }}
                    onMoveUp={() => moveBlock(block.id, "up")}
                    onMoveDown={() => moveBlock(block.id, "down")}
                    onRemove={() => removeBlock(block.id)}
                    onDuplicate={() => duplicateBlock(block.id)}
                    onDropAbove={(sourceId) => reorderBlocks(sourceId, block.id)}
                  />
                ))}

                {blocks.length > 0 && (
                  <div className="mx-3 my-3">
                    <button onClick={() => { setLeftCollapsed(false); requestLeftTab("blocks"); }}
                      className="w-full py-3 rounded-lg border border-dashed text-xs transition"
                      style={{ borderColor: globalIsLight ? "rgba(0,0,0,0.15)" : "rgba(255,255,255,0.15)", color: globalIsLight ? "rgba(0,0,0,0.30)" : "rgba(255,255,255,0.30)" }}>
                      + Add block
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </main>
        </div>

        {/* ─── RIGHT PANEL ─── */}
        <aside ref={rightPanelRef} data-tour="designer-right-panel"
          {...(isNarrow ? { role: "dialog", "aria-label": "Properties", tabIndex: -1, onKeyDown: sheetKeys, "data-testid": "properties-sheet" } : {})}
          className={sheetBox(narrowPanel === "properties")?.className ?? "flex flex-col overflow-hidden bg-white border-l border-gray-100 shrink-0"}
          style={sheetBox(narrowPanel === "properties")?.style ?? { width: isCompact ? 300 : 340 }}>
          {sheetHeader("Properties")}
          <div className="flex border-b border-gray-100 shrink-0">
            {(["block", "page"] as const).map((tab) => (
              <button key={tab} onClick={() => setRightTab(tab)}
                className={`flex-1 py-2.5 text-[11px] font-bold uppercase tracking-wider transition border-b-2 ${rightTab === tab ? "border-primary text-primary" : "border-transparent text-gray-400 hover:text-gray-600"}`}>
                {tab === "block" ? "Block" : "Page"}
              </button>
            ))}
          </div>

          {rightTab === "block" && (
            <div className="flex-1 overflow-y-auto">
              {selectedBlock ? (
                <BlockEditor block={selectedBlock} accentColor={accentColor} formFields={availableQuestions} allFormFields={allQuestions}
                  onUpdate={updateBlock} onRemove={removeBlock}
                  onAddBackgroundImages={addBackgroundImagesToBlock} onSetActiveBackground={setActiveBackgroundForBlock}
                  onSetOverlay={setOverlayForBlock} onRemoveBackgroundImage={removeBackgroundImageFromBlock}
                  onSetSectionImage={setSectionImageForBlock} onClearSectionImage={clearSectionImage}
                  onReplaceImage={replaceImageForBlock} onAppendImages={appendImagesToBlock}
                  onApplyQuestion={applyQuestionToBlock}
                  onEditQuestions={() => openQuestions()}
                  cover={isCoverSelected ? { onOpenStyles: () => requestLeftTab("styles") } : undefined}
                  hiddenQuestionCount={hiddenQuestionCount}
                  isDuplicateGuestDetails={selectedBlock.type === "guestDetails" && selectedBlock.id !== firstGuestDetailsBlockId} />
              ) : (
                <div className="px-5 py-8 text-center">
                  <div className="w-10 h-10 rounded-full mx-auto mb-3 flex items-center justify-center text-lg" style={{ background: "#f5f5f5" }}>✦</div>
                  <p className="text-sm font-semibold text-gray-500 mb-1">No block selected</p>
                  <p className="text-xs text-gray-400 leading-relaxed">{isNarrow ? "Tap any block on the canvas, then open Edit to change it." : "Click any block in the canvas to edit its properties here."}</p>
                  <div className="mt-5 border-t border-gray-100 pt-4 max-md:hidden">
                    <p className="text-[10px] text-gray-400 uppercase tracking-widest mb-2 font-semibold">Keyboard shortcuts</p>
                    <div className="text-left space-y-1.5">
                      {[
                        ["Ctrl+Z", "Undo"],
                        ["Ctrl+Y", "Redo"],
                        ["Ctrl+D", "Duplicate block"],
                        ["Delete", "Remove block"],
                        ["Ctrl+S", "Save design"],
                        ["Escape", "Deselect"],
                      ].map(([key, action]) => (
                        <div key={key} className="flex items-center gap-2 text-xs">
                          <kbd className="px-1.5 py-0.5 rounded bg-gray-100 text-gray-500 font-mono text-[10px] border border-gray-200">{key}</kbd>
                          <span className="text-gray-400">{action}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <button onClick={() => setRightTab("page")} className="mt-4 text-xs font-semibold text-primary hover:underline">Edit page settings</button>
                </div>
              )}
            </div>
          )}

          {rightTab === "page" && (
            <div className="flex-1 overflow-y-auto">
              {pageSettings}
            </div>
          )}
        </aside>
      </div>

      {/* ═══ NARROW: actions + one-panel-at-a-time tabs. No hover, no keyboard shortcut needed. ═══ */}
      {isNarrow && (
        <div data-testid="mobile-bottom-bar" inert={modalOpen || !isDesignLoaded} className="relative z-[56] shrink-0 border-t border-gray-200 bg-white" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
          <div data-testid="mobile-actions" className="flex h-[52px] items-center gap-1.5 px-2">
            <button ref={previewButtonNarrowRef} type="button" onClick={openPreview} disabled={!editorReady}
              className="min-h-[40px] flex-1 disabled:opacity-50 rounded-md border border-gray-200 bg-white px-1 text-xs font-medium text-gray-700">Preview</button>
            <button type="button" onClick={openSharePanel}
              className="min-h-[40px] flex-1 rounded-md border border-gray-200 bg-white px-1 text-xs font-medium text-gray-700">{liveVersion != null ? "View live" : "Share"}</button>
            <button type="button" onClick={() => void requestSave()} disabled={actionsDisabled}
              className="min-h-[40px] flex-1 rounded-md border border-primary bg-white px-1 text-xs font-semibold text-primary disabled:opacity-50">
              {isSaving || isUploadingForSave ? "Saving..." : "Save draft"}
            </button>
            <button type="button" onClick={requestPublish} disabled={actionsDisabled || isPublishing || isRetryingPublish}
              aria-label="Publish & Share"
              className="min-h-[40px] flex-[1.2] rounded-md bg-primary px-1 text-xs font-semibold text-white shadow-sm disabled:opacity-50">
              {isPublishing || isRetryingPublish ? "Publishing..." : "Publish"}
            </button>
          </div>
          <nav aria-label="Designer panels" className="flex h-[52px] border-t border-gray-100">
            {[...STUDIO_TOOLS, { key: "properties" as const, label: "Edit", icon: PencilSimple }].map(({ key, label, icon: ToolIcon }) => {
              const on = activeSheet === key;
              return (
                <button key={key} type="button" data-testid={key === "properties" ? "tab-properties" : `left-tab-${key}`} aria-pressed={on}
                  onClick={(e) => {
                    if (key !== "questions") openNarrowPanel(key, e.currentTarget);
                    else if (drawerOpen) requestCloseDrawer();
                    else openQuestions(e.currentTarget);
                  }}
                  className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 border-t-2 text-[10px] font-medium ${on ? "border-primary text-primary" : "border-transparent text-gray-600"}`}>
                  <ToolIcon size={20} weight={on ? "fill" : "regular"} aria-hidden />
                  {label}
                </button>
              );
            })}
          </nav>
        </div>
      )}

      {/* ═══ STATUS BAR ═══ */}
      <footer inert={modalOpen || !isDesignLoaded} className="hidden md:flex items-center px-4 gap-4 shrink-0 border-t border-gray-200" style={{ height: 34, background: "#fff", fontSize: 11, color: "#6b6460" }}>
        <span>{blocks.length} block{blocks.length !== 1 ? "s" : ""}</span>
        <span className="w-px h-3 bg-gray-200" />
        <span>{event?.title ?? "No event"}</span>
        <span className="w-px h-3 bg-gray-200" />
        <span>RSVP Designer V4</span>
        <span className="w-px h-3 bg-gray-200" />
        <span className="flex items-center gap-1">
          <button type="button" onClick={() => setZoom((z) => Math.max(50, z - 10))} title="Zoom out" className="flex h-7 w-7 items-center justify-center rounded text-sm hover:bg-gray-100">-</button>
          <span className="w-9 text-center tabular-nums">{zoom}%</span>
          <button type="button" onClick={() => setZoom((z) => Math.min(150, z + 10))} title="Zoom in" className="flex h-7 w-7 items-center justify-center rounded text-sm hover:bg-gray-100">+</button>
        </span>
        <span className="ml-auto">
          {status.primary}{status.secondary ? ` · ${status.secondary}` : ""}
        </span>
      </footer>

      {/* ═══ PREVIEW AS GUEST ═══ interactive, zero writes */}
      {showPreview && (
        <GuestPreviewModal
          design={previewDesign}
          formFields={availableQuestions}
          eventId={eventId}
          eventDate={event?.date}
          eventTime={event?.time}
          eventLocation={event?.location}
          autoRsvpForm={!firstGuestDetailsBlockId}
          onRestoreStarter={restoreStarterBlocks}
          onPublish={actionsDisabled || trial ? undefined : () => { closePreview(); requestPublish(); }}
          note={trial ? `Showing ${trial.name}, which you are only trying. Use it on the canvas to keep it.` : undefined}
          onClose={closePreview}
        />
      )}

      {/* ═══ PUBLISH & SHARE ═══ */}
      {showSharePanel && (
        <SharePanel
          url={guestUrl}
          liveVersion={liveVersion}
          publishState={publishState}
          onPublish={() => { setShowSharePanel(false); requestPublish(); }}
          isPublishing={isPublishing || isRetryingPublish}
          justPublished={justPublished}
          eventSettingsPath={`/app/events/${eventId}/edit`}
          onRetryLink={() => void retryGuestLink()}
          isRetryingLink={isRetryingLink}
          onClose={() => setShowSharePanel(false)}
          onNavigate={requestLeaveTo}
        />
      )}

      {/* Narrow screens: Blocks / Layers / Properties sheets share one dimmed backdrop (Questions has its own below). */}
      {isNarrow && narrowPanel && !drawerOpen && (
        <div data-testid="sheet-backdrop" aria-hidden inert={modalOpen || !isDesignLoaded} className="absolute inset-x-0 top-0 z-[54] bg-black/40" style={{ bottom: sheetBottom }} onClick={closeNarrowPanel} />
      )}

      {/* Narrow screens: Questions in a bottom drawer (closable, scrollable). */}
      {isNarrow && drawerOpen && (
        <div data-designer-questions inert={modalOpen || !isDesignLoaded} className="absolute inset-x-0 top-0 z-[55]" style={{ bottom: sheetBottom }}>
          <div className="absolute inset-0 bg-black/40" aria-hidden onClick={requestCloseDrawer} />
          <div ref={drawerRef} role="dialog" aria-modal="true" aria-label="Questions" tabIndex={-1} data-testid="questions-drawer"
            onKeyDown={(e) => {
              if (e.key === "Escape") { e.stopPropagation(); requestCloseDrawer(); return; }
              if (e.key !== "Tab") return;
              const items = Array.from(drawerRef.current?.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])") ?? []);
              if (items.length === 0) return;
              const first = items[0]!, last = items[items.length - 1]!;
              if (e.shiftKey && (document.activeElement === first || document.activeElement === drawerRef.current)) { e.preventDefault(); last.focus(); }
              else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
            }}
            className="absolute inset-x-0 bottom-0 flex flex-col rounded-t-2xl bg-white shadow-2xl outline-none"
            style={{ maxHeight: sheetMaxH }}>
            <div className="flex shrink-0 items-center justify-between border-b border-gray-100 px-4 py-3">
              <h2 className="text-sm font-semibold text-gray-900">Questions</h2>
              <button type="button" onClick={requestCloseDrawer} aria-label="Close questions"
                className="rounded-md border border-gray-200 px-3 py-1 text-xs font-semibold text-gray-600 hover:bg-gray-50">Close</button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">{questionsBody}</div>
          </div>
        </div>
      )}

      {questionExit && (
        <UnsavedDialog
          testId="question-discard-dialog"
          title={!questionSaving && !questionDirty ? "Question saved" : "Discard this unsaved question?"}
          message={questionSaving ? QUESTION_SAVING_MSG : questionDirty
            ? "You have typed into a question that is not saved yet. Leaving this panel now would lose it."
            : `${QUESTION_SAVED_MSG} You can leave this panel.`}
          onDismiss={() => setQuestionExit(null)}
          actions={!questionSaving && !questionDirty ? [
            { label: "Keep editing", onClick: () => setQuestionExit(null) },
            { label: "Continue", onClick: () => { const go = questionExit.run; setQuestionExit(null); go(); }, variant: "primary" },
          ] : [
            { label: "Keep editing", onClick: () => setQuestionExit(null) },
            { label: "Discard", onClick: () => { const go = questionExit.run; if (!discardQuestionDraft()) return; setQuestionExit(null); go(); }, variant: "danger", disabled: questionSaving },
          ]}
        />
      )}

      {leaveAttempt && !isDirty && (
        <UnsavedDialog
          testId="leave-dialog"
          title={!questionSaving && !questionDirty ? "Leave the designer?" : "Leave with an unfinished question?"}
          message={questionSaving ? QUESTION_SAVING_MSG : questionDirty
            ? "You have typed into a question that is not saved. Leaving now will lose it. Your design has no unsaved changes."
            : `${QUESTION_SAVED_MSG} Your design has no unsaved changes.`}
          onDismiss={stayHere}
          actions={!questionSaving && !questionDirty ? [
            { label: "Stay", onClick: stayHere },
            { label: "Leave", onClick: discardAndLeave, variant: "primary" },
          ] : [
            { label: "Stay", onClick: stayHere },
            { label: "Discard and leave", onClick: discardAndLeave, variant: "danger", disabled: questionSaving },
          ]}
        />
      )}

      {leaveAttempt && isDirty && (
        <UnsavedDialog
          testId="leave-dialog"
          title="Leave with unsaved changes?"
          message={questionSaving ? QUESTION_SAVING_MSG : questionDirty
            ? "You have changes to this RSVP design that are not saved, and an unfinished question. Saving the draft saves only the design: the question is not saved and would be lost."
            : "You have changes to this RSVP design that are not saved. Leaving now will lose them."}
          busy={isSavingForLeave}
          onDismiss={stayHere}
          actions={[
            { label: "Stay", onClick: stayHere },
            { label: isSavingForLeave ? "Saving..." : questionDirty ? "Save draft and leave (question is dropped)" : "Save draft and leave", onClick: () => void saveThenLeave(), variant: "primary", disabled: questionSaving },
            { label: "Discard and leave", onClick: discardAndLeave, variant: "danger", disabled: questionSaving },
          ]}
        />
      )}

      {/* The saved design could not be loaded. This is NOT "no design yet": the
          starter template is not offered and Save is disabled, because saving over
          a design we failed to read would destroy it. */}
      {designLoadFailed && (
        <div data-testid="design-load-error" role="alert" className="absolute inset-x-0 bottom-0 z-[58] flex items-center justify-center bg-gray-50/95 px-6" style={{ top: 52 }}>
          <div className="max-w-md rounded-2xl border border-red-200 bg-white p-6 text-center shadow-lg">
            <p className="text-base font-semibold text-gray-900">We couldn’t load your invitation design</p>
            <p className="mt-2 text-sm text-gray-600">
              {designError?.kind === "auth"
                ? "Your session doesn’t have access to this design. Sign in again, then retry."
                : designError?.kind === "network"
                  ? "We couldn’t reach the server. Check your connection, then retry."
                  : "The server couldn’t return your saved design."}
            </p>
            <p className="mt-2 text-xs text-gray-500">
              Nothing has been changed, and saving is switched off until the design loads so your saved version can’t be overwritten.
            </p>
            <button onClick={() => void refetchDesign()} disabled={isFetchingDesign}
              className="mt-4 rounded-md bg-primary px-5 py-2 text-sm font-semibold text-white hover:bg-primary/90 disabled:opacity-50">
              {isFetchingDesign ? "Retrying..." : "Retry"}
            </button>
          </div>
        </div>
      )}

      {/* First initialisation (design, event and questions all read) has not finished.
          Until it has, the canvas is only a placeholder: it cannot be edited,
          previewed or saved, so nothing typed now can be overwritten later. */}
      {!isDesignLoaded && !designLoadFailed && (
        questionsLoadFailed ? (
          <div data-testid="questions-load-error" role="alert" className="absolute inset-x-0 bottom-0 z-[58] flex items-center justify-center bg-gray-50/95 px-6" style={{ top: 52 }}>
            <div className="max-w-md rounded-2xl border border-red-200 bg-white p-6 text-center shadow-lg">
              <p className="text-base font-semibold text-gray-900">We couldn’t load your questions</p>
              <p className="mt-2 text-sm text-gray-600">
                The invitation can’t be opened without them: it would show a blank form and could overwrite your saved design.
              </p>
              <p className="mt-2 text-xs text-gray-500">Nothing has been changed, and saving is switched off until the questions load.</p>
              <button onClick={() => void refetchQuestions()} disabled={isFetchingQuestions}
                className="mt-4 rounded-md bg-primary px-5 py-2 text-sm font-semibold text-white hover:bg-primary/90 disabled:opacity-50">
                {isFetchingQuestions ? "Retrying..." : "Retry"}
              </button>
            </div>
          </div>
        ) : (
          <div data-testid="designer-initializing" role="status" className="absolute inset-x-0 bottom-0 z-[58] flex items-center justify-center bg-gray-50/90 px-6" style={{ top: 52 }}>
            {questionsPaused ? (
              <div data-testid="questions-offline" className="max-w-md rounded-2xl border border-amber-200 bg-white p-6 text-center shadow-lg">
                <p className="text-base font-semibold text-gray-900">You're offline</p>
                <p className="mt-2 text-sm text-gray-600">Your questions haven't loaded yet, so the invitation stays closed. It opens by itself once you're back online.</p>
                <p className="mt-2 text-xs text-gray-500">Nothing has been changed, and saving is switched off until the questions load.</p>
                <button onClick={() => void refetchQuestions()}
                  className="mt-4 rounded-md bg-primary px-5 py-2 text-sm font-semibold text-white hover:bg-primary/90">
                  Retry
                </button>
              </div>
            ) : (
              <p className="flex items-center gap-2 text-sm text-gray-600"><Spinner /> {isLoadingQuestions || serverFormFieldsData === undefined ? "Loading your questions..." : "Loading your invitation..."}</p>
            )}
          </div>
        )
      )}

      {/* Someone saved a newer version since this editor opened. Show both sides. */}
      {conflict && (
        <div className="absolute inset-0 z-[90] flex items-center justify-center bg-black/40 px-4">
          <div role="dialog" aria-modal="true" aria-labelledby="design-conflict-title" data-testid="design-conflict"
            className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl">
            <h2 id="design-conflict-title" className="text-base font-semibold text-gray-900">A newer version was saved</h2>
            <p className="mt-1 text-sm text-gray-600">
              {conflict.retryOf !== undefined
                ? `Version ${conflict.retryOf} was not published, and a newer version now exists on the server. Publishing version ${conflict.retryOf} would roll your guests back to older content, so it was not published. Choose which to keep.`
                : "Your design was saved from another tab or device since you opened it. Nothing has been saved yet. Choose which to keep."}
            </p>
            <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
              <div className="rounded-xl border border-gray-200 p-3">
                <p className="text-[11px] font-bold uppercase tracking-wide text-gray-400">On the server</p>
                <p className="mt-1 font-semibold text-gray-900">
                  {typeof conflict.latest.version === "number" ? `Version ${conflict.latest.version}` : "Latest version"}
                  {conflict.latest.isPublished ? " (published)" : " (draft)"}
                </p>
                {conflict.latest.updatedAt && (
                  <p className="text-xs text-gray-500">Saved {formatSavedAt(conflict.latest.updatedAt)}</p>
                )}
              </div>
              <div className="rounded-xl border border-primary/30 bg-primary/5 p-3">
                <p className="text-[11px] font-bold uppercase tracking-wide text-gray-400">Your unsaved changes</p>
                <p className="mt-1 font-semibold text-gray-900">
                  {conflict.base === null ? "Started from a new design" : `Based on version ${conflict.base}`}
                </p>
                <p className="text-xs text-gray-500">Only in this tab</p>
              </div>
            </div>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button onClick={() => setConflict(null)} className="rounded-md border border-gray-200 px-4 py-2 text-sm font-medium text-gray-600 hover:bg-gray-50">Cancel</button>
              <button onClick={reloadServerVersion} className="rounded-md border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-800 hover:bg-gray-50">Reload server version</button>
              <button onClick={saveMineAsNewVersion} className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary/90">Save mine as new version</button>
            </div>
            <p className="mt-3 text-xs text-gray-500">“Reload” discards your unsaved changes. “Save mine” creates a new version on top; the server’s version stays in history.</p>
          </div>
        </div>
      )}
    </div>
  );
}
