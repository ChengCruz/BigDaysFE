// Shared pieces of the Studio look for the working pages (Guests, RSVPs, Check-in, Crew, Checklist).
// Styles are in studio.css. Use the st- classes directly for anything not wrapped here.
import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { XIcon } from "@heroicons/react/solid";

export type StudioTone = "primary" | "soft" | "plain" | "link" | "danger";

/** Class string for a Studio button. Use it on <a> and <Link>. */
export function stBtn(tone?: StudioTone, extra = ""): string {
  return `st-btn ${tone ? `st-btn-${tone}` : ""} ${extra}`.trim();
}

export function StudioButton({ tone, className = "", type = "button", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: StudioTone }) {
  return <button type={type} className={stBtn(tone, className)} {...rest} />;
}

export function StudioPage({ title, sub, actions, children, className = "" }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={`studio st-page ${className}`}>
      <div>
        <div className="st-between">
          <h1 className="st-h1">{title}</h1>
          {actions && <div className="st-tools">{actions}</div>}
        </div>
        {sub && <div className="st-sub mt-1.5">{sub}</div>}
      </div>
      {children}
    </div>
  );
}

/** One figure per column. `unit` is the small second line, e.g. "94 pax". */
export function StudioMetrics({ items }: { items: { value: ReactNode; label: string; unit?: string }[] }) {
  return (
    <div className="st-panel st-metrics">
      {items.map((m) => (
        <div key={m.label}>
          <b>{m.value}</b>
          <span>{m.label}</span>
          {m.unit && <small>{m.unit}</small>}
        </div>
      ))}
    </div>
  );
}

export function StudioTag({ tone, children }: { tone?: "warn" | "quiet"; children: ReactNode }) {
  return <span className={`st-tag ${tone ? `st-tag-${tone}` : ""}`}>{children}</span>;
}

/** Pick one. `look="chips"` is for filters, `"big"` for the Scan / Search switch. */
export function StudioChoice<T extends string>({ label, options, value, onChange, look = "seg" }: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  look?: "seg" | "big" | "chips";
}) {
  return (
    <div role="group" aria-label={label} className={look === "chips" ? "st-chips" : `st-seg ${look === "big" ? "st-seg-big" : ""}`}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function StudioEmpty({ title, text, children }: { title: string; text?: ReactNode; children?: ReactNode }) {
  return (
    <div className="st-panel st-empty">
      <h2 className="st-h2">{title}</h2>
      {text && <p>{text}</p>}
      {children}
    </div>
  );
}

/** A list row that opens in place. Put several inside one .st-panel. */
export function StudioExpandRow({ open, onToggle, summary, children }: { open: boolean; onToggle: () => void; summary: ReactNode; children: ReactNode }) {
  const id = useId();
  return (
    <div className="st-line">
      <button type="button" className="st-expand" aria-expanded={open} aria-controls={open ? id : undefined} onClick={onToggle}>
        {summary}
        <span aria-hidden="true">{open ? "−" : "+"}</span>
      </button>
      {open && <div id={id} className="st-detail">{children}</div>}
    </div>
  );
}

/**
 * Native modal dialog: keeps focus inside, closes on Escape and gives focus back. Render it only while open.
 * `backdropCloses` is for menus. Leave it off for forms, where a stray click would lose what was typed.
 */
export function StudioDialog({ title, onClose, busy = false, backdropCloses = false, children }: { title: string; onClose: () => void; busy?: boolean; backdropCloses?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    // Read here and not during render: when one dialog replaces another, the first has given focus back by now.
    const opener = document.activeElement;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      dialog?.close();
      // React has already removed the dialog here, so the browser cannot give focus back itself.
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="studio st-dialog"
      aria-labelledby={titleId}
      onCancel={(e) => { e.preventDefault(); if (!busy) onClose(); }}
      onClose={(e) => {
        // A second Escape closes the dialog natively, whatever onCancel said. Keep the page in step with it.
        const dialog = e.currentTarget;
        if (dialog.open || !dialog.isConnected) return;
        if (busy) dialog.showModal();
        else onClose();
      }}
      onClick={(e) => {
        if (!backdropCloses || busy || e.target !== e.currentTarget) return;
        const box = e.currentTarget.getBoundingClientRect();
        if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) onClose();
      }}
    >
      <div className="st-between mb-4" style={{ flexWrap: "nowrap" }}>
        <h2 id={titleId} className="st-h2">{title}</h2>
        <StudioButton className="st-btn-icon" aria-label="Close" disabled={busy} onClick={onClose}><XIcon className="h-4 w-4" /></StudioButton>
      </div>
      {children}
    </dialog>
  );
}
