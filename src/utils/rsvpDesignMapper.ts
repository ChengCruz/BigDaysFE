// src/utils/rsvpDesignMapper.ts
// Data transformation utilities for RSVP Design feature
// Converts between Frontend UI types and Backend API payload format

import type {
  RsvpBlock,
  RsvpDesign,
  ApiRsvpDesignPayload,
  ApiRsvpDesign,
  ApiBlock,
  ApiBlockBackground,
  ApiOverlay,
} from "../types/rsvpDesign";
import { resolveBackdropLabel } from "./rsvpBackdrops";
import {
  contentWidthFromLayoutPx,
  contentWidthToLayoutPx,
  normalizeContentWidth,
} from "./rsvpContentWidths";

/**
 * Transform Frontend block to Backend block format
 */
function transformBlockToBackend(
  block: RsvpBlock,
  globalAccentColor: string
): ApiBlock {
  const base: ApiBlock = {
    id: block.id,
    type: block.type,
  };

  // Transform background if present
  if (block.background) {
    const overlay: ApiOverlay = {
      opacity: block.background.overlay ?? 0.4,
      color: "#0f172a", // Default dark overlay color
    };

    const backendBackground: ApiBlockBackground = {
      images: block.background.images.map((img) => ({
        id: img.id,
        src: img.src,
        alt: img.alt,
      })),
      activeImageId: block.background.activeImageId,
      overlay,
    };

    base.background = backendBackground;
  }

  // Transform section image
  if (block.sectionImage) {
    base.sectionImage = {
      id: block.sectionImage.id,
      src: block.sectionImage.src,
      alt: block.sectionImage.alt,
    };
  }

  // Type-specific transformations
  switch (block.type) {
    case "headline":
      base.title = block.title;
      base.subtitle = block.subtitle;
      base.align = block.align;
      base.accentClass = block.accent; // CSS classes
      base.accentColor = globalAccentColor;
      break;

    case "text":
      base.body = block.body;
      base.width = block.width === "full" ? 100 : 50; // String → Number
      base.align = block.align;
      base.muted = block.muted;
      break;

    case "info":
      base.label = block.label;
      base.content = block.content;
      base.accentClass = block.accent;
      base.accentColor = globalAccentColor;
      break;

    case "formField":
      base.label = block.label;
      base.placeholder = block.placeholder;
      base.required = block.required;
      base.width = block.width === "full" ? 100 : 50; // String → Number
      base.hint = block.hint;
      if (block.questionId) {
        const guidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        if (guidRegex.test(block.questionId)) base.questionId = block.questionId;
        const numericId = parseInt(block.questionId, 10);
        base.formFieldId = isNaN(numericId) ? undefined : numericId;
      }
      if (block.fieldCardColor) base.fieldCardColor = block.fieldCardColor;
      if (block.fieldCardTextColor) base.fieldCardTextColor = block.fieldCardTextColor;
      break;

    case "cta":
      base.ctaLabel = block.label; // label → ctaLabel
      base.href = block.href;
      base.align = block.align;
      if (block.ctaColor) base.ctaColor = block.ctaColor;
      if (block.ctaTextColor) base.ctaTextColor = block.ctaTextColor;
      break;

    case "image":
      base.images = block.images.map((img) => ({
        id: img.id,
        src: img.src,
        alt: img.alt,
      }));
      base.activeImageId = block.activeImageId;
      base.caption = block.caption;
      base.height = block.height; // Keep as string
      break;

    case "attendance":
      base.title = block.title;
      base.subtitle = block.subtitle;
      base.width = block.width === "half" ? 50 : 100;
      break;

    case "guestDetails":
      base.title = block.title;
      base.subtitle = block.subtitle;
      base.width = block.width === "half" ? 50 : 100;
      if (block.showFields) {
        base.showFields = { ...block.showFields };
      }
      if (block.customQuestions?.length) {
        base.customQuestions = block.customQuestions.map((q) => ({ ...q }));
      }
      break;

    // ── V2 event-linked block types ─────────────────────────────────────
    case "eventDetails":
      base.title = block.title;
      // Reuse showFields for date/time/location toggles
      base.showFields = {
        date:     block.showDate     ?? true,
        time:     block.showTime     ?? true,
        location: block.showLocation ?? true,
      };
      break;

    case "countdown":
      base.label = block.label;
      base.hint  = block.targetDate; // reuse hint to store ISO date override
      break;

    case "map":
      base.label   = block.mapLabel;
      base.content = block.address;
      base.required = block.showDirections ?? true; // reuse required (boolean) for showDirections
      break;
  }

  return base;
}

/**
 * Transform Backend block to Frontend block format
 */
