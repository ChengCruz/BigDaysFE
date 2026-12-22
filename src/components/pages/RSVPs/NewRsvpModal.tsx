// src/components/pages/Rsvps/NewRsvpModal.tsx
import { useNavigate } from "react-router";
import {
  useCreateRsvp,
  type CreateRsvpInput,
} from "../../../api/hooks/useRsvpsApi";
import { RsvpFormModal } from "../../molecules/RsvpFormModal";
import { useEventContext } from "../../../context/EventContext";

export function NewRsvpModal() {
  const nav = useNavigate();
  const { eventId } = useEventContext();
  console.log("NewRsvpModal eventId:", eventId);
  //   const { eventId } = useParams<{ eventId: string }>();
  const create = useCreateRsvp(eventId!);

  // The modal closes itself (onClose, one nav(-1)) only after this resolves.
  const handleSave = async (data: CreateRsvpInput) => {
    await create.mutateAsync(data);
  };

  return (
    <RsvpFormModal
      isOpen={true}
      onClose={() => nav(-1)}
      eventId={eventId!}
      onSave={handleSave}
    />
  );
}
