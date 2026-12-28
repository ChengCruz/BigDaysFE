import { useEffect, useRef, useState } from "react";
import type { RsvpDesign } from "../../../../types/rsvpDesign";
import type { FormFieldConfig } from "../../../../api/hooks/useFormFieldsApi";
import RsvpFormRenderer from "../../Public/RSVPPublic/RsvpFormRenderer";
import { designHasBlocks } from "../../../../utils/rsvpDesignMapper";
import {
  CONTENT_WIDTHS,
  CONTENT_WIDTH_ORDER,
  normalizeContentWidth,
  type ContentWidthKey,
} from "../../../../utils/rsvpContentWidths";

type Width = ContentWidthKey | "full";

interface Props {
  /** The CURRENT, possibly unsaved editor state. */
  design: RsvpDesign;
  /** Active questions of the current event (the same list guests are asked). */
  formFields: FormFieldConfig[];
  eventId: string;
  eventDate?: string;
  eventTime?: string;
  eventLocation?: string;
  /** The design has no RSVP section, so guests get the automatic form shown below. */
  autoRsvpForm?: boolean;
  /** Puts the starter blocks back into the editor (empty design only). */
  onRestoreStarter?: () => void;
  /** The next step once it looks right: save and publish this design. Omitted while that is not possible. */
  onPublish?: () => void;
  /** Replaces the usual note, when what is shown is not the design itself. */
  note?: string;
  onClose: () => void;
}

/**
 * "Preview as guest": the real guest form in preview mode. The host can pick
 * attendance, fill questions, trigger validation and see both outcomes. Nothing
 * is sent, saved or tracked: RsvpFormRenderer's preview mode has no submit,
 * captcha or analytics, and this modal calls no API of its own.
 */
export function GuestPreviewModal({ design, formFields, eventId, eventDate, eventTime, eventLocation, autoRsvpForm, onRestoreStarter, onPublish, note, onClose }: Props) {
  const [width, setWidth] = useState<Width>(normalizeContentWidth(design.contentWidth));
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const isEmpty = !designHasBlocks(design.blocks);
  const shown: RsvpDesign = { ...design, contentWidth: width === "full" ? "wide" : width };

  return (
    <div role="dialog" aria-modal="true" aria-label="Preview as guest" data-testid="guest-preview"
      className="fixed inset-0 z-[100] flex flex-col bg-slate-900/80">
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 bg-white px-4 py-2 shadow">
        <p className="text-sm font-semibold text-gray-800">Preview as guest</p>
        <div className="flex items-center gap-1" role="group" aria-label="Preview width">
          {CONTENT_WIDTH_ORDER.map((key) => (
            <button key={key} type="button" onClick={() => setWidth(key)} aria-pressed={width === key}
              className={`rounded-md px-2 py-1 text-xs font-medium ${width === key ? "bg-primary/10 text-primary" : "text-gray-500 hover:bg-gray-100"}`}>
              {CONTENT_WIDTHS[key].px}
            </button>
          ))}
          <button type="button" onClick={() => setWidth("full")} aria-pressed={width === "full"}
            className={`rounded-md px-2 py-1 text-xs font-medium ${width === "full" ? "bg-primary/10 text-primary" : "text-gray-500 hover:bg-gray-100"}`}>
            Full width
          </button>
        </div>
        <p data-testid="guest-preview-note" className="min-w-0 flex-1 basis-64 text-xs text-gray-500">
          {note ?? "Questions are live: guests always see your current questions. Design changes reach guests when you publish."}
        </p>
        <button ref={closeRef} type="button" onClick={onClose}
          className="rounded-md border border-gray-300 px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50">
          Close preview
        </button>
        {onPublish && !isEmpty && (
          <button type="button" onClick={onPublish}
            className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary/90">
            Publish & Share
          </button>
        )}
      </div>
      {autoRsvpForm && !isEmpty && (
        <p data-testid="guest-preview-auto-rsvp" role="status" className="shrink-0 bg-amber-100 px-4 py-2 text-xs text-amber-900">
          This design has no RSVP section. Guests still get an automatic form (name, phone, number of guests,
          remarks and every active question), exactly as shown here. Add an RSVP section to choose where it goes.
        </p>
      )}
      <div className={`min-h-0 flex-1 overflow-y-auto overflow-x-hidden ${width === "full" ? "guest-preview-full" : ""}`}>
        {width === "full" && (
          <style>{`.guest-preview-full [data-testid="rsvp-card"]{max-width:none !important;border-radius:0 !important}`}</style>
        )}
        {isEmpty ? (
          <div data-testid="guest-preview-empty" role="status" className="mx-auto mt-16 max-w-md rounded-2xl bg-white p-6 text-center shadow-lg">
            <p className="text-base font-semibold text-gray-900">Nothing to show</p>
            <p className="mt-2 text-sm text-gray-600">
              This invitation has no blocks. Guests would see “Invitation not found”, so it can’t be saved or published yet.
            </p>
            {onRestoreStarter && (
              <button type="button" data-testid="guest-preview-restore" onClick={() => { onRestoreStarter(); }}
                className="mt-4 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary/90">
                Add the RSVP form back
              </button>
            )}
          </div>
        ) : (
        <RsvpFormRenderer
          mode="preview"
          design={shown}
          formFields={formFields}
          eventId={eventId}
          eventDate={eventDate}
          eventTime={eventTime}
          eventLocation={eventLocation}
        />
        )}
      </div>
    </div>
  );
}
