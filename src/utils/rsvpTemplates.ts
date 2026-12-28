// src/utils/rsvpTemplates.ts
// Studio templates: a LOOK, never content. Applying one only writes style fields
// that saved designs already have (page background, accent, font, button colours,
// backdrop), so nothing new has to be stored and old designs keep opening.
//
// It never touches: block text, order, ids or settings, the host's own photos,
// videos and music, the submit label, phone width, block spacing, questions,
// versions, publish state or replies.
//
// The guest page draws white text over any background PICTURE and dark text only
// on a light solid COLOUR (see RsvpFormRenderer). So a template with dark art uses
// it as the page background, and a light one uses a paper colour with its art as
// the backdrop around the card.

import type { RsvpBlock, RsvpDesign } from "../types/rsvpDesign";
import { BACKDROP_OPTIONS, DEFAULT_BACKDROP_COLOR } from "./rsvpBackdrops";

/** The style fields a template may write. */
export type RsvpLook = Pick<RsvpDesign,
  "globalBackgroundType" | "globalBackgroundAsset" | "globalBackgroundColor" | "globalOverlay" | "accentColor"
> & {
  submitButtonColor: string;
  submitButtonTextColor: string;
  globalFontFamily: string;
  previewBackdropColor: string;
  previewBackdropImage: string;
};

export type Lookable = RsvpLook & { blocks: RsvpBlock[] };

export interface RsvpTemplate {
  id: string;
  name: string;
  /** One short line about the look. */
  mood: string;
  /** Page colour; behind the art for a picture template. */
  paper: string;
  accent: string;
  /** Text on accent-coloured buttons. */
  onAccent: string;
  /** Used instead of `accent` when the host's own (darkened) photo stays as the background. */
  photoAccent: string;
  font: string;
  /** BACKDROP_OPTIONS label: the art this template is built on. */
  art: string;
  /** Set when the art is also the page background: how much to darken it for white text. */
  artOverlay?: number;
}

const PLAYFAIR = "'Playfair Display', serif";
const CORMORANT = "'Cormorant Garamond', serif";
const LATO = "'Lato', sans-serif";
const RALEWAY = "'Raleway', sans-serif";
const INK = "#2e1d20";

export const RSVP_TEMPLATES: RsvpTemplate[] = [
  { id: "garden-vows",  name: "Garden vows",  mood: "Cream paper, green stems",  paper: "#fffaf3", accent: "#924d34", onAccent: "#ffffff", photoAccent: "#f0c3a4", font: CORMORANT, art: "Garden" },
  { id: "midnight",     name: "Midnight",     mood: "Night sky, soft gold",      paper: "#141d3c", accent: "#f5d28e", onAccent: INK,       photoAccent: "#f5d28e", font: PLAYFAIR,  art: "Celestial Midnight", artOverlay: 0.2 },
  { id: "blush-silk",   name: "Blush silk",   mood: "Rose tint, flowing silk",   paper: "#fdf1f2", accent: "#a64260", onAccent: "#ffffff", photoAccent: "#f6bccb", font: PLAYFAIR,  art: "Blush Ribbons" },
  { id: "emerald",      name: "Emerald",      mood: "Deep green, moonlight",     paper: "#0f3329", accent: "#ffe09a", onAccent: INK,       photoAccent: "#ffe09a", font: CORMORANT, art: "Celestial Emerald", artOverlay: 0.2 },
  { id: "olive-grove",  name: "Olive grove",  mood: "Sage paper, eucalyptus",    paper: "#f3f6ee", accent: "#436e59", onAccent: "#ffffff", photoAccent: "#bfdcc6", font: LATO,      art: "Eucalyptus" },
  { id: "golden-coast", name: "Golden coast", mood: "Dusk light over the sea",   paper: "#fff3e6", accent: "#a04a26", onAccent: "#ffffff", photoAccent: "#ffd9a8", font: RALEWAY,   art: "Golden Hour Coast" },
  { id: "blue-folds",   name: "Blue folds",   mood: "Pale blue, clean lines",    paper: "#eef3fa", accent: "#3c5e92", onAccent: "#ffffff", photoAccent: "#bcd2f3", font: RALEWAY,   art: "Dusty Blue Ribbons" },
  { id: "plum-skies",   name: "Plum skies",   mood: "Starry plum, warm glow",    paper: "#2a1638", accent: "#ffdaa4", onAccent: INK,       photoAccent: "#ffdaa4", font: PLAYFAIR,  art: "Celestial Plum", artOverlay: 0.2 },
];