function transformBlockToFrontend(block: ApiBlock): RsvpBlock {
  const baseBackground = block.background
    ? {
        images: block.background.images.map((img) => ({
          id: img.id,
          src: img.src,
          alt: img.alt,
        })),
        activeImageId: block.background.activeImageId,
        overlay: block.background.overlay?.opacity ?? 0.4,
      }
    : { images: [], overlay: 0.4 };

  const baseSectionImage = block.sectionImage
    ? {
        id: block.sectionImage.id,
        src: block.sectionImage.src,
        alt: block.sectionImage.alt,
      }
    : null;

  const base = {
    id: block.id,
    background: baseBackground,
    sectionImage: baseSectionImage,
  };

  // Type-specific transformations
  switch (block.type) {
    case "headline":
      return {
        ...base,
        type: "headline",
        title: block.title ?? "",
        subtitle: block.subtitle,
        align: (block.align as "left" | "center" | "right") ?? "center",
        accent: block.accentClass ?? "text-white",
      };

    case "text":
      return {
        ...base,
        type: "text",
        body: block.body ?? "",
        width: block.width === 50 ? "half" : "full", // Number → String
        align: (block.align as "left" | "center" | "right") ?? "left",
        muted: block.muted,
      };

    case "info":
      return {
        ...base,
        type: "info",
        label: block.label ?? "",
        content: block.content ?? "",
        accent: block.accentClass ?? "bg-white/20 text-white",
      };

    case "formField":
      return {
        ...base,
        type: "formField",
        label: block.label ?? "",
        placeholder: block.placeholder,
        required: block.required ?? false,
        width: block.width === 50 ? "half" : "full", // Number → String
        hint: block.hint,
        // Prefer string questionId (GUID), fall back to numeric formFieldId
        questionId: block.questionId ?? block.formFieldId?.toString(),
        fieldCardColor: block.fieldCardColor,
        fieldCardTextColor: block.fieldCardTextColor,
      };

    case "cta":
      return {
        ...base,
        type: "cta",
        label: block.ctaLabel ?? block.label ?? "",
        href: block.href,
        align: (block.align as "left" | "center" | "right") ?? "center",
        ctaColor: block.ctaColor,
        ctaTextColor: block.ctaTextColor,
      };

    case "image":
      return {
        ...base,
        type: "image",
        images: (block.images ?? []).map((img) => ({
          id: img.id,
          src: img.src,
          alt: img.alt,
        })),
        activeImageId: block.activeImageId,
        caption: block.caption,
        height: (block.height as "short" | "medium" | "tall") ?? "medium",
      };

    case "attendance":
      return {
        ...base,
        type: "attendance",
        title: block.title ?? "Will you be attending?",
        subtitle: block.subtitle,
        width: block.width === 50 ? "half" : "full",
      };

    case "guestDetails":
      return {
        ...base,
        type: "guestDetails",
        title: block.title ?? "Your details",
        subtitle: block.subtitle,
        width: block.width === 50 ? "half" : "full",
        showFields: (block.showFields as Record<string, boolean>) ?? {
          name: true,
          phone: true,
          pax: true,
          remarks: true,
        },
        cardColor: block.cardColor,
        cardTextColor: block.cardTextColor,
        customQuestions: block.customQuestions?.map((q) => ({ ...q })),
      };

    // ── V2 event-linked block types ─────────────────────────────────────
    case "eventDetails":
      return {
        ...base,
        type: "eventDetails",
        title: block.title,
        showDate:     (block.showFields as Record<string, boolean>)?.date     ?? true,
        showTime:     (block.showFields as Record<string, boolean>)?.time     ?? true,
        showLocation: (block.showFields as Record<string, boolean>)?.location ?? true,
      };

    case "countdown":
      return {
        ...base,
        type: "countdown",
        label:      block.label,
        targetDate: block.hint, // restored from hint field
      };

    case "map":
      return {
        ...base,
        type: "map",
        mapLabel:       block.label,
        address:        block.content,
        showDirections: block.required ?? true,
      };

    default:
      // Fallback for truly unknown types
      return {
        ...base,
        type: "text",
        body: "Unknown block type",
        width: "full",
        align: "left",
      };
  }
}

/**
 * Transform Frontend design state to Backend API payload
 * Note: eventId and version are NOT included in nested design object for POST
 * (backend manages these fields, they only appear in GET responses)
 */
