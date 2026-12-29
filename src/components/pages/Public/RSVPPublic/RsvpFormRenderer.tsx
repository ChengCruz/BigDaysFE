// src/components/pages/Public/RSVPPublic/RsvpFormRenderer.tsx
// Renders the admin-designed RSVP layout with live form inputs for guests.
// Visual style matches the V3 designer canvas (renderSectionContent).
// All blocks (including attendance, guestDetails) render inline in designed order.
//
// One reply covers a whole party. Attendance is an explicit choice
// (unset / attending / declined), held apart from the pax text the guest is
// typing and from the confirmed result the page shows afterwards. The pure
// rules (visible questions, pax parsing, validation, request body) live in
// utils/rsvpForm.ts so every entry point shares them.
import React, { useEffect, useMemo, useRef, useState } from "react";
import type { RsvpDesign, RsvpBlock } from "../../../../types/rsvpDesign";
import type { FormFieldConfig } from "../../../../api/hooks/useFormFieldsApi";
import type { RsvpSubmitPayload, RsvpSubmitError } from "../../../../api/hooks/usePublicRsvpApi";
import { Spinner } from "../../../atoms/Spinner";
import TurnstileWidget from "../../../molecules/TurnstileWidget";
import RsvpSuccessScreen from "./RsvpSuccessScreen";
import { isRsvpTurnstileEnabled, TURNSTILE_SITE_KEY_RSVP } from "../../../../utils/turnstile";
import { contentWidthClass } from "../../../../utils/rsvpContentWidths";
import { DEFAULT_BACKDROP_COLOR } from "../../../../utils/rsvpBackdrops";
import { formatEventTime } from "../../../../utils/eventUtils";
import { trackEventOnce } from "../../../../utils/analytics";
import {
  PAX_MAX,
  PAX_MIN,
  buildRsvpPayload,
  guestCountLabel,

  parsePaxInput,
  resolveFormQuestions,
  resolveShowFields,
  resolveStandaloneQuestions,
  resolveVisibleQuestions,
  sanitizePhoneInput,
  snapshotFromPayload,
  successMessage,
  toVisibleQuestion,
  validateRsvpForm,
  type AttendanceIntent,
  type RsvpFormState,
  type RsvpSnapshot,
  type VisibleQuestion,
} from "../../../../utils/rsvpForm";

// Same list/order as the admin RSVP and Guest modals (RsvpFormModal.tsx,
// GuestFormModal.tsx): Malaysia first (this app's home market), then the
// two next-closest markets, then the rest.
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

// The native browser/mobile-keyboard hint for a question's answer input.
// Unchanged behaviour for "number" (still the native spinner input) -- only
// asked to fix that for the built-in Number of guests field, not every
// question typed as Number. This only adds the "email" case.
function htmlInputType(fieldType: string): string {
  if (fieldType === "number") return "number";
  if (fieldType === "email") return "email";
  return "text";
}

