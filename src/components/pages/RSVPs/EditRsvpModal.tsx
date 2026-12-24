// src/components/pages/Rsvps/EditRsvpModal.tsx
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import {
  useRsvpApi,
  useUpdateRsvp,
  type CreateRsvpInput,
} from "../../../api/hooks/useRsvpsApi";
import { RsvpFormModal } from "../../molecules/RsvpFormModal";
import { Modal } from "../../molecules/Modal";
import { Button } from "../../atoms/Button";
import { useEventContext } from "../../../context/EventContext";

/** Guids compare case-insensitively: the route may carry lower case while the server answers upper case. */
const sameGuid = (a?: string | null, b?: string | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

export function EditRsvpModal() {
  const { eventId } = useEventContext();
  const { id } = useParams<{ id: string }>();
  if (!eventId || !id) return null;
  // One editor per (event, reply). The same reply id can exist in two events, and
  // the event switcher does not leave this route: keying on both remounts the
  // detail query and the form, so event B never sees event A's frozen snapshot.
  return <EditRsvpEntry key={`${eventId}:${id}`} eventId={eventId} id={id} />;
}

function EditRsvpEntry({ eventId, id }: { eventId: string; id: string }) {
  const nav = useNavigate();
  // The event selected right now, read at save time: if it is no longer the one
  // this form was loaded for, nothing is written.
  const liveEventId = useEventContext().eventId;
  const { data, isLoading, isError, error, refetch, isFetching, isFetchedAfterMount } =
    useRsvpApi(eventId, id, { alwaysFresh: true });
  const update = useUpdateRsvp(eventId);

  // This entry leaves the page at most once, and only while it is still the one on screen. A save that
  // resolves after the user switched event or reply, pressed Back, or cancelled must not navigate the
  // page they are on now (that used to close B's form with A's late answer).
  const alive = useRef(false);
  const left = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const leave = useCallback(() => {
    if (!alive.current || left.current) return;
    left.current = true;
    nav(-1);
  }, [nav]);

  // The form opens once per entry, from a detail fetched after this page mounted
  // (never from a cached copy), and is then frozen: a later background refetch
  // must not reset what the user is typing.
  const [snapshot, setSnapshot] = useState<typeof data>(undefined);
  if (!snapshot && data && isFetchedAfterMount && !isError && !isFetching) setSnapshot(data);
  const initial = snapshot;

  if (!initial && (isLoading || (isFetching && !isFetchedAfterMount))) return null;

  // Never open an empty editable form: saving it would overwrite the real reply.
  if (!initial) {
    return (
      <Modal isOpen={true} onClose={leave} title="Edit RSVP">
        <div className="flex flex-col gap-4">
          <p role="alert" data-testid="rsvp-edit-load-error" className="text-sm text-red-600">
            {error instanceof Error && error.message ? error.message : "The reply could not be loaded."}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" type="button" onClick={leave}>Close</Button>
            <Button variant="primary" type="button" disabled={isFetching} onClick={() => void refetch()}>
              {isFetching ? "Retrying..." : "Retry"}
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  // The modal closes itself (onClose, one nav(-1)) only after this resolves.
  const handleSave = async (data: CreateRsvpInput, _id?: string) => {
    // _id will always be defined here
    const guid = _id!;
    if (!sameGuid(liveEventId, eventId) || !sameGuid(guid, id)) {
      throw new Error("The selected event changed, so this reply was not saved. Reopen it from the event it belongs to.");
    }
    await update.mutateAsync({ rsvpGuid: guid, ...data });
  };

  return (
    <RsvpFormModal
      isOpen={true}
      onClose={leave}
      eventId={eventId}
      initial={initial}
      initialAnswers={initial.answers ?? []}
      onSave={handleSave}
    />
  );
}
