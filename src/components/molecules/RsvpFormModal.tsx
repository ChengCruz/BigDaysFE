// src/components/molecules/RsvpFormModal.tsx
import React, { useState, useEffect, useRef } from "react";
import { type Rsvp, type CreateRsvpInput } from "../../api/hooks/useRsvpsApi";
import { type AnswerItem } from "../../api/hooks/useAnswersApi"; // kept for initialAnswers prop type
import { useAuth } from "../../api/hooks/useAuth";
import { useEventRsvpInternal } from "../../api/hooks/useEventsApi";
import { Modal } from "./Modal";
import { FormField } from "./FormField";
import { Button } from "../atoms/Button";
import { buildPhoneNo, OTHER_COUNTRY_CODE, parseStoredPhone, sanitizePhoneInput } from "../../utils/rsvpForm";

const COUNTRY_CODES = [
  { code: "+60", label: "🇲🇾 +60" },
  { code: "+65", label: "🇸🇬 +65" },
  { code: "+62", label: "🇮🇩 +62" },
  { code: "+66", label: "🇹🇭 +66" },
  { code: "+63", label: "🇵🇭 +63" },
  { code: "+84", label: "🇻🇳 +84" },
  { code: "+95", label: "🇲🇲 +95" },
  { code: "+855", label: "🇰🇭 +855" },
  { code: "+856", label: "🇱🇦 +856" },
  { code: "+673", label: "🇧🇳 +673" },
  { code: "+1", label: "🇺🇸 +1" },
  { code: "+44", label: "🇬🇧 +44" },
  { code: "+61", label: "🇦🇺 +61" },
  { code: "+81", label: "🇯🇵 +81" },
  { code: "+82", label: "🇰🇷 +82" },
  { code: "+86", label: "🇨🇳 +86" },
  { code: "+91", label: "🇮🇳 +91" },
  { code: "+971", label: "🇦🇪 +971" },
  { code: "+966", label: "🇸🇦 +966" },
];

const CODE_VALUES = COUNTRY_CODES.map((c) => c.code);

/**
 * The stable identity of a question. Answers are keyed by this and nothing
 * derived from the title: two titles that differ only by case or punctuation
 * produce the same slug, which used to make both questions share one answer.
 */
const qKey = (f: any): string => String(f.questionId ?? f.id ?? "");

function parsePhoneNo(phoneNo: string): { countryCode: string; phoneNumber: string } {
  const { countryCode, phone } = parseStoredPhone(phoneNo, CODE_VALUES);
  return { countryCode, phoneNumber: phone };
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  eventId: string;
  initial?: Rsvp;
  initialAnswers?: AnswerItem[];
  /** The couple guest list's wording for a new reply. */
  addSomeone?: boolean;
  /** May return a promise: the modal stays open, with the error, until it resolves. */
  onSave: (data: CreateRsvpInput, id?: string) => void | Promise<void>;
}

type Attendance = "attending" | "declined";
/** An existing reply's choice, from what was stored; a new reply starts as attending. */
const attendanceOf = (initial?: Rsvp): Attendance => (initial && Number(initial.noOfPax) === 0 ? "declined" : "attending");
/** The pax text to start from: a declined reply has no party size to bring back. */
const paxTextOf = (initial?: Rsvp): string =>
  initial && Number(initial.noOfPax) > 0 ? String(initial.noOfPax) : initial ? "" : "1";
const ATTENDING_ZERO_MESSAGE = "You chose attending, so enter at least 1 guest";

