// src/components/pages/Public/RSVPPublic/RsvpSuccessScreen.tsx
import type { ReactNode } from "react";
import type { RsvpDesign } from "../../../../types/rsvpDesign";
import { successMessage, type RsvpSnapshot } from "../../../../utils/rsvpForm";

interface Props {
  /** What was confirmed, fixed at submit time. */
  snapshot: RsvpSnapshot;
  design: RsvpDesign;
  /** Opens the invitation read-only; it never offers a submittable form. */
  onBack: () => void;
  /** Simulated result from the designer preview: nothing was sent. */
  preview?: boolean;
}

/** Full-screen state used while loading, when a link is bad, or when RSVP is closed. */
export function RsvpStateScreen({
  title,
  message,
  detail,
  children,
  testId,
}: {
  title: string;
  message: string;
  detail?: string;
  children?: ReactNode;
  testId?: string;
}) {
  return (
    <div
      data-testid={testId}
      className="min-h-screen flex items-center justify-center bg-slate-950 text-white px-4"
    >
      <div className="max-w-sm text-center space-y-4">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-white/5 border border-white/10">
          <svg
            className="h-8 w-8 text-white/40"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={1.5}
            aria-hidden
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M9.172 16.172a4 4 0 015.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
            />
          </svg>
        </div>
        <h1 className="text-2xl font-bold text-white">{title}</h1>
        <p className="text-sm text-white/50 leading-relaxed">{message}</p>
        {detail && <p className="text-xs text-white/30">{detail}</p>}
        {children}
      </div>
    </div>
  );
}

/** Placeholder shaped like the invitation while it loads. */
export function RsvpLoadingSkeleton() {
  return (
    <div
      data-testid="rsvp-loading"
      role="status"
      aria-label="Loading invitation"
      className="min-h-screen bg-slate-950 flex justify-center sm:py-8"
    >
      <div className="w-full max-w-[393px] animate-pulse space-y-4 px-8 py-14">
        <div className="mx-auto h-9 w-3/4 rounded-lg bg-white/10" />
        <div className="mx-auto h-4 w-1/2 rounded bg-white/10" />
        <div className="h-24 rounded-2xl bg-white/5" />
        <div className="h-11 rounded-xl bg-white/10" />
        <div className="h-11 rounded-xl bg-white/10" />
        <div className="mx-auto h-12 w-40 rounded-full bg-white/10" />
      </div>
    </div>
  );
}

export default function RsvpSuccessScreen({ snapshot, design, onBack, preview = false }: Props) {
  const accentColor = design.accentColor ?? "#f97316";

  return (
    <div className="relative min-h-screen overflow-hidden bg-slate-950 flex items-center justify-center px-4 text-white">
      {/* Background */}
      <div className="absolute inset-0 pointer-events-none" aria-hidden>
        {design.globalBackgroundType === "color" && (
          <div className="h-full w-full" style={{ background: design.globalBackgroundColor }} />
        )}
        {design.globalBackgroundType === "image" && design.globalBackgroundAsset && (
          <div
            className="h-full w-full bg-cover bg-center"
            style={{ backgroundImage: `url(${design.globalBackgroundAsset})` }}
          />
        )}
        {design.globalBackgroundType === "video" && design.globalBackgroundAsset && (
          <video
            className="h-full w-full object-cover"
            src={design.globalBackgroundAsset}
            autoPlay
            loop
            muted
            playsInline
          />
        )}
        <div
          className="absolute inset-0"
          style={{ background: `rgba(15,23,42,${design.globalOverlay})` }}
        />
      </div>

      {preview && (
        <div
          role="status"
          className="absolute inset-x-0 top-0 z-20 bg-amber-400 px-4 py-2 text-center text-xs font-semibold text-slate-900"
        >
          Preview only · No reply was sent
        </div>
      )}

      {/* Card */}
      <div
        data-testid="rsvp-success"
        data-status={snapshot.status}
        className="relative z-10 max-w-md w-full text-center space-y-8"
      >
        {/* Animated checkmark */}
        <div
          className="mx-auto flex h-24 w-24 items-center justify-center rounded-full border-2"
          style={{
            background: `${accentColor}20`,
            borderColor: `${accentColor}50`,
          }}
        >
          <svg
            className="h-12 w-12"
            style={{ color: accentColor }}
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2.5}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
          </svg>
        </div>

        {/* Message */}
        <div className="space-y-3" role="status">
          <h1 className="text-3xl font-extrabold text-white drop-shadow break-words">
            {successMessage(snapshot)}
          </h1>
          <p className="text-lg text-white/80">
            {preview ? "This is how your guests will see it." : "Your RSVP has been received."}
          </p>
          {snapshot.status === "attending" && (
            <p className="text-sm text-white/50 leading-relaxed">
              We're looking forward to celebrating with you.
            </p>
          )}
        </div>

        {/* Accent divider */}
        <div
          className="mx-auto h-px w-16 rounded-full opacity-50"
          style={{ background: accentColor }}
        />

        {snapshot.status === "attending" && (
          <p className="text-xs uppercase tracking-[0.2em] text-white/40">
            See you soon
          </p>
        )}

        <button
          type="button"
          onClick={onBack}
          className="mt-2 text-sm underline underline-offset-4 text-white/50 hover:text-white/80 transition-colors"
        >
          {preview ? "Back to the form" : "View invitation"}
        </button>
      </div>
    </div>
  );
}
