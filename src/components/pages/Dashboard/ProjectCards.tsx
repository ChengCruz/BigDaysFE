// src/components/pages/Dashboard/ProjectCards.tsx
//
// Couple Home's two "Your designs" cards: the invitation and the seating plan.
// Each is a doorway to the real feature, drawn from the event's own data. The
// artwork is decorative (aria-hidden); every fact it hints at is in the caption.

import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { ArrowRightIcon, ExternalLinkIcon } from "@heroicons/react/solid";

import { DemoGate, isDemoActive } from "../../../demo";
import { useSeatingSummary } from "../../../api/hooks/useSeatingSummary";
import type { LoadedRsvpDesign } from "../../../api/hooks/useRsvpDesignApi";
import type { SeatingSummary, TableLoad } from "../../../utils/seatingSummary";
import { formatEventDate } from "../../../utils/eventUtils";

const cardClass =
  "group flex h-full w-full flex-col overflow-hidden rounded-2xl border border-primary/10 bg-white text-left shadow-sm outline-none transition hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-md focus-visible:ring-2 focus-visible:ring-button/50 motion-reduce:transition-none motion-reduce:hover:translate-y-0";

const artClass = "relative h-36 overflow-hidden sm:h-48";

function Caption({ title, children, external }: { title: string; children: ReactNode; external?: boolean }) {
  const Icon = external ? ExternalLinkIcon : ArrowRightIcon;
  return (
    <span className="flex flex-1 items-center justify-between gap-2 p-3 sm:p-4">
      <span className="min-w-0">
        <span className="block text-[15px] font-bold text-text">{title}</span>
        <span className="mt-0.5 block text-[12.5px] text-text/65">{children}</span>
      </span>
      <Icon className="hidden h-4 w-4 flex-shrink-0 text-button sm:block" />
    </span>
  );
}

// ─── Invitation ──────────────────────────────────────────────────────────────

/** `undefined` = still loading, `null` = the server confirmed there is none. */
export type InvitationDesign = LoadedRsvpDesign | null | undefined;

function invitationStatus(design: InvitationDesign, failed: boolean): string {
  if (failed) return "Couldn’t check its status";
  if (design === undefined) return "Checking…";
  if (design === null) return "Not started · Create it";
  if (design.isPublished === true) return "Published · Edit design";
  if (design.isPublished === false) return "Draft · Keep editing";
  return "Edit design";
}

