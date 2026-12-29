// src/components/pages/Tables/EditTableModal.tsx
import { Spinner } from "../../atoms/Spinner";
import { useParams } from "react-router";
import { useEventApi } from "../../../api/hooks/useEventsApi";
import { EventFormModal } from "../../molecules/EventFormModal";
import { useLeaveTo } from "./useLeaveTo";

export default function EditEventModal() {
  const { id } = useParams<{ id: string }>();
  const leave = useLeaveTo("/app/events");
  const { data, isLoading, isError } = useEventApi(id!);

  if (isLoading) return <div className="p-6 flex justify-center"><Spinner /></div>;
  if (isError || !data)
    return (
      <div className="p-6 text-center text-red-500">Couldn’t load Event.</div>
    );

  return <EventFormModal isOpen initial={data} onClose={leave} />;
}
