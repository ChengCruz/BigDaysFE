// Cover / Details / RSVP are places on the canvas, worked out from the blocks that
// are there. They are never stored, so moving between them cannot change a design.
import type { RsvpBlock } from "../../../../types/rsvpDesign";

export type StudioSection = "cover" | "details" | "rsvp";

export const STUDIO_SECTIONS: { key: StudioSection; label: string }[] = [
  { key: "cover", label: "Cover" },
  { key: "details", label: "Details" },
  { key: "rsvp", label: "RSVP" },
];

const isRsvpBlock = (b: RsvpBlock) =>
  b.type === "attendance" || b.type === "guestDetails" || b.type === "formField" ||
  (b.type === "cta" && (!b.href || b.href === "#"));

/** The opening block: the first headline above the RSVP form, else whatever comes first. */
function coverId(blocks: RsvpBlock[]): string | undefined {
  const firstRsvp = blocks.findIndex(isRsvpBlock);
  const above = firstRsvp === -1 ? blocks : blocks.slice(0, firstRsvp);
  return (above.find((b) => b.type === "headline") ?? above[0])?.id;
}

export function sectionOf(blocks: RsvpBlock[], blockId: string | null): StudioSection | null {
  const block = blocks.find((b) => b.id === blockId);
  if (!block) return null;
  if (isRsvpBlock(block)) return "rsvp";
  return block.id === coverId(blocks) ? "cover" : "details";
}

/** The block to jump to for a section, or undefined when the design has none. */
export function sectionTarget(blocks: RsvpBlock[], section: StudioSection): string | undefined {
  if (section === "cover") return coverId(blocks);
  if (section === "details") return blocks.find((b) => sectionOf(blocks, b.id) === "details")?.id;
  return (blocks.find((b) => b.type === "attendance" || b.type === "guestDetails") ?? blocks.find(isRsvpBlock))?.id;
}