export const RsvpFormModal: React.FC<Props> = ({
  isOpen,
  onClose,
  eventId,
  initial,
  initialAnswers,
  addSomeone,
  onSave,
}) => {
  const { user } = useAuth();
  const [guestName, setGuestName] = useState(initial?.guestName ?? initial?.name ?? "");
  // The choice is its own control. Typing 0 never turns it into a decline, and choosing
  // "Declined" never overwrites the party size typed for attending (it comes back).
  const [attendance, setAttendance] = useState<Attendance>(() => attendanceOf(initial));
  const [noOfPax, setNoOfPax] = useState<string | number>(() => paxTextOf(initial));
  const paxRef = useRef<HTMLDivElement>(null);
  const [countryCode, setCountryCode] = useState(() => parsePhoneNo(initial?.phoneNo ?? "").countryCode);
  const [phoneNumber, setPhoneNumber] = useState(() => parsePhoneNo(initial?.phoneNo ?? "").phoneNumber);
  const [remarks, setRemarks] = useState(initial?.remarks ?? "");

  const [extras, setExtras] = useState<Record<string, string>>({});
  const { data: formFields = [] } = useEventRsvpInternal(eventId);
  const [initialized, setInitialized] = useState(false);
  const [guestNameError, setGuestNameError] = useState("");
  const [phoneNoError, setPhoneNoError] = useState("");
  const [noOfPaxError, setNoOfPaxError] = useState("");
  const [extrasErrors, setExtrasErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState("");

  // A save can outlive this form (event or reply switched, Back pressed). Its late answer must not touch
  // whatever is on screen by then: no state update, no error, no onClose.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  // While a save is in flight the form cannot be dismissed (Cancel, the modal's own close): its outcome
  // decides whether it closes, so a second close (a second Back) can never follow.
  const dismiss = () => { if (!saving) onClose(); };

  useEffect(() => {
    if (isOpen && !initialized) {
      setGuestName(initial?.guestName ?? initial?.name ?? "");
      setAttendance(attendanceOf(initial));
      setNoOfPax(paxTextOf(initial));
      const parsed = parsePhoneNo(initial?.phoneNo ?? "");
      setCountryCode(parsed.countryCode);
      setPhoneNumber(parsed.phoneNumber);
      setRemarks(initial?.remarks ?? "");
      setExtras(
        (formFields as any[]).reduce((acc: Record<string, string>, f: any) => {
          const key = qKey(f);
          if (key) acc[key] = "";
          return acc;
        }, {} as Record<string, string>)
      );
      setGuestNameError("");
      setPhoneNoError("");
      setNoOfPaxError("");
      setExtrasErrors({});
      setInitialized(true);
    }
    if (!isOpen) setInitialized(false);
  }, [isOpen, initial?.rsvpId, formFields, initialized]);

  // Overlay existing answers onto extras whenever initialAnswers arrives
  useEffect(() => {
    if (!isOpen || !initialAnswers?.length || !(formFields as any[]).length) return;
    setExtras((prev) => {
      const updated = { ...prev };
      (formFields as any[]).forEach((f: any) => {
        const key = qKey(f);
        if (!key) return;
        const answer = initialAnswers.find((a) => String(a.questionId) === key);
        if (answer) updated[key] = answer.text;
      });
      return updated;
    });
  }, [isOpen, initialAnswers, formFields]);

  // Attending-only rules (phone, required questions, party size) follow the explicit choice.
  const attending = attendance === "attending";
  const initialPhone = initial?.phoneNo ?? "";
  // Only an already-attending reply that never had a phone is exempt (the event
  // may not ask for one). New replies, and a decline turned back into a
  // reply, need a way to reach the party.
  const phoneRequired = !initial || initialPhone.trim() !== "" || Number(initial.noOfPax) === 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSubmitError("");
    let hasError = false;

    if (!guestName.trim()) {
      setGuestNameError("Guest name is required");
      hasError = true;
    } else {
      setGuestNameError("");
    }

    // A decline needs no contact, and an attending RSVP that never had a phone
    // is not blocked from unrelated edits.
    if (attending && phoneRequired && !phoneNumber.trim()) {
      setPhoneNoError("Phone number is required");
      hasError = true;
    } else {
      setPhoneNoError("");
    }

    let paxBad = false;
    if (!attending) {
      setNoOfPaxError(""); // a decline always sends 0
    } else if (noOfPax === "" || noOfPax === null || noOfPax === undefined || String(noOfPax).trim() === "") {
      setNoOfPaxError("Enter how many people are coming");
      paxBad = true;
    } else if (Number(noOfPax) < 0) {
      setNoOfPaxError("The number of people cannot be negative");
      paxBad = true;
    } else if (!Number.isInteger(Number(noOfPax))) {
      setNoOfPaxError("The number of people must be a whole number");
      paxBad = true;
    } else if (Number(noOfPax) === 0) {
      setNoOfPaxError(ATTENDING_ZERO_MESSAGE);
      paxBad = true;
    } else {
      setNoOfPaxError("");
    }
    if (paxBad) hasError = true;

    const newExtrasErrors: Record<string, string> = {};
    (formFields as any[]).forEach((f: any) => {
      if (attending && (f.isRequired ?? f.required)) {
        const key = qKey(f);
        if (!extras[key]?.trim()) {
          newExtrasErrors[key] = "This field is required";
          hasError = true;
        }
      }
    });
    setExtrasErrors(newExtrasErrors);

    if (hasError) {
      if (paxBad) paxRef.current?.querySelector("input")?.focus();
      return;
    }

    const actor = user?.id ?? user?.name ?? "System";
    const answers = (formFields as any[]).map((f: any) => ({
      questionId: qKey(f),
      text: extras[qKey(f)] ?? "",
    }));

    // An untouched number is written back exactly as stored, never re-composed.
    const parsedInitial = parsePhoneNo(initialPhone);
    const unchangedPhone =
      !!initial && countryCode === parsedInitial.countryCode && phoneNumber === parsedInitial.phoneNumber;

    const payload: any = {
      eventId,
      guestName: guestName.trim(),
      noOfPax: attending ? Number(noOfPax) : 0,
      isAttending: attending,
      remarks: remarks.trim(),
      phoneNo: unchangedPhone ? initialPhone : buildPhoneNo(countryCode, phoneNumber),
      ...(answers.length > 0 ? { answers } : {}),
    };

    if (initial) {
      payload.updatedBy = actor;
      payload.rsvpGuid = initial.rsvpGuid;
    } else {
      payload.createdBy = actor;
    }

    setSaving(true);
    try {
      await onSave(payload, initial?.id ?? initial?.rsvpId);
    } catch (err) {
      if (!mounted.current) return;
      // Keep the modal and the typed values: the server did not confirm the change.
      setSubmitError(err instanceof Error && err.message ? err.message : "The reply was not saved. Please try again.");
      setSaving(false);
      return;
    }
    if (!mounted.current) return;
    setSaving(false);
    onClose();
  };

  return (
    <Modal isOpen={isOpen} onClose={dismiss} title={initial ? "Edit RSVP" : addSomeone ? "Add someone" : "New RSVP"}>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
        {addSomeone && !initial && (
          <p className="text-sm text-text/60">Adds a reply for them. Anyone coming joins your guest list.</p>
        )}

        {/* Guest Name */}
        <FormField
          id="rsvp-modal-guest-name"
          label="Guest Name"
          value={guestName}
          onChange={(e) => { setGuestName(e.target.value); setGuestNameError(""); }}
          required
          error={guestNameError}
        />

        {/* Phone */}
        <div className="flex flex-col gap-1">
          <label className="block font-medium">
            Phone {attending && phoneRequired && <span className="ml-1 text-red-600">*</span>}
          </label>
          <div className="flex gap-2 items-stretch">
            <select
              aria-label="Country code"
              className="shrink-0 max-w-[7.5rem] border rounded p-2 bg-background"
              value={countryCode}
              onChange={(e) => setCountryCode(e.target.value)}
            >
              {COUNTRY_CODES.map(({ code, label }) => (
                <option key={code} value={code}>{label}</option>
              ))}
              <option value={OTHER_COUNTRY_CODE}>Other (full number)</option>
            </select>
            <input
              type="tel"
              className={`flex-1 min-w-0 border rounded p-2 ${phoneNoError ? "border-red-500" : ""}`}
              placeholder="e.g. 123456789"
              value={phoneNumber}
              onChange={(e) => { setPhoneNumber(sanitizePhoneInput(countryCode, e.target.value)); setPhoneNoError(""); }}
            />
          </div>
          {phoneNoError && <p className="text-xs text-red-600">{phoneNoError}</p>}
        </div>

        {/* Attendance: an explicit choice, never read from the party size */}
        <fieldset className="flex flex-col gap-1" data-testid="rsvp-modal-attendance">
          <legend className="block font-medium">Attendance <span className="ml-1 text-red-600">*</span></legend>
          <div className="flex gap-4" role="radiogroup">
            {([["attending", "Coming"], ["declined", "Declined"]] as const).map(([value, label]) => (
              <label key={value} className="inline-flex items-center gap-2">
                <input
                  type="radio"
                  name="rsvp-modal-attendance"
                  value={value}
                  checked={attendance === value}
                  onChange={() => { setAttendance(value); setNoOfPaxError(""); }}
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>

        {/* No of Pax: only for a coming reply (a decline sends 0) */}
        {attending && (
          <div ref={paxRef}>
            <FormField
              id="rsvp-modal-pax"
              label="People attending"
              type="number"
              value={String(noOfPax)}
              onChange={(e) => { setNoOfPax(e.target.value); setNoOfPaxError(""); }}
              min={1}
              step={1}
              required
              error={noOfPaxError}
            />
          </div>
        )}

        {/* Dynamic Extra Fields */}
        {formFields.map((f: any) => {
          const key = qKey(f);
          return (
            <FormField
              key={key}
              id={`rsvp-modal-q-${key}`}
              label={f.label}
              type={f.typeKey ?? f.type}
              required={f.isRequired ?? f.required}
              options={f.options}
              value={extras[key] ?? ""}
              error={extrasErrors[key]}
              onChange={(e) => {
                setExtras((prev) => ({ ...prev, [key]: e.target.value }));
                setExtrasErrors((prev) => ({ ...prev, [key]: "" }));
              }}
            />
          );
        })}

        {/* Remarks */}
        <FormField
          id="rsvp-modal-remarks"
          label="Remarks"
          type="textarea"
          value={remarks}
          onChange={(e) => setRemarks(e.target.value)}
          rows={3}
          placeholder="Add any notes…"
        />

        {submitError && (
          <p role="alert" data-testid="rsvp-modal-error" className="text-sm text-red-600">{submitError}</p>
        )}

        {/* Actions */}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={dismiss} type="button" disabled={saving}>Cancel</Button>
          <Button variant="primary" type="submit" disabled={saving}>{saving ? "Saving..." : initial ? "Save" : "Create"}</Button>
        </div>
      </form>
    </Modal>
  );
};
