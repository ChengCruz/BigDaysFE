// Everything about the invitation, behind one "Manage invitation" link on the couple guest list.
// Design, preview, publish and share all happen in the designer, which has no deep link for the
// last three, so they are one entry.
import { ExternalLinkIcon } from "@heroicons/react/solid";
import type { ReactNode } from "react";
import { useNavigate } from "react-router";
import { StudioDialog, stBtn } from "../../studio/Studio";
import { designerBuiltIn, designerQuestions } from "../../../utils/questionsHome";

const newTab = { target: "_blank", rel: "noopener noreferrer" } as const;
const externalIcon = <ExternalLinkIcon className="h-3.5 w-3.5 opacity-60" aria-hidden="true" />;

export function ManageInvitationDialog({ eventId, inDesigner, status, questions, liveHref, onDemoDesign, onClose }: {
  eventId: string;
  inDesigner: boolean;
  /** "Published" or "Draft", only when the server confirmed it. */
  status?: string;
  questions?: string;
  liveHref?: string;
  /** Set in the demo, where the designer asks for an account first. */
  onDemoDesign?: () => void;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const row = stBtn(undefined, "w-full");

  const designer = (label: string): ReactNode =>
    onDemoDesign ? (
      <button type="button" className={row} onClick={onDemoDesign}>{label}</button>
    ) : (
      <a href="/app/rsvps/designer" {...newTab} className={row}>{label}{externalIcon}</a>
    );

  const questionsEntry = (label: string, href: string) =>
    inDesigner ? (
      <a href={href} {...newTab} className={row}>{label}{externalIcon}</a>
    ) : (
      // /app/form-fields, not /app/events/:id/form-fields: only this path lights the Guests section.
      <button type="button" className={row} onClick={() => navigate("/app/form-fields")}>{label}</button>
    );

  const summary = [status, questions].filter(Boolean).join(" · ");

  return (
    <StudioDialog backdropCloses title="Manage invitation" onClose={onClose}>
      <div data-testid="invitation-card" className="grid gap-2">
        {summary && <p className="st-sub">{summary}</p>}
        {designer("Design invite")}
        {questionsEntry("Edit questions", designerQuestions(eventId))}
        {questionsEntry("Guest details (name, contact, attendance)", designerBuiltIn(eventId))}
        {designer("Preview, publish and share")}
        {liveHref && <a href={liveHref} {...newTab} className={row}>View live invitation{externalIcon}</a>}
        <p className="st-sub">{onDemoDesign ? "Designing and publishing: Free account needed." : "The designer opens in a new tab."}</p>
      </div>
    </StudioDialog>
  );
}