interface Props {
  design: RsvpDesign;
  /** Questions embedded in the design (no auth needed) */
  formFields: FormFieldConfig[];
  /** eventGuid used as the submission target */
  eventId: string;
  /** Raw event date/time/location, used to fill in the eventDetails block */
  eventDate?: string;
  eventTime?: string;
  eventLocation?: string;
  /** Sends the payload. Resolves either way; the parent reports a failure via submitError. */
  onSubmit?: (payload: RsvpSubmitPayload) => Promise<void>;
  isSubmitting?: boolean;
  /** Finished attempts that were sent; each change means the captcha token was spent. */
  sentAttempts?: number;
  /** Why the last attempt did not produce a confirmed reply. */
  submitError?: RsvpSubmitError | null;
  /**
   * "preview" validates and toggles like the real form but never sends,
   * never loads the captcha and never fires analytics; the result screen is
   * simulated and labelled as such.
   */
  mode?: "live" | "preview";
  /** After a confirmed reply: the form is replaced by a read-only note. */
  submitted?: RsvpSnapshot | null;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function isLightColor(hex: string): boolean {
  const c = hex.replace("#", "");
  if (c.length !== 6) return false;
  const r = parseInt(c.slice(0, 2), 16);
  const g = parseInt(c.slice(2, 4), 16);
  const b = parseInt(c.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.55;
}

function getColorScheme(isLight: boolean) {
  return {
    heading:    isLight ? "#1e293b" : "#ffffff",
    body:       isLight ? "#475569" : "rgba(255,255,255,0.75)",
    muted:      isLight ? "#94a3b8" : "rgba(255,255,255,0.45)",
    faint:      isLight ? "#cbd5e1" : "rgba(255,255,255,0.28)",
    pillBg:     isLight ? "rgba(0,0,0,0.06)"  : "rgba(255,255,255,0.08)",
    pillBorder: isLight ? "rgba(0,0,0,0.10)"  : "rgba(255,255,255,0.15)",
    inputBg:    isLight ? "rgba(0,0,0,0.04)"  : "rgba(255,255,255,0.06)",
    inputBdr:   isLight ? "rgba(0,0,0,0.12)"  : "rgba(255,255,255,0.12)",
  };
}

// ── Countdown component ─────────────────────────────────────────────────────

function CountdownDisplay({
  targetDate, label, accentColor, headingColor, bodyColor,
}: {
  targetDate?: string; label?: string; accentColor: string; headingColor: string; bodyColor: string;
}) {
  const calcDiff = (iso?: string) => {
    if (!iso) return null;
    const diff = new Date(iso).getTime() - Date.now();
    if (diff <= 0) return null;
    return { days: Math.floor(diff / 86_400_000), hrs: Math.floor((diff % 86_400_000) / 3_600_000), min: Math.floor((diff % 3_600_000) / 60_000), sec: Math.floor((diff % 60_000) / 1_000) };
  };
  const [diff, setDiff] = useState(() => calcDiff(targetDate));
  useEffect(() => { const t = setInterval(() => setDiff(calcDiff(targetDate)), 1_000); return () => clearInterval(t); }, [targetDate]);

  const units = diff ? [{ v: diff.days, u: "Days" }, { v: diff.hrs, u: "Hrs" }, { v: diff.min, u: "Min" }, { v: diff.sec, u: "Sec" }] : null;

  return (
    <div className="px-4 py-10 text-center">
      <p className="text-[10px] uppercase tracking-[0.28em] mb-6 font-semibold" style={{ color: accentColor }}>
        {label || "Counting down to our big day"}
      </p>
      {units ? (
        <div className="flex items-end justify-center gap-1.5 w-full">
          {units.map(({ v, u }, i) => (
            <React.Fragment key={u}>
              <div className="text-center flex-1 min-w-0">
                <div className="font-bold leading-none" style={{ fontFamily: "Georgia, serif", color: headingColor, fontSize: "2rem" }}>
                  {String(v).padStart(2, "0")}
                </div>
                <div className="text-[9px] uppercase tracking-widest mt-1.5 font-semibold" style={{ color: bodyColor, opacity: 0.55 }}>{u}</div>
              </div>
              {i < 3 && <div className="text-xl pb-3 font-light shrink-0" style={{ color: headingColor, opacity: 0.25 }}>:</div>}
            </React.Fragment>
          ))}
        </div>
      ) : (
        <p className="text-lg font-semibold" style={{ color: headingColor }}>The big day is here!</p>
      )}
    </div>
  );
}


export default function RsvpFormRenderer({
  design,
  formFields,
  eventId,
  eventDate,
  eventTime,
  eventLocation,
  onSubmit,
  isSubmitting = false,
  sentAttempts,
  submitError = null,
  mode = "live",
  submitted = null,
}: Props) {
  const isPreview = mode === "preview";

  // The other half of the RSVP funnel. Fired here rather than as a pageview
  // because GoogleAnalytics.tsx excludes every /rsvp/:token URL on purpose --
  // the token in that path is the guest's credential for this invitation, and
  // it must not reach Google. An event carries no URL, so the step can be
  // counted without the address ever leaving the browser.
  //
  // Once per tab: a guest who re-reads the invitation three times before
  // replying is one guest considering it, not three arrivals. Never in preview.
  useEffect(() => {
    if (!isPreview) trackEventOnce("rsvp_form_viewed");
  }, [isPreview]);

  const {
    blocks: rawBlocks,
    globalBackgroundType,
    globalBackgroundAsset,
    globalBackgroundColor,
    globalOverlay,
    accentColor,
    globalMusicUrl,
    layoutStyle,
    contentWidth,
    blockMarginX = 0,
    blockMarginY = 0,
    previewBackdropImage,
    previewBackdropColor,
  } = design;

  const backdropColor = previewBackdropColor || DEFAULT_BACKDROP_COLOR;

  // V3 designs save layoutStyle:"flush"; default to flush when unset
  const isFlush = layoutStyle !== "cards";

  // Device viewport width, applied to the card as a DESKTOP-ONLY cap so a wider
  // handset still uses its full width. See utils/rsvpContentWidths.
  const maxWidthCls = contentWidthClass(contentWidth);

  // Adaptive color scheme, matches V3 designer canvas
  const globalIsLight = globalBackgroundType === "color" && isLightColor(globalBackgroundColor);

  // ── Auto-insert guest details for backward compat ─────────────────────
  // The attendance control is NOT inserted as a block any more: a design with
  // an attendance block uses it, otherwise the control sits at the top of the
  // first guestDetails block. Either way the guest sees exactly one.
  const blocks = useMemo(() => {
    const result = [...rawBlocks];
    if (!result.some((b) => b.type === "guestDetails")) {
      const headlineIdx = result.findIndex((b) => b.type === "headline");
      result.splice(headlineIdx + 1, 0, {
        id: "__auto_guest_details__",
        type: "guestDetails",
        title: "Your details",
        subtitle: "Tell us about yourself",
        showFields: { name: true, phone: true, pax: true, remarks: true },
      });
    }
    return result;
  }, [rawBlocks]);

  // Only the first attendance / guestDetails block renders its controls, so a
  // duplicated block can't ask the same thing twice or reuse a DOM id.
  const attendanceBlockId = useMemo(
    () => blocks.find((b) => b.type === "attendance")?.id,
    [blocks]
  );
  const firstGuestDetailsBlockId = useMemo(
    () => blocks.find((b) => b.type === "guestDetails")?.id,
    [blocks]
  );

  const show = useMemo(() => resolveShowFields(blocks), [blocks]);

  // ── Questions the guest is actually asked ───────────────────────────────
  // The Questions page is the only source of truth: active means asked,
  // deactivated means not. A standalone formField block from an older design
  // keeps its own position, so its question is excluded from the asked list.
  const askedQuestions = useMemo(
    () => resolveVisibleQuestions(blocks, formFields).map(toVisibleQuestion),
    [blocks, formFields]
  );
  const standaloneByBlock = useMemo(
    () => new Map(resolveStandaloneQuestions(blocks, formFields).map((q) => [q.blockId, q])),
    [blocks, formFields]
  );
  // Everything visible in page order: the only list validation and the payload use.
  const formQuestions = useMemo(
    () => resolveFormQuestions(blocks, formFields),
    [blocks, formFields]
  );

  // ── Core fields ──────────────────────────────────────────────────────────
  // What the guest chose, kept apart from the pax text being edited. Nothing
  // is inferred from the pax field: clearing it is an error, never a decline.
  const [intent, setIntent] = useState<AttendanceIntent>("unset");
  const [guestName, setGuestName] = useState("");
  // The raw text of the field, as typed. Parsed whole at submit, never salvaged.
  const [paxInput, setPaxInput] = useState(String(PAX_MIN));
  const [countryCode, setCountryCode] = useState("+60");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [remarks, setRemarks] = useState("");
  // LEGAL_TODO item 1: dietary/health/accessibility info is the most sensitive
  // data collected here, from guests who never signed up for anything, so
  // consent has to be captured at the point of collection rather than assumed
  // from the Privacy Notice existing.
  const [consentSensitiveData, setConsentSensitiveData] = useState(false);

  // ── Custom field answers: keyed by questionId, supports string[] for multi-select ─
  // Kept when the guest flips to "Can't attend" and back, but only the
  // confirmed branch is ever serialised (see buildRsvpPayload).
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});

  // ── Validation errors ─────────────────────────────────────────────────
  const [errors, setErrors] = useState<Record<string, string>>({});
  const errorCount = Object.keys(errors).length;
  const formRef = useRef<HTMLFormElement>(null);
  const [focusTick, setFocusTick] = useState(0);

  // Simulated outcome in preview mode.
  const [previewResult, setPreviewResult] = useState<RsvpSnapshot | null>(null);

  // ── Music player state ─────────────────────────────────────────────────
  const [musicPlaying, setMusicPlaying] = useState(false);
  const audioRef = useRef<HTMLAudioElement>(null);

