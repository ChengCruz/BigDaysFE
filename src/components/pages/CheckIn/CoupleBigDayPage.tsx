// src/components/pages/CheckIn/CoupleBigDayPage.tsx
//
// Couple-mode Big Day. Same route (/app/checkin) and the same scanner; what
// changes is that the page follows the calendar. Before the day it opens on the
// preparation view (checklist and the things worth sorting early); on the day,
// and afterwards, it opens on check-in. `?view=ready|checkin` pins one so a link
// or a refresh lands where it should.
//
// `coupleSections.ts` maps BOTH /app/checkin and /app/crew to the Big Day tab,
// and this page is the ONLY path to /app/crew in couple mode: "Manage helpers"
// in the preparation view and "Helpers" in the check-in Menu. Keep both.
//
// The scanner itself is `CheckInPage`, shared with planner mode
// and with the crew role. It unmounts when preparation is showing, which also
// turns the camera off.

import { useState } from "react";
import { Link, useSearchParams } from "react-router";

import CheckInPage from "./CheckInPage";
import { ChecklistPanel } from "../../molecules/ChecklistPanel";
import { StudioButton, StudioDialog, stBtn } from "../../studio/Studio";
import { useEventContext } from "../../../context/EventContext";
import { useCrewListApi } from "../../../api/hooks/useCrewApi";
import { useGuestsApi } from "../../../api/hooks/useGuestsApi";
import { useQrListApi } from "../../../api/hooks/useQrApi";
import { daysUntilEvent, countdownLabel, formatEventDate } from "../../../utils/eventUtils";
import { isDemoActive } from "../../../demo";

type View = "ready" | "checkin";

export default function CoupleBigDayPage() {
  const { eventId, event } = useEventContext()!;
  const { data: crew = [], isLoading } = useCrewListApi(eventId ?? "");
  const [params, setParams] = useSearchParams();
  const [menuOpen, setMenuOpen] = useState(false);

  const demo = isDemoActive();
  const days = daysUntilEvent(event?.date);
  // The demo is there to show the scanner, so it does not follow the calendar.
  const byDate: View = !demo && days !== null && days > 0 ? "ready" : "checkin";
  const asked = params.get("view");
  const view: View = asked === "ready" || asked === "checkin" ? asked : byDate;

  const { data: guests } = useGuestsApi(view === "ready" ? (eventId ?? "") : "");
  const { data: tokens } = useQrListApi(view === "ready" ? (eventId ?? "") : "");

  // CheckInPage owns the "no event yet" state.
  if (!eventId) return <CheckInPage />;

  const show = (next: View, practice = false) => {
    setMenuOpen(false);
    setParams(
      (p) => {
        p.set("view", next);
        if (practice) p.set("practice", "1");
        else p.delete("practice");
        return p;
      },
      { replace: true }
    );
  };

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

  if (view === "checkin") {
    return (
      <>
        <CheckInPage menu={<StudioButton onClick={() => setMenuOpen(true)}>Menu</StudioButton>} />
        {menuOpen && (
          <StudioDialog backdropCloses title="Big Day" onClose={() => setMenuOpen(false)}>
            <div className="st-stack">
              <StudioButton className="st-btn-big" onClick={() => show("ready")}>Get ready</StudioButton>
              <Link to="/app/checklist" className={stBtn(undefined, "st-btn-big")}>Checklist</Link>
              <Link to="/app/crew" className={stBtn(undefined, "st-btn-big")}>Helpers</Link>
              <p className="st-sub">{summary}</p>
            </div>
          </StudioDialog>
        )}
      </>
    );
  }

  const when =
    days === null
      ? "Add a date and this page will follow the calendar."
      : days > 0
        ? `${formatEventDate(event?.date)} · ${countdownLabel(event?.date, event?.time)}`
        : days === 0
          ? "It’s today. Everything you need is here."
          : `${formatEventDate(event?.date)} · Everything stays here to look back on`;

  const invited = guests?.filter((g) => !g.isDeleted);
  const counts = invited && tokens
    ? [
        `${invited.length} ${invited.length === 1 ? "party" : "parties"}`,
        `${invited.reduce((s, g) => s + (g.pax ?? 1), 0)} seats`,
        `${invited.filter((g) => tokens.some((t) => t.guestId === g.id && !t.isRevoked)).length} QR codes ready`,
      ].join(" · ")
    : null;

  return (
    <div className="studio st-page max-w-[980px]!">
      <div>
        <span className="st-cap">{when}</span>
        <h1 className="st-h1">{event?.title || "Big Day"}</h1>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="st-panel st-pad st-stack">
          <div>
            <span className="st-cap">Big Day</span>
            <h2 className="st-h2">Prepare for check-in</h2>
          </div>
          {counts && <p>{counts}</p>}
          <Link to="/app/crew" className={stBtn(undefined, "flex-col gap-0!")}>
            Manage helpers
            <span className="st-small font-normal">{summary}</span>
          </Link>
          <Link to="/app/guests" className={stBtn()}>Review guest list</Link>
          <Link to="/app/guests/print" className={stBtn()}>Print the check-in sheet</Link>
          <Link to="/app/tables/floorplan" className={stBtn()}>Look over the floor plan</Link>
          {!demo && <StudioButton className="st-btn-big" onClick={() => show("checkin", true)}>Practice</StudioButton>}
          <StudioButton tone="primary" className="st-btn-big" onClick={() => show("checkin")}>Start live check-in</StudioButton>
        </div>
        <ChecklistPanel eventId={eventId} />
      </div>
    </div>
  );
}
