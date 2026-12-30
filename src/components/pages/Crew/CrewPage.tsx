// src/components/pages/Crew/CrewPage.tsx
import { useState } from "react";
import { PageLoader } from "../../atoms/PageLoader";
import { DeleteConfirmationModal } from "../../molecules/DeleteConfirmationModal";
import { NoEventsState } from "../../molecules/NoEventsState";
import { StudioButton, StudioDialog, StudioEmpty, StudioPage, StudioTag } from "../../studio/Studio";
import { useEventContext } from "../../../context/EventContext";
import { useUiMode } from "../../../context/UiModeContext";
import { useCrewListApi, useDeleteCrew, type CrewMember } from "../../../api/hooks/useCrewApi";
import { CrewFormModal } from "./CrewFormModal";
import { CopyButton } from "./CopyButton";
import { isDemoActive, DemoGate } from "../../../demo";
import toast from "react-hot-toast";

function formatDate(dateStr?: string) {
  if (!dateStr) return "—";
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

const statusTag = (member: CrewMember) => (
  <StudioTag tone={member.isActive ? undefined : "quiet"}>{member.isActive ? "Active" : "Inactive"}</StudioTag>
);

type Dialog =
  | { type: "add" }
  | { type: "menu" | "edit" | "reset" | "delete"; member: CrewMember }
  | null;

export default function CrewPage() {
  const { eventId, event, eventsLoading } = useEventContext()!;
  const { data: crew = [], isLoading, isError } = useCrewListApi(eventId);
  const deleteCrew = useDeleteCrew();
  const couple = useUiMode().mode === "couple";

  const [dialog, setDialog] = useState<Dialog>(null);

  /*
   * The demo seeds crew so the Big Day tab has content, but everything that
   * makes them USABLE is withheld, and the invite panel most of all.
   *
   * That panel hands out a working crew sign-in URL next to a real-looking
   * Event Code, with a Copy button on each. In the demo those are an invitation
   * to go and try them against the live crew login. Hidden rather than blurred:
   * a blur says "there is something here worth reading" and gets squinted at,
   * and the underlying text is in the DOM either way.
   */
  const demo = isDemoActive();
  const [crewGate, setCrewGate] = useState(false);

  const noun = couple ? "helper" : "crew member";
  const title = couple ? "Helpers" : "Crew";

  if (eventsLoading) return <PageLoader message="Loading..." />;
  if (!eventId)
    return (
      <NoEventsState
        title={`No Events for ${title}`}
        message={`Create your first event to start adding ${noun}s.`}
      />
    );
  if (isLoading) return <PageLoader message={`Loading ${title.toLowerCase()}...`} />;
  if (isError) return <div className="text-red-500 p-4">Failed to load {noun}s.</div>;

  const crewLoginUrl = `${window.location.origin}/crew-login`;
  const close = () => setDialog(null);

  const handleDelete = async () => {
    if (dialog?.type !== "delete") return;
    try {
      await deleteCrew.mutateAsync(dialog.member.crewGuid);
      toast.success(`${dialog.member.name} removed.`);
      close();
    } catch {
      toast.error(`Failed to remove ${noun}.`);
    }
  };

  return (
    <>
      <StudioPage
        title={title}
        actions={
          <StudioButton
            data-tour="crew-add"
            tone="primary"
            onClick={demo ? () => setCrewGate(true) : () => setDialog({ type: "add" })}
          >
            {couple ? "+ Add helper" : "+ Add crew"}
          </StudioButton>
        }
      >
        {crew.length === 0 ? (
          <div data-tour="crew-list">
            <StudioEmpty
              title="Who can help on the day?"
              text="Add someone above to get a Crew ID and a private invitation."
            />
          </div>
        ) : (
          <>
          <div data-tour="crew-event-code" className="st-panel st-pad">
            {demo ? (
              /* Same box, no credentials in it. Says what crew are FOR, which is
                 the part a visitor is here to learn, and leaves out the link and
                 the code, which are only useful for actually signing one in. */
              <p>
                On the day, your {couple ? "helpers" : "crew"} sign in on their own phones and check guests in
                for you. They need no account of their own, just a Crew ID and a PIN you give them. They only
                ever see the guest list, never the rest of your planning.
              </p>
            ) : (
              <>
                <b>Invite {couple ? "helpers" : "crew"}</b>
                <p className="mt-1.5 mb-3">
                  Share the sign-in link, event code, Crew ID and PIN in one private message after adding
                  someone.
                </p>
                <div className="st-tools">
                  <b className="break-all">{event?.eventCode ?? "Not available"}</b>
                  {event?.eventCode && <CopyButton value={event.eventCode}>Copy code</CopyButton>}
                  <CopyButton value={crewLoginUrl}>Copy sign-in link</CopyButton>
                  <a href={crewLoginUrl} target="_blank" rel="noreferrer" className="st-btn st-btn-link">
                    Open sign-in page
                  </a>
                </div>
              </>
            )}
          </div>

          {/* One table: below lg each row is name over ID, then status and the menu. */}
          <div data-tour="crew-list" className="st-panel overflow-hidden">
            <table className="st-table max-lg:block">
              <thead className="max-lg:hidden">
                <tr>
                  <th>Name</th>
                  <th>Crew ID</th>
                  <th>Status</th>
                  <th>Created</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="max-lg:block">
                {crew.map((member) => (
                  <tr
                    key={member.crewGuid}
                    className="max-lg:grid max-lg:grid-cols-[minmax(0,1fr)_auto_auto] max-lg:items-center max-lg:gap-x-2 max-lg:border-t max-lg:border-[var(--st-line)] max-lg:px-3 max-lg:py-2.5 max-lg:first:border-t-0"
                  >
                    <td className="font-bold break-words max-lg:!border-0 max-lg:!p-0">{member.name}</td>
                    <td className="max-lg:col-start-1 max-lg:row-start-2 max-lg:!border-0 max-lg:!p-0 max-lg:text-xs max-lg:text-[var(--st-muted)]">
                      {member.crewCode}
                    </td>
                    <td className="max-lg:col-start-2 max-lg:row-span-2 max-lg:row-start-1 max-lg:!border-0 max-lg:!p-0">
                      {statusTag(member)}
                    </td>
                    <td className="max-lg:hidden">{formatDate(member.createdDate)}</td>
                    <td className="text-right max-lg:col-start-3 max-lg:row-span-2 max-lg:row-start-1 max-lg:!border-0 max-lg:!p-0">
                      {!demo && (
                        <div className="flex justify-end gap-1.5">
                          <StudioButton
                            tone="plain"
                            className="max-lg:!hidden"
                            aria-label={`Edit ${member.name}`}
                            onClick={() => setDialog({ type: "edit", member })}
                          >
                            Edit
                          </StudioButton>
                          <StudioButton
                            className="st-btn-icon"
                            aria-label={`Manage ${member.name}`}
                            onClick={() => setDialog({ type: "menu", member })}
                          >
                            •••
                          </StudioButton>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </StudioPage>

      {(dialog?.type === "add" || dialog?.type === "edit" || dialog?.type === "reset") && (
        <CrewFormModal
          key={dialog.type}
          mode={dialog.type}
          member={dialog.type === "add" ? undefined : dialog.member}
          onClose={close}
          noun={noun}
          eventId={eventId}
          eventCode={event?.eventCode}
          eventName={event?.title}
          eventDate={event?.date}
        />
      )}

      {dialog?.type === "menu" && (
        <StudioDialog backdropCloses title={dialog.member.name} onClose={close}>
          <p className="mb-3">
            {dialog.member.crewCode} · {dialog.member.isActive ? "Active" : "Inactive"} · Created{" "}
            {formatDate(dialog.member.createdDate)}
          </p>
          <div className="st-stack">
            <StudioButton onClick={() => setDialog({ type: "edit", member: dialog.member })}>Edit</StudioButton>
            <StudioButton onClick={() => setDialog({ type: "reset", member: dialog.member })}>
              Reset PIN &amp; reinvite
            </StudioButton>
            <StudioButton tone="danger" onClick={() => setDialog({ type: "delete", member: dialog.member })}>
              Delete
            </StudioButton>
          </div>
        </StudioDialog>
      )}

      <DemoGate
        isOpen={crewGate}
        onClose={() => setCrewGate(false)}
        action={`add your ${couple ? "helpers" : "crew"}`}
        reason="Crew get a sign-in of their own that reaches your live guest list on the day, so they can only be created against a real event."
        source="crew"
      />

      <DeleteConfirmationModal
        isOpen={dialog?.type === "delete"}
        isDeleting={deleteCrew.isPending}
        title="Remove access?"
        description="They will no longer be able to sign in."
        confirmLabel="Delete"
        onConfirm={handleDelete}
        onCancel={close}
      >
        {dialog?.type === "delete" && (
          <p className="text-sm text-gray-700 dark:text-gray-300">
            Remove <strong>{dialog.member.name}</strong> (ID: <span className="font-mono">{dialog.member.crewCode}</span>)?
          </p>
        )}
      </DeleteConfirmationModal>
    </>
  );
}