  const clearError = (key: string) =>
    setErrors((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });

  const setAnswer = (questionId: string, value: string) => {
    setAnswers((prev) => ({ ...prev, [questionId]: value }));
    clearError(questionId);
  };

  const toggleCheckboxAnswer = (questionId: string, option: string) => {
    setAnswers((prev) => {
      const current = prev[questionId];
      const arr: string[] = Array.isArray(current) ? current : current ? [current as string] : [];
      const next = arr.includes(option) ? arr.filter((v) => v !== option) : [...arr, option];
      return { ...prev, [questionId]: next };
    });
    clearError(questionId);
  };

  const toggleMusic = () => {
    if (!audioRef.current) return;
    if (musicPlaying) {
      audioRef.current.pause();
      setMusicPlaying(false);
    } else {
      audioRef.current.play().catch(() => {});
      setMusicPlaying(true);
    }
  };

  // Switching branch drops errors that only belonged to the branch that just
  // went away (attendance prompt, pax, party questions); identity and consent
  // errors still apply to both, and every value the guest typed stays.
  const selectIntent = (next: AttendanceIntent) => {
    setIntent(next);
    setErrors((prev) => {
      const keep: Record<string, string> = {};
      for (const k of ["guestName", "phoneNo", "consentSensitiveData"]) {
        if (prev[k]) keep[k] = prev[k];
      }
      return keep;
    });
  };

  const paxParsed = parsePaxInput(paxInput);
  const stepPax = (delta: 1 | -1) => {
    clearError("noOfPax");
    if (!paxParsed.ok) {
      setPaxInput(String(PAX_MIN));
      return;
    }
    setPaxInput(String(Math.min(PAX_MAX, Math.max(PAX_MIN, paxParsed.value + delta))));
  };

  // ── CAPTCHA (Cloudflare Turnstile) ────────────────────────────────────
  // Preview never loads it: nothing is sent, so there is nothing to verify.
  const captchaActive = isRsvpTurnstileEnabled && !isPreview;
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  // Bumping this remounts the widget to obtain a fresh single-use token after a
  // failed submit or an expiry. A used token is never sent twice.
  const [captchaNonce, setCaptchaNonce] = useState(0);
  // Set when the widget can't load (e.g. guest network blocks Cloudflare) so we can
  // show a fallback instead of leaving the guest with a silently-disabled button.
  const [captchaError, setCaptchaError] = useState(false);
  const [captchaExpired, setCaptchaExpired] = useState(false);

  // The parent keeps this component mounted on failure. Detect a finished
  // attempt (isSubmitting true to false) and refresh the widget, since the token
  // was consumed. On success the parent swaps this screen out.
  // With `sentAttempts` (the live form) the refresh follows each sent attempt
  // exactly, even one that fails before a "Sending" render. Without it (older
  // callers) the isSubmitting edge is used.
  const prevSubmittingRef = useRef(false);
  useEffect(() => {
    if (sentAttempts !== undefined) return;
    if (prevSubmittingRef.current && !isSubmitting) {
      setCaptchaToken(null);
      setCaptchaNonce((n) => n + 1);
    }
    prevSubmittingRef.current = isSubmitting;
  }, [isSubmitting, sentAttempts]);
  // A new sent attempt finished: drop the spent token and remount the widget.
  // (Adjusted during render, React's pattern for state that follows a prop.)
  const [seenAttempts, setSeenAttempts] = useState(sentAttempts);
  if (sentAttempts !== seenAttempts) {
    setSeenAttempts(sentAttempts);
    if (sentAttempts) {
      setCaptchaToken(null);
      setCaptchaNonce((n) => n + 1);
    }
  }