export function mapToBackendPayload(
  frontendDesign: RsvpDesign,
  eventId: string,
  _shareToken?: string | null,
  _publicLink?: string | null,
  isPublished: boolean = false,
  isDraft: boolean = true,
  designerVersion?: number
): ApiRsvpDesignPayload {
  return {
    eventId,
    ...(designerVersion !== undefined ? { designerVersion } : {}),
    design: {
      theme: {
        accentColor: frontendDesign.accentColor,
        background: {
          type: frontendDesign.globalBackgroundType,
          color: frontendDesign.globalBackgroundColor,
          assetUrl: frontendDesign.globalBackgroundAsset,
        },
        overlayOpacity: frontendDesign.globalOverlay,
        musicUrl: frontendDesign.globalMusicUrl ?? undefined,
        submitButtonColor: frontendDesign.submitButtonColor,
        submitButtonTextColor: frontendDesign.submitButtonTextColor,
        submitButtonLabel: frontendDesign.submitButtonLabel,
        fontFamily: frontendDesign.globalFontFamily ?? undefined,
        layoutStyle: frontendDesign.layoutStyle ?? undefined,
        contentWidth: frontendDesign.contentWidth ?? undefined,
        blockMarginX: frontendDesign.blockMarginX ?? undefined,
        blockMarginY: frontendDesign.blockMarginY ?? undefined,
        previewBackdropLabel: frontendDesign.previewBackdropLabel ?? undefined,
      },
      layout: {
        // Encode contentWidth as layout.width so the backend preserves it
        // (backend theme DTO doesn't persist contentWidth/layoutStyle/fontFamily).
        // The number IS the device viewport width: 360 / 393 / 440.
        width: contentWidthToLayoutPx(frontendDesign.contentWidth),
        // Encode layoutStyle (1s digit) + blockMarginX (100s) + blockMarginY (10000s) so
        // values survive even if the backend strips unknown theme fields.
        // E.g. layout=flush, marginX=12, marginY=24 → 1 + 12*100 + 24*10000 = 241201
        maxHeight:
          (frontendDesign.layoutStyle === "flush" ? 1 : 0) +
          Math.min(99, Math.max(0, frontendDesign.blockMarginX ?? 0)) * 100 +
          Math.min(99, Math.max(0, frontendDesign.blockMarginY ?? 0)) * 10000,
      },
      previewModes: ["mobile", "desktop"],
      blocks: frontendDesign.blocks.map((block) =>
        transformBlockToBackend(block, frontendDesign.accentColor)
      ),
      flowPreset: frontendDesign.flowPreset,
      formFieldConfigs: frontendDesign.formFieldConfigs?.map((fc) => {
        const guidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        const id = guidRegex.test(fc.questionId ?? "") ? fc.questionId
                 : guidRegex.test(fc.id ?? "") ? fc.id
                 : undefined;
        return {
          id,
          questionId: id,
          label: fc.label ?? fc.text,
          text: fc.text ?? fc.label,
          typeKey: fc.typeKey,
          type: fc.type,
          isRequired: fc.isRequired ?? false,
          options: fc.options,
          order: fc.order,
        };
      }),
    },
    isPublished,
    isDraft,
  };
}

/**
 * Transform Backend API response to Frontend design state
 * Handles both ApiRsvpDesignPayload and ApiRsvpDesign formats
 */
