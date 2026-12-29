// designer/CoverInspector.tsx
// The parts of the block editor that only the cover (the opening headline) shows.
// Media editing stays in BlockEditor. Nothing here adds a field to the design.
import { useId } from "react";
import { Palette, TextAlignCenter, TextAlignLeft, TextAlignRight } from "@phosphor-icons/react";
import type { RsvpBlock } from "../../../../types/rsvpDesign";

type Headline = Extract<RsvpBlock, { type: "headline" }>;

const ALIGNMENTS = [
  { value: "left", label: "Left", icon: TextAlignLeft },
  { value: "center", label: "Center", icon: TextAlignCenter },
  { value: "right", label: "Right", icon: TextAlignRight },
] as const;

const labelCls = "text-xs font-medium text-gray-600";

export function CoverHeading({ onRemove }: { onRemove: () => void }) {
  return (
    <div className="flex items-center justify-between px-5 pt-4">
      <h2 className="font-[Georgia,serif] text-[22px] leading-tight tracking-tight text-gray-900">Cover</h2>
      <button type="button" onClick={onRemove}
        className="rounded-md px-2 py-1.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-50">
        Remove
      </button>
    </div>
  );
}

export function CoverFields({ block, inputCls, onChange }: {
  block: Headline;
  inputCls: string;
  onChange: (patch: Partial<Headline>) => void;
}) {
  const id = useId();
  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <label htmlFor={`${id}-title`} className={labelCls}>Title</label>
        <textarea id={`${id}-title`} rows={2} value={block.title} placeholder="Welcome to our wedding"
          onChange={(e) => onChange({ title: e.target.value })} className={`${inputCls} resize-y`} />
      </div>
      <div className="space-y-1.5">
        <label htmlFor={`${id}-message`} className={labelCls}>Invitation message</label>
        <textarea id={`${id}-message`} rows={3} value={block.subtitle ?? ""} placeholder="We invite you to celebrate our wedding"
          onChange={(e) => onChange({ subtitle: e.target.value })} className={`${inputCls} resize-y`} />
      </div>
      {/* Radios, not buttons: the editor's Delete shortcut leaves inputs alone. */}
      <fieldset>
        <legend className={`mb-1.5 ${labelCls}`}>Alignment</legend>
        <div className="flex gap-1 rounded-lg border border-gray-200 p-1">
          {ALIGNMENTS.map(({ value, label, icon: AlignIcon }) => (
            <label key={value} title={label}
              className={`relative flex h-9 flex-1 cursor-pointer items-center justify-center rounded-md transition focus-within:ring-2 focus-within:ring-primary/40 ${block.align === value ? "bg-primary/10 text-primary" : "text-gray-500 hover:bg-gray-100"}`}>
              <input type="radio" name={`${id}-align`} value={value} aria-label={label} checked={block.align === value}
                onChange={() => onChange({ align: value })} className="sr-only" />
              <AlignIcon size={18} aria-hidden />
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}

/** The accent colour belongs to the whole invitation, so the cover only links to it. */
export function CoverColours({ accentColor, onOpenStyles }: { accentColor: string; onOpenStyles: () => void }) {
  return (
    <div className="space-y-3 border-t border-gray-100 pt-5">
      <h3 className="text-sm font-semibold text-gray-900">Accent colour</h3>
      <button type="button" onClick={onOpenStyles}
        className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg border border-gray-200 px-3 py-2 text-left text-xs font-semibold text-gray-700 transition hover:border-primary hover:text-primary">
        <span aria-hidden className="h-5 w-5 shrink-0 rounded-full border border-black/10" style={{ background: accentColor }} />
        <span className="flex-1">Edit in Styles</span>
        <Palette size={18} aria-hidden />
      </button>
      <p className="text-xs text-gray-500">This colour is shared by the whole invitation.</p>
    </div>
  );
}
