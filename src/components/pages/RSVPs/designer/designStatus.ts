// What the designer's top bar says about the design. Pure, so it can be reasoned
// about (and tested) without rendering the editor.
//
// Every claim is driven by its own real signal; there is no shared "success"
// boolean:
//   dirty          local edits differ from the last confirmed save/load
//   savedVersion   the server confirmed this draft version (loaded or saved)
//   liveVersion    the server confirmed this version is published, or null when
//                  we do not know (a loaded draft says nothing about older
//                  versions, so "not live" is never claimed)

export type DesignPhase = "idle" | "uploading" | "saving" | "publishing";

export interface DesignStatusInput {
  phase: DesignPhase;
  /** The version being published, while phase is "publishing". */
  publishingVersion: number | null;
  dirty: boolean;
  savedVersion: number | undefined;
  liveVersion: number | null;
}

export interface DesignStatus {
  /** Main state, always present. */
  primary: string;
  /** Extra live-state note, only when the live version is known and differs. */
  secondary?: string;
  tone: "busy" | "dirty" | "draft" | "live";
}

export function describeDesignStatus(i: DesignStatusInput): DesignStatus {
  if (i.phase === "uploading") return { primary: "Uploading...", tone: "busy" };
  if (i.phase === "saving") return { primary: "Saving...", tone: "busy" };
  if (i.phase === "publishing") {
    return {
      primary: i.publishingVersion != null ? `Publishing v${i.publishingVersion}` : "Publishing...",
      tone: "busy",
    };
  }

  const unsaved = i.dirty || i.savedVersion === undefined;
  if (unsaved) {
    return {
      primary: "Unsaved changes",
      secondary: i.liveVersion != null ? `Live: v${i.liveVersion}` : undefined,
      tone: "dirty",
    };
  }
  if (i.liveVersion != null && i.liveVersion === i.savedVersion) {
    return { primary: `Published v${i.savedVersion}`, tone: "live" };
  }
  return {
    primary: `Draft saved v${i.savedVersion}`,
    secondary: i.liveVersion != null ? `Live: v${i.liveVersion}` : undefined,
    tone: "draft",
  };
}

/** The guest link for an event, or null when it has no slug (never a token URL). */
export function buildGuestUrl(slug: string | undefined | null, origin = window.location.origin): string | null {
  const s = (slug ?? "").trim();
  if (!s) return null;
  return `${origin}/rsvp/${encodeURIComponent(s)}`;
}
