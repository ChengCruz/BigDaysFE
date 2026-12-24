// src/components/pages/Events/useLeaveTo.ts
import { useLocation, useNavigate } from "react-router";

/**
 * Where Cancel goes. navigate(-1) is right when the user came from inside the
 * app, but a direct visit to /app/events/new has no earlier entry of ours, and
 * going back would leave the app. React Router marks that first entry with the
 * key "default".
 */
export function useLeaveTo(fallback: string) {
  const navigate = useNavigate();
  const location = useLocation();
  return () => {
    if (location.key !== "default") navigate(-1);
    else navigate(fallback, { replace: true });
  };
}
