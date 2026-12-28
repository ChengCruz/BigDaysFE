// src/components/pages/CheckIn/CoupleBigDayPage.tsx
//
// Couple-mode Big Day. Same route (/app/checkin) and the same scanner; what
// changes is that the page follows the calendar. Before the day it opens on
// "Get ready" (the checklist and the things worth sorting early); on the day,
// and afterwards, it opens on check-in. Either tab is always one tap away, and
// `?view=ready|checkin` pins one so a link or a refresh lands where it should.
//
// `coupleSections.ts` maps BOTH /app/checkin and /app/crew to the Big Day tab,
// and the helpers row below is the ONLY path to /app/crew in couple mode, so it
// sits above both tabs. If you rework this page, keep one.
//
// The scanner itself is `CheckInPage`, untouched and shared with planner mode
// and with the crew role. It unmounts when "Get ready" is showing, which also
// turns the camera off.

import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import {
  ChevronRightIcon,
  IdentificationIcon,
  PrinterIcon,
  SparklesIcon,
  TableIcon,
} from "@heroicons/react/solid";

import CheckInPage from "./CheckInPage";
import { ChecklistPanel } from "../../molecules/ChecklistPanel";
import { PracticeCheckInModal } from "../../molecules/PracticeCheckInModal";
import { useEventContext } from "../../../context/EventContext";
import { useCrewListApi } from "../../../api/hooks/useCrewApi";
import { daysUntilEvent, countdownLabel, formatEventDate } from "../../../utils/eventUtils";
import { isDemoActive } from "../../../demo";

type View = "ready" | "checkin";

const rowClass =
  "flex w-full items-center gap-3 rounded-2xl border border-primary/10 bg-white px-4 py-3.5 text-left outline-none transition-colors hover:border-primary/25 hover:bg-primary/5 focus-visible:ring-2 focus-visible:ring-button/50";

function RowBody({
  Icon,
  title,
  detail,
}: {
  Icon: React.FC<React.SVGProps<SVGSVGElement>>;
  title: string;
  detail: string;
}) {
  return (
    <>
      <span className="grid h-10 w-10 flex-shrink-0 place-items-center rounded-xl bg-sect-bigday/12 text-sect-bigday">
        <Icon className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold text-text">{title}</span>
        <span className="block text-[12.5px] text-text/65">{detail}</span>
      </span>
    </>
  );
}

export default function CoupleBigDayPage() {
  const { eventId, event } = useEventContext()!;
  const { data: crew = [], isLoading } = useCrewListApi(eventId);
  const [params, setParams] = useSearchParams();
  const [practiceOpen, setPracticeOpen] = useState(false);

  // CheckInPage owns the "no event yet" state.
  if (!eventId) return <CheckInPage />;

  const demo = isDemoActive();
  const days = daysUntilEvent(event?.date);
  // The demo is there to show the scanner, so it does not follow the calendar.
  const byDate: View = !demo && days !== null && days > 0 ? "ready" : "checkin";
  const asked = params.get("view");
  const view: View = asked === "ready" || asked === "checkin" ? asked : byDate;

  const show = (next: View) =>
    setParams(
      (p) => {
        p.set("view", next);
        return p;
      },
      { replace: true }
    );

  const active = crew.filter((c) => c.isActive).length;
  // Three states, because "0 helpers" and "3 helpers, all switched off" are
  // different problems on the morning of the wedding.
  const summary = isLoading
    ? "Checking who's helping…"
    : active > 0
      ? `${active} ${active === 1 ? "person" : "people"} can scan guests in on the day`
      : crew.length > 0
        ? "Everyone you added is switched off right now"
        : "No one yet, so you'll be checking guests in on your own";

  const when =
    days === null
      ? "Add a date and this page will follow the calendar."
      : days > 0
        ? `${formatEventDate(event?.date)} · ${countdownLabel(event?.date, event?.time)}`
        : days === 0
          ? "It’s today. Everything you need is here."
          : `${formatEventDate(event?.date)} · Everything stays here to look back on`;

  const tabs: { key: View; label: string }[] = [
    { key: "ready", label: "Get ready" },
    { key: "checkin", label: days !== null && days < 0 ? "Attendance" : "Check-in" },
  ];

  return (
    <>
      <div className="mx-auto flex max-w-5xl flex-col gap-4 sm:px-4">
        <div>
          <h2 className="font-display text-3xl font-semibold text-text">Big Day</h2>
          <p className="mt-1 text-sm text-text/65">{when}</p>
        </div>

        <Link to="/app/crew" className={rowClass}>
          <RowBody Icon={IdentificationIcon} title="Your helpers" detail={summary} />
          <span className="flex-shrink-0 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-button">
            {isLoading ? "…" : crew.length > 0 ? "Manage" : "Add helpers"}
          </span>
          <ChevronRightIcon className="h-4 w-4 flex-shrink-0 text-text/30" />
        </Link>

        <div
          role="group"
          aria-label="Big Day view"
          className="flex gap-1 rounded-full border border-primary/15 bg-white p-1"
        >
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              aria-pressed={view === t.key}
              onClick={() => show(t.key)}
              className={`flex-1 rounded-full px-3 py-2.5 text-[13px] font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-button/50 ${
                view === t.key ? "bg-sect-bigday/15 text-text" : "text-text/65 hover:text-text"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {view === "ready" && (
          <div className="grid gap-4 md:grid-cols-2 md:items-start">
            <ChecklistPanel eventId={eventId} />
            <section aria-labelledby="before-the-day" className="flex flex-col gap-3">
              <h2 id="before-the-day" className="font-display text-xl text-text">
                Before the day
              </h2>
              {!demo && (
                <button type="button" className={rowClass} onClick={() => setPracticeOpen(true)}>
                  <RowBody
                    Icon={SparklesIcon}
                    title="Practise checking in"
                    detail="Try it with pretend guests. Nothing is saved."
                  />
                  <ChevronRightIcon className="h-4 w-4 flex-shrink-0 text-text/30" />
                </button>
              )}
              <Link to="/app/guests/print" className={rowClass}>
                <RowBody
                  Icon={PrinterIcon}
                  title="Print the check-in sheet"
                  detail="A paper copy, in case the signal drops."
                />
                <ChevronRightIcon className="h-4 w-4 flex-shrink-0 text-text/30" />
              </Link>
              <Link to="/app/tables/floorplan" className={rowClass}>
                <RowBody
                  Icon={TableIcon}
                  title="Look over the floor plan"
                  detail="Check where each table goes."
                />
                <ChevronRightIcon className="h-4 w-4 flex-shrink-0 text-text/30" />
              </Link>
            </section>
          </div>
        )}
      </div>

      {view === "checkin" && <CheckInPage />}
      <PracticeCheckInModal isOpen={practiceOpen} onClose={() => setPracticeOpen(false)} />
    </>
  );
}
