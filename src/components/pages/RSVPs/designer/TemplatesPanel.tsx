import type { ReactNode } from "react";
import { Check } from "@phosphor-icons/react";
import { RSVP_TEMPLATES, type RsvpTemplate } from "../../../../utils/rsvpTemplates";

interface Props {
  /** The template being tried on the canvas, if any. */
  tryingId: string | null;
  /** The template the design already matches, if any. */
  activeId: string | null;
  /** The host's own photo or video stays as the page background. */
  keepsPhoto: boolean;
  /** A small, real rendering of THIS design in the template's look. */
  renderThumb: (template: RsvpTemplate) => ReactNode;
  onTry: (template: RsvpTemplate) => void;
}

/** Picking a template only tries it on the canvas. The host accepts or cancels it there. */
export function TemplatesPanel({ tryingId, activeId, keepsPhoto, renderThumb, onTry }: Props) {
  return (
    <div data-testid="templates-panel" className="flex-1 overflow-y-auto p-4">
      <p className="text-xs leading-relaxed text-gray-500">
        Changes colours, font and background only. Your words, blocks, photos and questions stay as they are.
        {keepsPhoto && " Your own background stays too."}
      </p>
      <ul className="mt-4 grid grid-cols-2 gap-x-3 gap-y-4">
        {RSVP_TEMPLATES.map((t) => {
          const on = tryingId ? tryingId === t.id : activeId === t.id;
          return (
            <li key={t.id} className="relative">
              <div aria-hidden inert
                className={`relative h-44 overflow-hidden rounded-lg ring-1 ring-black/10 ${on ? "outline-2 outline-offset-2 outline-primary" : ""}`}>
                {renderThumb(t)}
              </div>
              {on && (
                <span aria-hidden className="absolute right-1.5 top-1.5 rounded-full bg-primary p-1 text-white"><Check size={11} weight="bold" /></span>
              )}
              <p className={`mt-2 text-[13px] font-semibold leading-tight ${on ? "text-primary" : "text-gray-800"}`}>{t.name}</p>
              <p className="mt-0.5 text-[11px] leading-snug text-gray-500">{t.mood}</p>
              {/* Covers the whole tile; the thumbnail underneath is not interactive. */}
              <button type="button" data-template-id={t.id} onClick={() => onTry(t)} aria-pressed={on}
                aria-label={`Try ${t.name}${activeId === t.id ? " (current look)" : ""}`}
                className="absolute inset-0 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary" />
            </li>
          );
        })}
      </ul>
    </div>
  );
}
