import { QRCodeCanvas } from "qrcode.react";
import { PRACTICE_GUESTS, PRACTICE_RESET_MS } from "../../../utils/practiceCheckIn";
import { StudioButton } from "../../studio/Studio";

/** The demo guests' QR codes, so practice can rehearse the camera with no real pass. */
export function PracticeCodes({ disabled, onSimulate, onReset }: {
  disabled: boolean;
  onSimulate: (token: string) => void;
  onReset: () => void;
}) {
  return (
    <details className="st-panel st-details px-4" data-testid="practice-codes">
      <summary>Practice QR codes</summary>
      <p className="st-sub">
        Show a code on another screen and scan it, or tap Simulate scan. Demo check-ins return to pending after
        about {Math.round(PRACTICE_RESET_MS / 3_600_000)} hours.
      </p>
      <ul>
        {PRACTICE_GUESTS.map((g) => (
          <li key={g.id} className="st-line flex items-center gap-3 py-3">
            <QRCodeCanvas value={g.token} size={104} marginSize={2} />
            <div className="st-grow">
              <span className="st-name">{g.name}</span>
              <StudioButton className="mt-2" disabled={disabled} onClick={() => onSimulate(g.token)}>Simulate scan</StudioButton>
            </div>
          </li>
        ))}
      </ul>
      <StudioButton tone="link" className="mb-2" onClick={onReset}>Reset demo now</StudioButton>
    </details>
  );
}
