// src/components/pages/Events/NewEventModal.tsx
//
// The /app/events/new route. Wraps EventFormModal with the two things a bare
// route element cannot do: leave safely, and land on the new event's Home.
import { useRef } from "react";
import { Navigate, useNavigate } from "react-router";
import { useLeaveTo } from "./useLeaveTo";
import { EventFormModal } from "../../molecules/EventFormModal";
import { useAuth } from "../../../api/hooks/useAuth";
import { isDemoActive } from "../../../demo";

export default function NewEventModal() {
  const navigate = useNavigate();
  const { userRole } = useAuth();
  const leave = useLeaveTo("/app/events");
  // After a successful create the modal calls onSuccess and then onClose. Only
  // the first should navigate, or "back" would undo the jump to the new Home.
  const saved = useRef(false);

  // Crew are scoped to one event and the demo has no account behind it, so
  // neither may create one, even by typing the URL.
  if (userRole === 6 || isDemoActive()) return <Navigate to="/app/dashboard" replace />;

  return (
    <EventFormModal
      isOpen
      onClose={() => {
        if (!saved.current) leave();
      }}
      onSuccess={() => {
        saved.current = true;
        navigate("/app/dashboard", { replace: true });
      }}
    />
  );
}