export function mapToFrontendDesign(
  backendPayload: ApiRsvpDesignPayload | ApiRsvpDesign
): Partial<RsvpDesign> {
  const { design } = backendPayload;

  // Extract version and shareToken if present (from API response)
  const version = 'version' in backendPayload ? backendPayload.version : undefined;
  const shareToken = 'shareToken' in backendPayload ? backendPayload.shareToken : undefined;
  const isPublished = 'isPublished' in backendPayload ? backendPayload.isPublished : undefined;

  const eventGuid = 'eventGuid' in backendPayload ? (backendPayload as ApiRsvpDesign).eventGuid : undefined;

  // Decode contentWidth from layout.width fallback (backend theme DTO doesn't
  // persist it). Handles both current device widths and the legacy numbers.
  const contentWidthFromLayout = contentWidthFromLayoutPx(design.layout?.width);

  // Decode packed layout.maxHeight:
  //   1s digit = layoutStyle (0=cards, 1=flush)
  //   100s (2 digits) = blockMarginX (0-99 px)
  //   10000s (2 digits) = blockMarginY (0-99 px)
  const packedMaxHeight = design.layout?.maxHeight ?? 0;
  const layoutStyleFromLayout: "cards" | "flush" | undefined =
    (packedMaxHeight % 10) === 1 ? "flush" : undefined;
  const blockMarginXFromLayout = Math.floor(packedMaxHeight / 100) % 100;
  const blockMarginYFromLayout = Math.floor(packedMaxHeight / 10000) % 100;

  return {
    blocks: design.blocks.map(transformBlockToFrontend),
    flowPreset:
      (design.flowPreset as "serene" | "parallax" | "stacked") ?? "serene",
    globalBackgroundType:
      (design.theme.background.type as "color" | "image" | "video") ?? "color",
    globalBackgroundAsset: design.theme.background.assetUrl ?? "",
    globalBackgroundColor: design.theme.background.color ?? "#f6f1e4",
    globalOverlay: design.theme.overlayOpacity ?? 0.25,
    accentColor: design.theme.accentColor ?? "#f97316",
    globalMusicUrl: design.theme.musicUrl ?? undefined,
    submitButtonColor: design.theme.submitButtonColor,
    submitButtonTextColor: design.theme.submitButtonTextColor,
    submitButtonLabel: design.theme.submitButtonLabel,
    globalFontFamily: design.theme.fontFamily ?? undefined,
    layoutStyle: (design.theme.layoutStyle as "cards" | "flush") ?? (design.layoutStyle as "cards" | "flush") ?? layoutStyleFromLayout ?? undefined,
    // Normalised so the retired "full" from old designs lands on the default
    // rather than reaching a renderer that no longer supports edge-to-edge.
    contentWidth: normalizeContentWidth(
      (design.theme.contentWidth as string | undefined) ??
        (design.contentWidth as string | undefined) ??
        contentWidthFromLayout
    ),
    blockMarginX: design.theme.blockMarginX ?? (blockMarginXFromLayout || undefined),
    blockMarginY: design.theme.blockMarginY ?? (blockMarginYFromLayout || undefined),
    eventGuid,           // Preserved so the guest page can fetch form fields
    version,             // Store backend-managed version for publish endpoint
    // Only a real number is carried; anything else reads as "no value" (= v3).
    ...(typeof (backendPayload as { designerVersion?: unknown }).designerVersion === "number"
      ? { designerVersion: (backendPayload as { designerVersion: number }).designerVersion }
      : {}),
    // Kept only when the API sent it: a number (live version) or null (never published).
    // Absent means an older API, which the designer treats as "unknown".
    ...("publishedVersion" in (backendPayload as object) &&
    (typeof (backendPayload as { publishedVersion?: unknown }).publishedVersion === "number" ||
      (backendPayload as { publishedVersion?: unknown }).publishedVersion === null)
      ? { publishedVersion: (backendPayload as unknown as { publishedVersion: number | null }).publishedVersion }
      : {}),
    isPublished,         // Surface server publish state for UI badge
    shareToken: shareToken ?? null,
    publicLink: null,    // Public link is generated client-side
    formFieldConfigs: design.formFieldConfigs,
    previewBackdropLabel: design.theme.previewBackdropLabel,
    // The backend only persists the label (its theme DTO has no image/color field),
    // so resolve it back to a renderable asset here. Without this the public guest
    // page reads previewBackdropImage/Color as undefined and renders a flat grey.
    ...(resolveBackdropLabel(design.theme.previewBackdropLabel) ?? {}),
  };
}

/**
 * The one rule for "can guests be shown this design": it has at least one block.
 * The public pages answer an empty design with "not found", so the designer must
 * never save or publish one, and its preview must show the same outcome.
 */
export function designHasBlocks(blocks: unknown): boolean {
  return Array.isArray(blocks) && blocks.length > 0;
}

/**
 * Validate if a design payload is complete
 */
export function validateDesignPayload(
  design: Partial<RsvpDesign>
): boolean {
  if (!designHasBlocks(design.blocks)) {
    return false;
  }

  if (!design.accentColor || !design.globalBackgroundColor) {
    return false;
  }

  return true;
}

/**
 * Create default design state (used for initialization)
 */
export function createDefaultDesign(eventTitle?: string): Partial<RsvpDesign> {
  const uid = () => Math.random().toString(36).slice(2, 9);

  return {
    blocks: [
      {
        id: uid(),
        type: "headline",
        title: "Welcome to our wedding",
        subtitle: eventTitle ?? "Save the date and RSVP below",
        align: "center",
        accent: "text-white",
        background: { images: [], overlay: 0.4 },
      },
      {
        id: uid(),
        type: "text",
        body: "Share your love story, travel tips, or invite message. Guests will scroll through each image-backed section just like an interactive invitation card.",
        width: "full",
        align: "left",
        muted: true,
        background: { images: [], overlay: 0.4 },
      },
      {
        id: uid(),
        type: "attendance",
        title: "Will you be attending?",
        subtitle: "Please let us know",
        background: { images: [], overlay: 0.4 },
      },
      {
        id: uid(),
        type: "guestDetails",
        title: "Your details",
        subtitle: "Tell us about yourself",
        showFields: { name: true, phone: true, pax: true, remarks: true },
        background: { images: [], overlay: 0.4 },
      },
    ],
    flowPreset: "serene",
    globalBackgroundType: "color",
    globalBackgroundAsset: "",
    globalBackgroundColor: "#f6f1e4",
    globalOverlay: 0.25,
    accentColor: "#f97316",
  };
}