  // After a failed validation, move to the first problem (document order; the
  // attendance choice wins because everything else hangs off it).
  useEffect(() => {
    if (!focusTick) return;
    const root = formRef.current;
    if (!root) return;
    const target =
      root.querySelector<HTMLElement>('[data-rsvp-attendance][aria-invalid="true"]') ??
      root.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (!target) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "center" });
  }, [focusTick]);

  // ── Submit ────────────────────────────────────────────────────────────
  // Synchronous guard: a double click or a repeated Enter lands before React
  // has re-rendered `disabled`, so the ref is what makes one user action at
  // most one POST.
  const submitLock = useRef(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLock.current || isSubmitting || submitted) return;
    submitLock.current = true;
    try {
      const state: RsvpFormState = {
        intent,
        name: guestName,
        countryCode,
        phone: phoneNumber,
        paxInput,
        remarks,
        consent: consentSensitiveData,
        answers,
      };
      const errs = validateRsvpForm(state, formQuestions, show);
      setErrors(errs);
      if (Object.keys(errs).length > 0) {
        setFocusTick((n) => n + 1);
        return;
      }
      if (captchaActive && !captchaToken) return; // the status line explains why
      const payload = buildRsvpPayload(state, formQuestions, {
        eventId,
        show,
        captchaToken,
      });
      if (isPreview) {
        setPreviewResult(snapshotFromPayload(payload));
        return;
      }
      await onSubmit?.(payload);
    } finally {
      submitLock.current = false;
    }
  };

  // ── Shared input style (matches V3 designer) ─────────────────────────
  const inputCls = "w-full rounded-xl px-4 py-3 text-[13px] bg-transparent outline-none placeholder:opacity-40";

  // A mobile browser's expanded <option> list is a native OS popup that always
  // renders on the OS's own light background, so it can't be dark-themed. Every
  // <select> here sets color: clr.heading (white on the dark card), which the
  // <option>s inherit; on that native white popup the text became invisible.
  // Options need their own explicit dark color regardless of the card's theme.
  const optionStyle: React.CSSProperties = { color: "#1e293b", background: "#ffffff" };

  // ── The design's own submit button ────────────────────────────────────
  // A cta block with no external link ("#" is the designer's default) *is* the
  // submit button the host laid out. Wire that block to the form instead of
  // rendering a dead button plus a second auto-appended one below it.
  const submitCtaId = useMemo(
    () => blocks.find((b) => b.type === "cta" && (!b.href || b.href === "#"))?.id ?? null,
    [blocks]
  );

  const submitDisabled = isSubmitting || !!submitted || (captchaActive && !captchaToken);

  const captchaSection = captchaActive ? (
    <div className="flex flex-col items-center gap-2 pt-2">
      <TurnstileWidget
        key={captchaNonce}
        action="rsvp"
        siteKey={TURNSTILE_SITE_KEY_RSVP}
        onVerify={(t) => { setCaptchaToken(t); setCaptchaError(false); setCaptchaExpired(false); }}
        onExpire={() => { setCaptchaToken(null); setCaptchaExpired(true); setCaptchaNonce((n) => n + 1); }}
        onError={() => { setCaptchaToken(null); setCaptchaError(true); }}
      />
      {/* The button is disabled until a token arrives, so say why and what to do. */}
      {captchaError ? (
        <p data-testid="rsvp-captcha-status" className="text-center text-xs text-rose-400">
          We couldn't load the verification. Check your connection or turn off any
          ad/tracker blocker, then{" "}
          <button
            type="button"
            className="underline underline-offset-2"
            onClick={() => { setCaptchaError(false); setCaptchaNonce((n) => n + 1); }}
          >
            try again
          </button>
          .
        </p>
      ) : !captchaToken ? (
        <p data-testid="rsvp-captcha-status" className="text-center text-xs text-white/60">
          {captchaExpired
            ? "The verification expired. Please wait for a new check to finish."
            : "Waiting for the verification to finish..."}
        </p>
      ) : null}
    </div>
  ) : null;

  // Error count, and the reason the last attempt did not go through. Rendered
  // next to whichever button submits.
  const submitFeedback =
    errorCount > 0 || submitError ? (
      <div className="space-y-2 text-center">
        {errorCount > 0 && (
          <p role="alert" data-testid="rsvp-error-summary" className="text-xs font-semibold text-rose-400">
            {errorCount === 1 ? "1 thing needs your attention" : `${errorCount} things need your attention`}
          </p>
        )}
        {submitError && (
          <p
            role="alert"
            data-testid="rsvp-submit-error"
            data-kind={submitError.kind}
            className="text-xs text-rose-400"
          >
            {submitError.message}
          </p>
        )}
      </div>
    ) : null;

  // ── Field helpers: ids, aria wiring, inline errors ────────────────────
  const fid = (k: string) => `rsvp-f-${k}`;
  const eid = (k: string) => `rsvp-e-${k}`;
  const invalidProps = (k: string, extraDescribedBy?: string) => ({
    "aria-invalid": errors[k] ? (true as const) : undefined,
    "aria-describedby":
      [errors[k] ? eid(k) : "", extraDescribedBy ?? ""].filter(Boolean).join(" ") || undefined,
  });
  const fieldError = (k: string) =>
    errors[k] ? (
      <p id={eid(k)} data-testid={`rsvp-error-${k}`} className="text-[11px] mt-1 text-rose-400">
        {errors[k]}
      </p>
    ) : null;

  // ── One question, shared by standalone blocks and the asked list ─────
  const renderQuestion = (
    q: VisibleQuestion,
    clr: ReturnType<typeof getColorScheme>,
    variant: "block" | "inline"
  ) => {
    const id = q.id;
    const labelId = `rsvp-l-${id}`;
    const hintId = `rsvp-h-${id}`;
    const current = answers[id];
    const checkedValues: string[] = Array.isArray(current) ? current : current ? [current] : [];
    const isCheckboxGroup = q.typeKey === "checkbox" && q.options.length > 0;
    const isRadioGroup = q.typeKey === "radio" && q.options.length > 0;
    const isSelect = q.typeKey === "select";
    const borderColor = errors[id] ? "#f43f5e" : clr.inputBdr;
    const controlStyle = { background: clr.inputBg, border: `1px solid ${borderColor}`, color: clr.heading };
    const labelCls =
      variant === "block"
        ? "block text-[11px] font-bold uppercase tracking-wider mb-2"
        : "block text-[11px] font-semibold";
    const labelStyle = { color: variant === "block" ? clr.muted : clr.body };
    const star = q.required ? (
      <span aria-hidden className="ml-1" style={{ color: accentColor }}>*</span>
    ) : null;
    const describedBy = q.hint ? hintId : undefined;
    const groupCls = "flex flex-wrap gap-x-4 gap-y-1.5 rounded outline-none scroll-mt-24";

    return (
      <div key={id} className="space-y-1.5" data-question-id={id}>
        {isCheckboxGroup || isRadioGroup ? (
          <span id={labelId} className={labelCls} style={labelStyle}>{q.label}{star}</span>
        ) : (
          <label htmlFor={fid(id)} className={labelCls} style={labelStyle}>{q.label}{star}</label>
        )}
        {isCheckboxGroup ? (
          <div
            id={fid(id)}
            role="group"
            aria-labelledby={labelId}
            tabIndex={-1}
            className={groupCls}
            {...invalidProps(id, describedBy)}
          >
            {q.options.map((opt) => (
              <label key={opt} className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={checkedValues.includes(opt)}
                  onChange={() => toggleCheckboxAnswer(id, opt)}
                  className="h-4 w-4 rounded"
                  style={{ accentColor }}
                />
                <span className="text-[13px]" style={{ color: clr.body }}>{opt}</span>
              </label>
            ))}
          </div>
        ) : isRadioGroup ? (
          <div
            id={fid(id)}
            role="radiogroup"
            aria-labelledby={labelId}
            aria-required={q.required || undefined}
            tabIndex={-1}
            className={groupCls}
            {...invalidProps(id, describedBy)}
          >
            {q.options.map((opt) => (
              <label key={opt} className="flex cursor-pointer items-center gap-2">
                <input
                  type="radio"
                  name={`rsvp-q-${id}`}
                  checked={current === opt}
                  onChange={() => setAnswer(id, opt)}
                  className="h-4 w-4"
                  style={{ accentColor }}
                />
                <span className="text-[13px]" style={{ color: clr.body }}>{opt}</span>
              </label>
            ))}
          </div>
        ) : isSelect ? (
          <select
            id={fid(id)}
            value={(current as string) ?? ""}
            onChange={(e) => setAnswer(id, e.target.value)}
            className={inputCls}
            style={controlStyle}
            {...invalidProps(id, describedBy)}
          >
            <option value="" style={optionStyle}>{q.placeholder || "Select..."}</option>
            {q.options.map((opt) => (
              <option key={opt} value={opt} style={optionStyle}>{opt}</option>
            ))}
          </select>
        ) : (
          <input
            id={fid(id)}
            type={htmlInputType(q.typeKey)}
            value={(current as string) ?? ""}
            onChange={(e) => setAnswer(id, e.target.value)}
            placeholder={q.placeholder || (variant === "block" ? "Guest response here..." : q.label)}
            className={inputCls}
            style={controlStyle}
            {...invalidProps(id, describedBy)}
          />
        )}
        {q.hint && <p id={hintId} className="text-[10px]" style={{ color: clr.faint }}>{q.hint}</p>}
        {fieldError(id)}
      </div>
    );
  };

  // ── The one attendance control ───────────────────────────────────────
  const attendanceControl = (
    clr: ReturnType<typeof getColorScheme>,
    title: string,
    subtitle?: string
  ) => {
    const options: Array<{ value: "attending" | "declined"; label: string }> = [
      { value: "attending", label: "Attending" },
      { value: "declined", label: "Can't attend" },
    ];
    return (
      <div>
        <p id="rsvp-attendance-label" className="text-[13px] font-semibold mb-1" style={{ color: clr.heading }}>
          {title}
        </p>
        {subtitle && <p className="text-xs mb-2" style={{ color: clr.muted }}>{subtitle}</p>}
        <p className="text-[11px] mb-3" style={{ color: clr.body, opacity: 0.7 }}>
          One reply covers your entire party.
        </p>
        <div
          id={fid("attendance")}
          data-rsvp-attendance
          role="radiogroup"
          aria-labelledby="rsvp-attendance-label"
          aria-required="true"
          tabIndex={-1}
          className="grid grid-cols-2 gap-2 rounded-xl outline-none scroll-mt-24"
          {...invalidProps("attendance")}
        >
          {options.map(({ value, label }) => {
            const selected = intent === value;
            return (
              <label
                key={value}
                className="relative flex cursor-pointer items-center justify-center rounded-xl px-3 py-3 text-[13px] font-semibold transition-colors focus-within:ring-2 focus-within:ring-sky-400"
                style={{
                  background: selected ? `${accentColor}33` : clr.inputBg,
                  border: `1px solid ${errors.attendance ? "#f43f5e" : selected ? accentColor : clr.inputBdr}`,
                  color: clr.heading,
                }}
              >
                <input
                  type="radio"
                  name="rsvp-attendance"
                  value={value}
                  checked={selected}
                  onChange={() => selectIntent(value)}
                  className="sr-only"
                />
                {label}
              </label>
            );
          })}
        </div>
        {fieldError("attendance")}
      </div>
    );
  };

  // ── Render a single design block ──────────────────────────────────────
  const renderBlock = (block: RsvpBlock): React.ReactNode => {
    const bgImages = block.background?.images ?? [];
    const activeBg =
      bgImages.find((img) => img.id === block.background?.activeImageId) ??
      bgImages[0] ??
      block.sectionImage;
    const overlayStrength = block.background?.overlay ?? 0.35;

    const sectionStyle: React.CSSProperties = activeBg?.src
      ? {
          backgroundImage: `linear-gradient(rgba(15,23,42,${overlayStrength}),rgba(15,23,42,${overlayStrength})),url(${activeBg.src})`,
          backgroundSize: "cover",
          backgroundPosition: "center",
          backgroundAttachment: "scroll",
        }
      : {};

    // Adaptive colors: if block has a background image, force dark scheme
    const isLight = activeBg?.src ? false : globalIsLight;
    const clr = getColorScheme(isLight);

    let inner: React.ReactNode = null;

    if (block.type === "headline") {
      inner = (
        <div className={`px-8 py-14 text-${block.align ?? "center"}`} style={{ fontFamily: block.fontFamily || "Georgia, 'Times New Roman', serif" }}>
          <h2 className="text-[2.2rem] font-normal leading-[1.15] mb-2" style={{ color: clr.heading, letterSpacing: "-0.01em" }}>
            {block.title || "Your Headline"}
          </h2>
          {block.subtitle && (
            <p className="text-[13px] leading-relaxed mt-3 max-w-[85%] mx-auto" style={{ color: clr.body }}>{block.subtitle}</p>
          )}
          <div className="w-12 h-px mx-auto mt-7" style={{ background: `linear-gradient(90deg, transparent, ${accentColor}88, transparent)` }} />
        </div>
      );
    } else if (block.type === "text") {
      inner = (
        <div className={`px-8 py-6 text-${block.align ?? "left"}`} style={{ fontFamily: block.fontFamily || undefined }}>
          <p className="text-[13px] leading-[1.7]" style={{ color: block.muted ? clr.muted : clr.body }}>
            {block.body}
          </p>
        </div>
      );
    } else if (block.type === "info") {
      inner = (
        <div className="px-8 py-5 flex justify-center">
          <div className="inline-flex items-center gap-3 rounded-full px-5 py-2.5 backdrop-blur-sm" style={{ background: clr.pillBg, border: `1px solid ${clr.pillBorder}` }}>
            <span className="text-[11px] font-bold uppercase tracking-widest" style={{ color: clr.body }}>{block.label || "Highlight"}</span>
            <span className="w-px h-3 shrink-0" style={{ background: clr.pillBorder }} />
            <span className="text-[11px]" style={{ color: clr.muted }}>{block.content || "Value"}</span>
          </div>
        </div>
      );
    } else if (block.type === "attendance") {
      // Only the first attendance block carries the control. After a confirmed
      // reply the form is gone (see the note in the guestDetails block).
      if (block.id !== attendanceBlockId || submitted) return null;
      inner = (
        <div className="px-8 py-8">
          {attendanceControl(clr, block.title || "Will you be joining us?", block.subtitle)}
        </div>
      );
    } else if (block.type === "guestDetails") {
      // Duplicated blocks would repeat every input and DOM id; the first one is the form.
      if (block.id !== firstGuestDetailsBlockId) return null;
      const attending = intent === "attending";

      if (submitted) {
        inner = (
          <div data-testid="rsvp-replied-note" role="status" className="px-8 py-10 text-center space-y-2">
            <p className="text-[13px] font-semibold" style={{ color: clr.heading }}>
              You've already replied
            </p>
            <p className="text-xs leading-relaxed" style={{ color: clr.body }}>
              {successMessage(submitted)}
            </p>
            <p className="text-[11px]" style={{ color: clr.muted }}>
              To change your reply, please contact the host.
            </p>
          </div>
        );
      } else {
        inner = (
          <div className="px-8 py-8">
            <p className="text-[13px] font-semibold mb-1" style={{ color: clr.heading }}>{block.title || "Guest Information"}</p>
            {block.subtitle && <p className="text-xs mb-4" style={{ color: clr.muted }}>{block.subtitle}</p>}
            {!block.subtitle && <div className="mb-4" />}

            {/* No attendance block in the design: the choice leads this card. */}
            {!attendanceBlockId && <div className="mb-5">{attendanceControl(clr, "Will you be joining us?")}</div>}

            <div className="space-y-2">
              {show.name && (
                <div>
                  <input
                    id={fid("guestName")}
                    type="text"
                    aria-label="Full name"
                    autoComplete="name"
                    value={guestName}
                    onChange={(e) => { setGuestName(e.target.value); clearError("guestName"); }}
                    placeholder="Full name"
                    className={inputCls}
                    style={{ background: clr.inputBg, border: `1px solid ${errors.guestName ? "#f43f5e" : clr.inputBdr}`, color: clr.heading }}
                    {...invalidProps("guestName")}
                  />
                  {fieldError("guestName")}
                </div>
              )}
              {show.phone && (
                <div>
                  <div className="flex gap-2">
                    <select
                      aria-label="Country code"
                      value={countryCode}
                      onChange={(e) => {
                        const code = e.target.value;
                        setCountryCode(code);
                        setPhoneNumber((p) => sanitizePhoneInput(code, p));
                      }}
                      className="w-[5.5rem] shrink-0 rounded-xl px-2 py-3 text-[13px] bg-transparent outline-none"
                      style={{ background: clr.inputBg, border: `1px solid ${clr.inputBdr}`, color: clr.heading }}
                    >
                      {COUNTRY_CODES.map(({ code, label }) => (
                        <option key={code} value={code} style={optionStyle}>{label}</option>
                      ))}
                    </select>
                    <input
                      id={fid("phoneNo")}
                      type="tel"
                      inputMode="numeric"
                      aria-label="Phone number"
                      autoComplete="tel-national"
                      value={phoneNumber}
                      // Digits only. A pasted "+60..." under +60 loses its prefix so
                      // the country code is never sent twice.
                      onChange={(e) => { setPhoneNumber(sanitizePhoneInput(countryCode, e.target.value)); clearError("phoneNo"); }}
                      placeholder="Phone number"
                      className={inputCls}
                      style={{ background: clr.inputBg, border: `1px solid ${errors.phoneNo ? "#f43f5e" : clr.inputBdr}`, color: clr.heading }}
                      {...invalidProps("phoneNo")}
                    />
                  </div>
                  {fieldError("phoneNo")}
                </div>
              )}

              {/* Party size: attending only. */}
              {attending && show.pax && (
                <div data-testid="rsvp-pax">
                  <label htmlFor={fid("noOfPax")} className="block text-[11px] font-semibold mb-1.5" style={{ color: clr.body }}>
                    Total attending, including you
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      aria-label="Fewer guests"
                      disabled={paxParsed.ok && paxParsed.value <= PAX_MIN}
                      onClick={() => stepPax(-1)}
                      className="h-11 w-11 shrink-0 rounded-xl text-lg font-semibold disabled:opacity-30"
                      style={{ background: clr.inputBg, border: `1px solid ${clr.inputBdr}`, color: clr.heading }}
                    >
                      {"\u2212"}
                    </button>
                    <input
                      id={fid("noOfPax")}
                      // Plain text, not type="number": no native spinner, and the raw
                      // text is kept so "1e1" or "2a3" can be refused instead of coerced.
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      value={paxInput}
                      onChange={(e) => { setPaxInput(e.target.value); clearError("noOfPax"); }}
                      className={`${inputCls} text-center`}
                      style={{ background: clr.inputBg, border: `1px solid ${errors.noOfPax ? "#f43f5e" : clr.inputBdr}`, color: clr.heading }}
                      {...invalidProps("noOfPax")}
                    />
                    <button
                      type="button"
                      aria-label="More guests"
                      disabled={paxParsed.ok && paxParsed.value >= PAX_MAX}
                      onClick={() => stepPax(1)}
                      className="h-11 w-11 shrink-0 rounded-xl text-lg font-semibold disabled:opacity-30"
                      style={{ background: clr.inputBg, border: `1px solid ${clr.inputBdr}`, color: clr.heading }}
                    >
                      +
                    </button>
                  </div>
                  {fieldError("noOfPax")}
                </div>
              )}
              {/* A design with no pax field: a single guest, said out loud. */}
              {attending && !show.pax && (
                <p data-testid="rsvp-pax-fixed" className="text-[13px]" style={{ color: clr.body }}>
                  Attending: {guestCountLabel(1)}
                </p>
              )}
            </div>

            {/* Party questions: attending only, live from the Questions page. Only
                the first guestDetails block renders them. */}
            {attending && askedQuestions.length > 0 && (
              <div className="mt-5 pt-5 border-t space-y-3" style={{ borderColor: clr.inputBdr }}>
                <p className="text-[10px] uppercase tracking-[0.28em] font-semibold" style={{ color: accentColor }}>
                  Additional questions
                </p>
                {askedQuestions.map((q) => renderQuestion(q, clr, "inline"))}
              </div>
            )}

            {show.remarks && (
              <div className="mt-4">
                <input
                  id={fid("remarks")}
                  type="text"
                  aria-label="Remarks"
                  value={remarks}
                  onChange={(e) => {
                    const next = e.target.value;
                    setRemarks(next);
                    clearError("remarks");
                    clearError("consentSensitiveData");
                    // The tick is a record that consent was given for what was
                    // typed, not a standing preference — clearing the field
                    // must clear it too, or an empty remarks field could ship
                    // with "consent: true" attached to nothing.
                    if (!next.trim()) setConsentSensitiveData(false);
                  }}
                  placeholder="Remarks — dietary, allergies or accessibility needs (optional)"
                  className={inputCls}
                  style={{ background: clr.inputBg, border: `1px solid ${clr.inputBdr}`, color: clr.heading }}
                />
                <p className="text-[11px] mt-1.5 leading-snug" style={{ color: clr.body, opacity: 0.65 }}>
                  Optional. If you share dietary, health or accessibility information, it's
                  processed by the event organiser and MYBigDay only to manage your
                  attendance and event arrangements.
                </p>
                {remarks.trim() && (
                  <label className="mt-2 flex cursor-pointer items-start gap-2">
                    <input
                      id={fid("consentSensitiveData")}
                      type="checkbox"
                      checked={consentSensitiveData}
                      onChange={(e) => { setConsentSensitiveData(e.target.checked); clearError("consentSensitiveData"); }}
                      className="mt-0.5 h-4 w-4 rounded flex-shrink-0"
                      style={{ accentColor }}
                      {...invalidProps("consentSensitiveData")}
                    />
                    <span className="text-[12px]" style={{ color: clr.body }}>
                      I consent to the processing of the dietary, health or
                      accessibility information I provided above.
                    </span>
                  </label>
                )}
                {fieldError("consentSensitiveData")}
              </div>
            )}
          </div>
        );
      }
    } else if (block.type === "formField") {
      // A legacy standalone question keeps its designed position, but only
      // while it applies: attending, active, and not a repeat of an earlier block.
      if (submitted || intent !== "attending") return null;
      const q = standaloneByBlock.get(block.id);
      if (!q) return null;
      inner = <div className="px-8 py-5">{renderQuestion(q, clr, "block")}</div>;
    } else if (block.type === "cta") {
      // This block submits the form when it has no external link (see submitCtaId).
      const isSubmitCta = block.id === submitCtaId;
      if (isSubmitCta && submitted) return null;
      const alignCls =
        block.align === "center" ? "justify-center" : block.align === "right" ? "justify-end" : "justify-start";
      inner = (
        <div className="px-8 py-8 space-y-4">
          {/* The captcha belongs directly above whichever button submits */}
          {isSubmitCta && captchaSection}
          {isSubmitCta && submitFeedback}
          <div className={`flex ${alignCls}`}>
            {block.href && block.href !== "#" ? (
              <a
                href={block.href}
                target="_blank"
                rel="noreferrer"
                className="rounded-full px-10 py-3.5 text-sm font-semibold transition-shadow hover:opacity-90"
                style={{
                  background: block.ctaColor ?? accentColor,
                  color: block.ctaTextColor ?? "#fff",
                  boxShadow: `0 4px 14px ${block.ctaColor ?? accentColor}44`,
                }}
              >
                {block.label}
              </a>
            ) : (
              <button
                type={isSubmitCta ? "submit" : "button"}
                disabled={isSubmitCta && submitDisabled}
                aria-busy={isSubmitCta && isSubmitting ? true : undefined}
                className="flex items-center justify-center gap-2 rounded-full px-10 py-3.5 text-sm font-semibold transition-shadow hover:opacity-90 disabled:opacity-60"
                style={{
                  background: block.ctaColor ?? accentColor,
                  color: block.ctaTextColor ?? "#fff",
                  boxShadow: `0 4px 14px ${block.ctaColor ?? accentColor}44`,
                }}
              >
                {isSubmitCta && isSubmitting && <Spinner />}
                {isSubmitCta && isSubmitting
                  ? "Sending..."
                  : block.label || design.submitButtonLabel || "Submit RSVP"}
              </button>
            )}
          </div>
        </div>
      );
    } else if (block.type === "image") {
      const active = block.images.find((img) => img.id === block.activeImageId) ?? block.images[0];
      const ratio = block.height === "tall" ? "4 / 3" : block.height === "short" ? "16 / 5" : "16 / 7";
      inner = (
        <div style={{ aspectRatio: ratio }} className="overflow-hidden">
          {active?.src ? (
            <img src={active.src} alt={active.alt ?? ""} className="w-full h-full object-cover" loading="lazy" />
          ) : null}
        </div>
      );
    } else if (block.type === "eventDetails") {
      const showDate = block.showDate ?? true;
      const showTime = block.showTime ?? true;
      const showLocation = block.showLocation ?? true;

      const formattedDate = eventDate
        ? (() => { try { return new Date(eventDate).toLocaleDateString("en-US", { weekday: "long", day: "numeric", month: "long", year: "numeric" }); } catch { return eventDate; } })()
        : "Date TBC";
      const formattedTime = formatEventTime(eventDate, eventTime) || "Time TBC";
      const location = eventLocation || "Venue TBC";

      const cards = [
        showDate     && { icon: "\uD83D\uDCC5", label: "Date",  value: formattedDate },
        showTime     && { icon: "\u23F0", label: "Time",  value: formattedTime },
        showLocation && { icon: "\uD83D\uDCCD", label: "Venue", value: location },
      ].filter(Boolean) as { icon: string; label: string; value: string }[];

      inner = (
        <div className="px-6 py-10 text-center">
          {block.title && <p className="text-[13px] font-semibold mb-5" style={{ color: clr.body }}>{block.title}</p>}
          <div className="flex gap-2.5 justify-center flex-wrap">
            {cards.map(({ icon, label, value }) => (
              <div key={label} className="flex-1 min-w-[85px] max-w-[150px] rounded-2xl px-3 py-4" style={{ background: clr.pillBg, border: `1px solid ${clr.pillBorder}` }}>
                <div className="text-xl mb-1.5">{icon}</div>
                <div className="text-[9px] font-bold uppercase tracking-widest mb-1" style={{ color: accentColor }}>{label}</div>
                <div className="text-[11px] font-semibold leading-snug" style={{ color: clr.heading }}>{value}</div>
              </div>
            ))}
          </div>
        </div>
      );
    } else if (block.type === "countdown") {
      const targetDate = block.targetDate ?? eventDate;
      inner = <CountdownDisplay targetDate={targetDate} label={block.label} accentColor={accentColor} headingColor={clr.heading} bodyColor={clr.body} />;
    } else if (block.type === "map") {
      const address = block.address ?? eventLocation ?? "";
      const mapLabel = block.mapLabel ?? "Venue";
      const showDirections = block.showDirections ?? true;
      const hasAddress = !!address;
      const embedUrl = `https://maps.google.com/maps?q=${encodeURIComponent(address)}&output=embed&hl=en`;
      inner = (
        <div className="relative overflow-hidden" style={{ aspectRatio: "16 / 7" }}>
          {hasAddress ? (
            <iframe title="Venue map" src={embedUrl} className="absolute inset-0 w-full h-full border-0" loading="lazy" referrerPolicy="no-referrer-when-downgrade" />
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2" style={{ background: isLight ? "#e8ebe0" : "#1a2035" }}>
              <span className="text-3xl opacity-30">{"\uD83D\uDCCD"}</span>
              <p className="text-xs text-center px-6" style={{ color: clr.muted }}>No address provided</p>
            </div>
          )}
          {hasAddress && (
            <div className="absolute bottom-3 left-0 right-0 flex flex-col items-center gap-1.5">
              <div className="rounded-xl px-4 py-2 text-center shadow-lg" style={{ background: isLight ? "rgba(255,255,255,0.92)" : "rgba(15,23,42,0.85)", border: `1px solid ${clr.pillBorder}` }}>
                <p className="text-[9px] font-bold uppercase tracking-widest mb-0.5" style={{ color: accentColor }}>{mapLabel}</p>
                <p className="text-xs font-semibold" style={{ color: clr.heading }}>{address}</p>
              </div>
              {showDirections && (
                <a
                  href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[10px] font-semibold underline"
                  style={{ color: accentColor }}
                >
                  Get Directions
                </a>
              )}
            </div>
          )}
        </div>
      );
    }

    if (!inner) return null;

    if (isFlush) {
      return (
        <section key={block.id} className="relative overflow-hidden" style={sectionStyle}>
          {inner}
          <div className="h-px" style={{ background: "rgba(255,255,255,0.04)" }} />
        </section>
      );
    }

    return (
      <section
        key={block.id}
        className={`relative overflow-hidden rounded-3xl border border-white/10 bg-white/5 p-6 shadow-xl ring-1 ring-white/5 backdrop-blur-sm transition duration-500 hover:-translate-y-1 ${
          ""
        }`}
        style={sectionStyle}
      >
        {inner}
      </section>
    );
  };

  // ── Layout ────────────────────────────────────────────────────────────
  // Simulated outcome (preview only): the same screen guests get, labelled.
  if (previewResult) {
    return (
      <RsvpSuccessScreen
        preview
        snapshot={previewResult}
        design={design}
        onBack={() => setPreviewResult(null)}
      />
    );
  }

  return (
    // Backdrop: full screen, shows on desktop around the phone frame
    <div
      className="min-h-screen sm:py-8"
      style={{
        backgroundColor: backdropColor,
        backgroundImage: previewBackdropImage ? `url(${previewBackdropImage})` : undefined,
        backgroundSize: "cover",
        backgroundPosition: "center",
        fontFamily: design.globalFontFamily || "Georgia, 'Times New Roman', serif",
      }}
    >
      {/* Invitation card, sized to a real phone viewport on desktop, full-bleed
          on an actual phone. Deliberately NO grey bezel ring: the rounded corners
          read as a printed card, the ring read as a device mock. */}
      <div
        data-testid="rsvp-card"
        className={`relative mx-auto w-full ${maxWidthCls} overflow-hidden text-white sm:rounded-[2.5rem] sm:shadow-[0_22px_64px_-14px_rgba(15,23,42,0.45)]`}
        style={{
          minHeight: "100vh",
        }}
      >
      {isPreview && (
        <div
          role="status"
          data-testid="rsvp-preview-banner"
          className="relative z-30 bg-amber-400 px-4 py-2 text-center text-xs font-semibold text-slate-900"
        >
          Preview only · No reply will be sent
        </div>
      )}
      {/* Global background */}
      <div className="absolute inset-0 pointer-events-none" aria-hidden>
        {globalBackgroundType === "color" && (
          <div className="h-full w-full" style={{ background: globalBackgroundColor }} />
        )}
        {globalBackgroundType === "image" && globalBackgroundAsset && (
          <div
            className="h-full w-full bg-cover bg-center"
            style={{ backgroundImage: `url(${globalBackgroundAsset})` }}
          />
        )}
        {globalBackgroundType === "video" && globalBackgroundAsset && (
          <video
            className="h-full w-full object-cover"
            src={globalBackgroundAsset}
            autoPlay
            loop
            muted
            playsInline
          />
        )}
        <div className="absolute inset-0" style={{ background: `rgba(15,23,42,${globalOverlay})` }} />
      </div>

      {/* Ambient music player (hidden audio + floating button) */}
      {globalMusicUrl && (
        <>
          <audio ref={audioRef} src={globalMusicUrl} loop preload="none" />
          <button
            type="button"
            onClick={toggleMusic}
            title={musicPlaying ? "Pause music" : "Play ambient music"}
            className="fixed bottom-6 right-6 z-50 flex h-12 w-12 items-center justify-center rounded-full border border-white/20 bg-black/60 text-white shadow-xl backdrop-blur-sm transition hover:bg-black/80"
            style={{ borderColor: `${accentColor}40` }}
          >
            {musicPlaying ? (
              <svg className="h-5 w-5" fill="currentColor" viewBox="0 0 24 24">
                <rect x="6" y="4" width="4" height="16" rx="1" />
                <rect x="14" y="4" width="4" height="16" rx="1" />
              </svg>
            ) : (
              <svg className="h-5 w-5 translate-x-0.5" fill="currentColor" viewBox="0 0 24 24">
                <path d="M8 5v14l11-7z" />
              </svg>
            )}
          </button>
        </>
      )}

      {/* Form */}
      <form ref={formRef} onSubmit={handleSubmit} noValidate>
        <div
          className={`relative mx-auto flex flex-col ${
            isFlush ? "" : "max-w-3xl gap-6 px-4 py-12"
          }`}
          style={
            isFlush
              ? { paddingLeft: blockMarginX, paddingRight: blockMarginX, rowGap: blockMarginY }
              : undefined
          }
        >
          {/* ── All blocks rendered inline in designed order ── */}
          {blocks.map((block) => renderBlock(block))}

          {/* ── CAPTCHA + submit: only when the design has no submit cta block
                 of its own, otherwise both render inline at that block ── */}
          {!submitCtaId && !submitted && (
            <>
              {captchaSection}
              {submitFeedback && <div className="px-8">{submitFeedback}</div>}

              <div className={`flex justify-center ${isFlush ? "py-8" : "pb-8"}`}>
                <button
                  type="submit"
                  disabled={submitDisabled}
                  aria-busy={isSubmitting ? true : undefined}
                  className="flex min-w-[220px] items-center justify-center gap-2 rounded-full px-8 py-4 text-base font-semibold shadow-xl transition hover:opacity-90 disabled:opacity-60"
                  style={{
                    background: design.submitButtonColor ?? accentColor,
                    color: design.submitButtonTextColor ?? "#0f172a",
                    boxShadow: `0 4px 14px ${design.submitButtonColor ?? accentColor}44`,
                  }}
                >
                  {isSubmitting && <Spinner />}
                  {isSubmitting ? "Sending..." : (design.submitButtonLabel || "Submit RSVP")}
                </button>
              </div>
            </>
          )}
        </div>
      </form>
      </div>{/* end phone frame */}
    </div>
  );
}
