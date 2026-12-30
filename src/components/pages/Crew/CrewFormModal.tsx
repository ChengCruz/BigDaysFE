// src/components/pages/Crew/CrewFormModal.tsx
import { useState } from "react";
import { StudioButton, StudioDialog } from "../../studio/Studio";
import { useCreateCrew, useUpdateCrew, type CrewMember } from "../../../api/hooks/useCrewApi";
import { formatEventDate } from "../../../utils/eventUtils";
import { CopyButton } from "./CopyButton";
import toast from "react-hot-toast";

interface CrewFormModalProps {
  /** "reset" sets a new PIN through the ordinary update, then shows the invite. */
  mode: "add" | "edit" | "reset";
  member?: CrewMember;
  onClose: () => void;
  noun: string;
  eventId: string;
  eventCode?: string;
  eventName?: string;
  eventDate?: string;
}

interface Invite {
  name: string;
  crewCode: string;
  pin: string;
}

const digits = (value: string) => value.replace(/\D/g, "").slice(0, 6);

/** Render it only while open: the fields start from `member` on mount. */
export function CrewFormModal({ mode, member, onClose, noun, eventId, eventCode, eventName, eventDate }: CrewFormModalProps) {
  const createCrew = useCreateCrew();
  const updateCrew = useUpdateCrew();

  const [name, setName] = useState(member?.name ?? "");
  const [crewCode, setCrewCode] = useState("");
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [isActive, setIsActive] = useState(member?.isActive ?? true);
  const [error, setError] = useState<string | null>(null);
  const [invite, setInvite] = useState<Invite | null>(null);
  const isPending = createCrew.isPending || updateCrew.isPending;
  const needsPin = mode !== "edit";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isPending) return;
    setError(null);

    if (!name.trim()) {
      setError("Name is required.");
      return;
    }
    if (needsPin) {
      if (!pin) {
        setError("PIN is required.");
        return;
      }
      if (pin.length < 4) {
        setError("PIN must be 4 to 6 digits.");
        return;
      }
      if (pin !== confirmPin) {
        setError("PINs do not match.");
        return;
      }
    }

    try {
      if (mode === "add") {
        const result = await createCrew.mutateAsync({
          name: name.trim(),
          ...(crewCode.trim() ? { crewCode: crewCode.trim() } : {}),
          pin,
          eventId,
        });
        setInvite({ name: result.name, crewCode: result.crewCode, pin });
      } else if (mode === "reset") {
        // The update always writes the status, so send the current one back unchanged.
        await updateCrew.mutateAsync({
          crewGuid: member!.crewGuid,
          name: member!.name,
          isActive: member!.isActive,
          pin,
        });
        setInvite({ name: member!.name, crewCode: member!.crewCode, pin });
      } else {
        await updateCrew.mutateAsync({ crewGuid: member!.crewGuid, name: name.trim(), isActive });
        toast.success(`${name.trim()} updated.`);
        onClose();
      }
    } catch (err: any) {
      setError(err.response?.data?.message || "Something went wrong. Please try again.");
    }
  };

  const inactiveNote = mode === "reset" && member && !member.isActive && (
    <p role="note" className="rounded-lg bg-[#ffefd9] p-3 text-[#803810]">
      {member.name} is inactive and cannot sign in. A new PIN does not change that. Use Edit to set them to
      Active before they use the invite.
    </p>
  );

  if (invite) {
    const loginUrl = `${window.location.origin}/crew-login`;
    const code = eventCode ?? "(not available)";
    const on = eventDate ? ` on ${formatEventDate(eventDate)}` : "";
    const message = `Hi ${invite.name}, please help with check-in for ${eventName ?? "the event"}${on}. Sign in at ${loginUrl} with event code ${code}, Crew ID ${invite.crewCode} and PIN ${invite.pin}.`;
    const rows = [
      ["Sign-in link", loginUrl],
      ["Event code", code],
      ["Crew ID", invite.crewCode],
      ["PIN", invite.pin],
    ];
    return (
      <StudioDialog key="invite" title={`Invite ${invite.name}`} onClose={onClose}>
        <div className="st-stack">
          {inactiveNote}
          <p>Send these details privately.</p>
          <dl>
            {rows.map(([label, value]) => (
              <div key={label} className="st-line flex flex-wrap items-center gap-2 py-2.5">
                <div className="st-grow">
                  <dt className="st-small">{label}</dt>
                  <dd className="break-all">{value}</dd>
                </div>
                {(label !== "Event code" || eventCode) && (
                  <CopyButton value={value} aria-label={`Copy ${label}`}>
                    Copy
                  </CopyButton>
                )}
              </div>
            ))}
          </dl>
          <div className="st-tools">
            <CopyButton value={message}>Copy invite message</CopyButton>
            <StudioButton tone="primary" onClick={onClose}>
              Done
            </StudioButton>
          </div>
        </div>
      </StudioDialog>
    );
  }

  const title = mode === "reset" ? "Reset PIN & reinvite" : `${mode === "add" ? "Add" : "Edit"} ${noun}`;
  const submitLabel = { add: "Create & prepare invite", edit: "Save", reset: "Reset PIN & prepare invite" }[mode];

  return (
    <StudioDialog key="form" title={title} onClose={onClose} busy={isPending}>
      <form onSubmit={handleSubmit} className="st-stack">
        {mode === "reset" ? (
          <>
            <p>
              {member!.name} · {member!.crewCode}
              <br />
              The old PIN will stop working.
            </p>
            {inactiveNote}
          </>
        ) : (
          <label className="st-field">
            Name
            <input className="st-input" value={name} onChange={(e) => setName(e.target.value)} required />
          </label>
        )}

        {mode === "add" && (
          <details className="st-details">
            <summary>Choose the Crew ID yourself</summary>
            <label className="st-field">
              Crew ID
              <input
                className="st-input"
                value={crewCode}
                onChange={(e) => setCrewCode(e.target.value)}
                placeholder="e.g. CR-001"
              />
            </label>
            <span className="st-small">Leave it blank and one is assigned automatically.</span>
          </details>
        )}

        {mode === "edit" && (
          <>
            <label className="st-field">
              Status
              <select
                className="st-input"
                value={isActive ? "active" : "inactive"}
                onChange={(e) => setIsActive(e.target.value === "active")}
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </label>
            <span className="st-small">Crew ID: {member!.crewCode}</span>
          </>
        )}

        {needsPin && (
          <>
            <label className="st-field">
              New PIN (4 to 6 digits)
              <input
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                className="st-input"
                value={pin}
                onChange={(e) => setPin(digits(e.target.value))}
                required
              />
            </label>
            <label className="st-field">
              Confirm PIN
              <input
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                className="st-input"
                value={confirmPin}
                onChange={(e) => setConfirmPin(digits(e.target.value))}
                required
              />
            </label>
          </>
        )}

        {error && (
          <p role="alert" className="text-[#902f20]">
            {error}
          </p>
        )}

        <StudioButton type="submit" tone="primary" disabled={isPending}>
          {isPending ? "Saving…" : submitLabel}
        </StudioButton>
      </form>
    </StudioDialog>
  );
}
