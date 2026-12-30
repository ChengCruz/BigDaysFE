// src/components/pages/Auth/CrewLoginPage.tsx
// Dedicated crew (event-day staff) sign-in. Reached via the invite message /
// Crew page link the organiser shares; deliberately kept out of the public nav.
import React, { useState } from "react";
import { useNavigate, Link, Navigate } from "react-router";
import { useAuth } from "../../../api/hooks/useAuth";
import { apiErrorMessage } from "../../../utils/apiError";
import { StudioButton } from "../../studio/Studio";
import { EyeIcon, EyeOffIcon } from "@heroicons/react/solid";

/*
 * The site-wide cookie card floats over the lower right of the screen, which on a
 * phone or tablet is where the PIN and Sign in are. On this page only, it sits
 * in the page flow under the form instead.
 */
const pageStyle = `body { background-color: var(--color-background); }
@media (max-width: 1023px) {
  [aria-labelledby="cookie-consent-heading"] {
    position: static;
    width: calc(100% - 32px);
    max-width: 426px;
    margin: 0 auto 24px;
    box-shadow: none;
  }
}`;

export default function CrewLoginPage() {
  const { crewLogin, loading, user } = useAuth();
  const nav = useNavigate();

  const [crewCode, setCrewCode] = useState("");
  const [crewPin, setCrewPin] = useState("");
  const [crewEventCode, setCrewEventCode] = useState("");
  const [showCrewPin, setShowCrewPin] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (loading) return null;
  // Already signed in, so let /app route them to the right place (crew → check-in).
  if (user) return <Navigate to="/app" replace />;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!crewCode.trim() || !crewPin) { setError("Crew ID and PIN are required."); return; }
    if (!crewEventCode.trim()) { setError("Event Code is required."); return; }
    try {
      await crewLogin({ crewCode: crewCode.trim(), pin: crewPin, eventCode: crewEventCode.trim() });
      nav("/app/checkin", { replace: true });
    } catch (err: any) {
      setError(apiErrorMessage(err, "Invalid Crew ID, PIN, or Event Code."));
    }
  };

  return (
    <main className="studio flex flex-col items-center gap-4 px-4 py-4 lg:min-h-screen lg:justify-center">
      <style>{pageStyle}</style>

      <Link to="/" aria-label="Go to homepage">
        <img src="/mybigday-logo-newyear.png" alt="My Big Day" width={688} height={567} className="h-20 w-auto md:h-28" />
      </Link>

      <form onSubmit={handleSubmit} className="st-panel st-stack w-full max-w-[426px] p-[18px] md:p-5">
        <div>
          <h1 className="st-h1">Crew sign-in</h1>
          <p className="mt-1.5">Use the details in your invitation.</p>
        </div>

        <label className="st-field">
          Event code
          <input
            type="text"
            required
            autoComplete="off"
            className="st-input"
            value={crewEventCode}
            onChange={e => setCrewEventCode(e.target.value)}
            placeholder="Event Code from your organiser"
          />
        </label>
        <label className="st-field">
          Crew ID
          <input
            type="text"
            required
            className="st-input"
            value={crewCode}
            onChange={e => setCrewCode(e.target.value)}
            placeholder="e.g. CR-001"
          />
        </label>
        <div className="st-field">
          <label htmlFor="crew-pin">PIN</label>
          <div className="relative">
            <input
              id="crew-pin"
              type={showCrewPin ? "text" : "password"}
              inputMode="numeric"
              required
              className="st-input !pr-12"
              value={crewPin}
              onChange={e => { const v = e.target.value.replace(/\D/g, "").slice(0, 6); setCrewPin(v); }}
              placeholder="4–6 digit PIN"
            />
            <button
              type="button"
              onClick={() => setShowCrewPin(v => !v)}
              className="absolute inset-y-0 right-0 grid w-11 cursor-pointer place-items-center text-[var(--st-muted)]"
              aria-label={showCrewPin ? "Hide PIN" : "Show PIN"}
            >
              {showCrewPin ? <EyeOffIcon className="h-[18px] w-[18px]" /> : <EyeIcon className="h-[18px] w-[18px]" />}
            </button>
          </div>
        </div>

        {error && <p role="alert" className="text-[#902f20]">{error}</p>}

        <StudioButton type="submit" tone="primary" className="st-btn-big w-full" disabled={loading}>
          {loading ? "Signing in…" : "Sign in"}
        </StudioButton>

        <p className="st-small">Need a new PIN? Ask the person who invited you.</p>
        <p className="st-small">
          Not event crew?{" "}
          <Link to="/login" className="inline-block py-1 text-[var(--st-rust)] underline underline-offset-4">
            Admin sign-in
          </Link>
        </p>
      </form>
    </main>
  );
}