const artFor = (label: string) => BACKDROP_OPTIONS.find((o) => o.label === label);

/** Small version of the template's art, for the picker. */
export const templateArtThumb = (t: RsvpTemplate): string => artFor(t.art)?.thumb ?? "";

/** The host's own picture or video (anything that is not our bundled art). */
export function isOwnBackground(asset: string | undefined | null): boolean {
  return !!asset && !BACKDROP_OPTIONS.some((o) => o.value !== "" && o.value === asset);
}

/** True when the host's own photo or video is showing, so a template leaves it in place. */
export const keepsOwnBackground = (d: Pick<RsvpLook, "globalBackgroundType" | "globalBackgroundAsset">): boolean =>
  d.globalBackgroundType !== "color" && isOwnBackground(d.globalBackgroundAsset);

/** The same design in the template's look. Pure: nothing is written until the host accepts it. */
export function applyTemplateLook(d: Lookable, t: RsvpTemplate): Lookable {
  const art = artFor(t.art)?.value ?? "";
  const keep = keepsOwnBackground(d);
  const accent = keep ? t.photoAccent : t.accent;
  const onAccent = keep ? INK : t.onAccent;

  let background: Pick<RsvpLook, "globalBackgroundType" | "globalBackgroundAsset" | "globalBackgroundColor" | "globalOverlay">;
  if (keep) {
    background = {
      globalBackgroundType: d.globalBackgroundType, globalBackgroundAsset: d.globalBackgroundAsset,
      globalBackgroundColor: d.globalBackgroundColor, globalOverlay: d.globalOverlay,
    };
  } else if (t.artOverlay !== undefined && art && !isOwnBackground(d.globalBackgroundAsset)) {
    background = { globalBackgroundType: "image", globalBackgroundAsset: art, globalBackgroundColor: t.paper, globalOverlay: t.artOverlay };
  } else {
    // An upload the host has switched off (colour mode) stays attached, unused.
    // Overlay 0: guests see it on plain colours too, and it would grey the paper.
    background = {
      globalBackgroundType: "color", globalBackgroundColor: t.paper, globalOverlay: 0,
      globalBackgroundAsset: isOwnBackground(d.globalBackgroundAsset) ? d.globalBackgroundAsset : "",
    };
  }

  return {
    ...background,
    accentColor: accent,
    submitButtonColor: accent,
    submitButtonTextColor: onAccent,
    globalFontFamily: t.font,
    previewBackdropImage: art,
    previewBackdropColor: DEFAULT_BACKDROP_COLOR,
    // Buttons carry their own colours, so they follow; everything else is the same object.
    blocks: d.blocks.map((b) => (b.type === "cta" ? { ...b, ctaColor: accent, ctaTextColor: onAccent } : b)),
  };
}

/** True when the design already looks exactly like this template. */
export function isTemplateActive(d: Lookable, t: RsvpTemplate): boolean {
  const { blocks, ...look } = applyTemplateLook(d, t);
  return (Object.keys(look) as (keyof typeof look)[]).every((k) => d[k] === look[k]) &&
    blocks.every((b, i) => {
      const now = d.blocks[i];
      return b.type !== "cta" || (now?.type === "cta" && now.ctaColor === b.ctaColor && now.ctaTextColor === b.ctaTextColor);
    });
}