export function InvitationCard({
  title,
  date,
  design,
  failed,
}: {
  title: string;
  date?: string | null;
  design: InvitationDesign;
  failed: boolean;
}) {
  const demo = isDemoActive();
  const [gate, setGate] = useState(false);

  // The couple's own background, so the card looks like their invitation. The
  // host palette (Rose/Slate) never restyles it.
  const paper: React.CSSProperties =
    design && design.globalBackgroundType === "image" && design.globalBackgroundAsset
      ? { backgroundImage: `url("${design.globalBackgroundAsset.replace(/["\\\n]/g, encodeURIComponent)}")` }
      : design
        ? { backgroundColor: design.globalBackgroundColor }
        : {};

  const body = (
    <>
      <span aria-hidden="true" className={`${artClass} block bg-primary/12`}>
        <span className="absolute left-1/2 top-4 h-[116px] w-[86px] -translate-x-[30%] rotate-12 border-[3px] border-white bg-secondary/25 shadow-md sm:h-[160px] sm:w-[118px]" />
        <span
          style={paper}
          className="absolute left-1/2 top-4 grid h-[116px] w-[86px] -translate-x-1/2 -rotate-6 place-items-center border-[3px] border-white bg-accent bg-cover bg-center p-1.5 shadow-md sm:h-[160px] sm:w-[118px]"
        >
          <span className="max-h-full w-full overflow-hidden rounded bg-white/85 px-1 py-1.5 text-center">
            <span className="line-clamp-3 break-words font-display text-[11px] italic leading-tight text-text sm:text-sm">
              {title}
            </span>
            {date && (
              <span className="mt-1 block text-[8px] tracking-wide text-text/75 sm:text-[9px]">
                {formatEventDate(date)}
              </span>
            )}
          </span>
        </span>
      </span>
      <Caption title="Wedding invite" external={!demo}>
        {demo ? "Free account needed" : invitationStatus(design, failed)}
      </Caption>
    </>
  );

  // A new tab has its own sessionStorage and could not carry the demo, so the
  // demo asks for an account here instead, as the guests page does.
  if (demo)
    return (
      <>
        <button type="button" className={cardClass} onClick={() => setGate(true)}>
          {body}
        </button>
        <DemoGate
          isOpen={gate}
          onClose={() => setGate(false)}
          action="design your invite"
          reason="The invite designer opens in its own tab and publishes a link guests can reply to, so it needs an account to publish from."
          source="design_invite_home"
        />
      </>
    );

  return (
    <a href="/app/rsvps/designer" target="_blank" rel="noopener noreferrer" className={cardClass}>
      {body}
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

// ─── Seating ─────────────────────────────────────────────────────────────────

const MAX_TABLES = 6;
const MAX_DOTS = 12;

/** One table drawn from above: filled dots are taken seats, hollow ones free. */
function TableTop({ table, index }: { table: TableLoad; index: number }) {
  const seats = Math.max(table.capacity, table.taken);
  const dots = Math.min(seats, MAX_DOTS);
  // Past MAX_DOTS the ring is a proportion rather than one dot per seat.
  const filled = seats > 0 ? Math.round((table.taken / seats) * dots) : 0;
  return (
    <span className="relative mx-auto grid h-12 w-12 place-items-center sm:h-16 sm:w-16">
      {Array.from({ length: dots }, (_, k) => {
        const angle = (k / dots) * 2 * Math.PI - Math.PI / 2;
        return (
          <span
            key={k}
            style={{ left: `${50 + 46 * Math.cos(angle)}%`, top: `${50 + 46 * Math.sin(angle)}%` }}
            className={`absolute h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full sm:h-2 sm:w-2 ${
              k >= filled ? "border border-text/30 bg-white" : table.over ? "bg-red-600" : "bg-button"
            }`}
          />
        );
      })}
      <span
        className={`grid h-7 w-7 place-items-center rounded-full border text-[11px] font-semibold sm:h-10 sm:w-10 sm:text-sm ${
          table.over ? "border-red-600 bg-red-600 text-white" : "border-secondary bg-white text-text"
        }`}
      >
        {index + 1}
      </span>
    </span>
  );
}

function seatingCaption(s: SeatingSummary): string {
  if (s.tables.length === 0) return "No tables yet · Add one";
  const tables = `${s.tables.length} ${s.tables.length === 1 ? "table" : "tables"}`;
  return `${tables} · ${s.seatedPax} of ${s.capacity} seats taken`;
}

export function SeatingCard({ eventId }: { eventId: string }) {
  const { summary, isError, refetch } = useSeatingSummary(eventId);
  // Keep each table's own number, but make sure an overfull one is always drawn.
  const drawn = (summary?.tables ?? [])
    .map((table, index) => ({ table, index }))
    .sort((a, b) => Number(b.table.over) - Number(a.table.over) || a.index - b.index)
    .slice(0, MAX_TABLES)
    .sort((a, b) => a.index - b.index);
  const hidden = (summary?.tables.length ?? 0) - drawn.length;
  const over = summary?.overCapacity.length ?? 0;

  return (
    <div className="flex h-full flex-col">
      <Link to="/app/tables/v3" className={cardClass}>
        <span
          aria-hidden="true"
          className={`${artClass} grid place-items-center bg-accent/50 bg-[radial-gradient(var(--color-gray-300)_1px,transparent_1px)] bg-[length:14px_14px] p-3`}
        >
          {drawn.length > 0 ? (
            <span
              className={`grid w-full gap-x-2 gap-y-3 ${
                drawn.length > 4 ? "grid-cols-3" : drawn.length > 1 ? "grid-cols-2" : "grid-cols-1"
              }`}
            >
              {drawn.map(({ table, index }) => (
                <TableTop key={table.id} table={table} index={index} />
              ))}
            </span>
          ) : (
            <span className="h-16 w-16 rounded-full border-2 border-dashed border-text/25 bg-white/60" />
          )}
          {hidden > 0 && (
            <span className="absolute bottom-2 right-2 rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-text/70">
              +{hidden}
            </span>
          )}
        </span>
        <Caption title="Seating plan">
          {summary ? seatingCaption(summary) : isError ? "Couldn’t load your seating" : "Loading…"}
          {over > 0 && (
            <span className="block font-semibold text-red-700">
              {over} {over === 1 ? "table" : "tables"} over capacity
            </span>
          )}
        </Caption>
      </Link>
      {isError && (
        <button
          type="button"
          onClick={refetch}
          className="mt-2 self-start text-xs font-semibold text-button hover:underline"
        >
          Reload seating
        </button>
      )}
    </div>
  );
}
