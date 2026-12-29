// src/components/pages/RSVPs/RsvpDetail.tsx
import { PageLoader } from "../../atoms/PageLoader";
import { useParams, Link, useNavigate } from "react-router";
import { useRsvpApi } from "../../../api/hooks/useRsvpsApi";

export default function RsvpDetail() {
  const { eventId } = useParams<{ eventId: string }>();
  const { id } = useParams<{ id: string }>();
  const nav = useNavigate();
  const { data: r, isLoading, isError } = useRsvpApi(eventId!, id!);

  if (isLoading) return <PageLoader />;
  if (isError || !r) return <p>Couldn’t load RSVP.</p>;

  return (
    <div className="space-y-4">
      <header className="flex justify-between">
        <h2 className="text-2xl font-semibold text-primary">{r.guestName}</h2>
        <button
          className="px-3 py-1 bg-secondary text-white rounded"
          onClick={() => nav("edit")}
        >
          Edit
        </button>
      </header>
      <p>
        Status: <strong>{(r as { status?: string }).status}</strong>
      </p>
      <Link to="/app/rsvps" className="text-sm text-gray-500 hover:underline">
        ← Back to list
      </Link>
    </div>
  );
}
