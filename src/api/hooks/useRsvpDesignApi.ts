// src/api/hooks/useRsvpDesignApi.ts
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import client from "../client";
import { RsvpDesignEndpoints } from "../endpoints";
import type {
  ApiRsvpDesign,
  ApiRsvpDesignResponse,
  RsvpDesign,
} from "../../types/rsvpDesign";
import { mapToBackendPayload, mapToFrontendDesign } from "../../utils/rsvpDesignMapper";
import { trackAction } from "../../utils/analytics";
import { envelopeError, isSuccessEnvelope } from "../../utils/apiEnvelope";
import { DESIGNER_MISMATCH_MESSAGE, isDesignerMismatch } from "../../utils/designerMismatch";

/**
 * Why loading the saved design failed. The designer must tell these apart from
 * "there is no design yet": only a CONFIRMED absence may seed a starter template,
 * because saving a starter over a design that merely failed to load destroys it.
 */
export type RsvpDesignLoadErrorKind = "auth" | "network" | "server" | "envelope";

export class RsvpDesignLoadError extends Error {
  kind: RsvpDesignLoadErrorKind;
  status?: number;
  constructor(kind: RsvpDesignLoadErrorKind, message: string, status?: number) {
    super(message);
    this.name = "RsvpDesignLoadError";
    this.kind = kind;
    this.status = status;
  }
}

/** A loaded design plus the server's own bookkeeping the editor needs. */
export type LoadedRsvpDesign = Partial<RsvpDesign> & { updatedAt?: string };

function isEmptyPayload(v: unknown): boolean {
  if (v == null) return true;
  if (Array.isArray(v)) return v.length === 0;
  return typeof v === "object" && Object.keys(v as object).length === 0;
}

/**
 * Fetch the LATEST design for an event (draft included), or null when the
 * server confirms there is none. Always hits the network (no cache), so the
 * designer can use it to check for a newer version right before saving.
 *
 * null  = confirmed no design: HTTP 404, or a successful envelope with no data.
 * throw = anything else, as RsvpDesignLoadError. In particular a 200 envelope
 *         with isSuccess:false is an error, never "no design" (a 404 status
 *         inside the envelope is the one exception: that is the server saying
 *         there is nothing there).
 */
export async function fetchRsvpDesign(eventGuid: string): Promise<LoadedRsvpDesign | null> {
  let body: Record<string, unknown> | null | undefined;
  try {
    const response = await client.get(RsvpDesignEndpoints.get(eventGuid));
    body = response.data;
  } catch (error: unknown) {
    const err = error as { response?: { status?: number } } | null;
    const status: number | undefined = err?.response?.status;
    if (status === 404) return null;
    if (status === 401 || status === 403) {
      throw new RsvpDesignLoadError("auth", "You are not allowed to load this design.", status);
    }
    if (!err?.response) {
      throw new RsvpDesignLoadError("network", "Could not reach the server.");
    }
    throw new RsvpDesignLoadError("server", "The server could not load the saved design.", status);
  }

  const obj: Record<string, unknown> | null =
    body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  const isEnvelope = !!obj && "isSuccess" in obj;
  if (obj && isEnvelope && obj.isSuccess === false) {
    if (Number(obj.statusCode) === 404) return null;
    throw new RsvpDesignLoadError(
      "envelope",
      envelopeError(obj) ?? "The server could not load the saved design.",
      Number(obj.statusCode) || undefined
    );
  }

  // Wrapped format { isSuccess, data } or a bare design.
  const payload: unknown = obj && (isEnvelope || "data" in obj) ? obj.data : body;
  if (isEmptyPayload(payload)) {
    // Explicitly empty, but only trustworthy when the server said it succeeded.
    // The backend answers HTTP 404 for "no design"; a bare [] or {} is not a
    // shape it sends, so it is treated as unreadable rather than as "none".
    if (isEnvelope && obj?.isSuccess === true) return null;
    throw new RsvpDesignLoadError("envelope", "The server returned an empty answer.");
  }
  if (!(payload as { design?: unknown }).design) {
    throw new RsvpDesignLoadError("envelope", "The server returned a design we could not read.");
  }

  const api = payload as ApiRsvpDesign;
  return { ...mapToFrontendDesign(api), updatedAt: api.lastUpdated ?? api.createdDate };
}

/**
 * Fetch RSVP Design for an event
 * Returns the design data transformed to frontend format, null when the server
 * confirms there is none, and an error (never null) when it could not tell.
 */
export function useRsvpDesign(eventGuid: string) {
  return useQuery<LoadedRsvpDesign | null, RsvpDesignLoadError>({
    queryKey: ["rsvpDesign", eventGuid],
    queryFn: () => fetchRsvpDesign(eventGuid),
    enabled: Boolean(eventGuid),
    staleTime: 5 * 60_000, // Cache for 5 minutes
    // Auth failures will not fix themselves; a transient one gets one more go.
    retry: (count, err) => err?.kind !== "auth" && err?.kind !== "envelope" && count < 1,
  });
}

/**
 * Why a design write (save or publish) did not produce a confirmed result.
 *   refused : the server answered with an explicit business refusal.
 *   unknown : HTTP 200 but not a positive confirmation (empty body, HTML, {},
 *             a success envelope without the expected data). The write may or
 *             may not have happened, so the caller must not show success, fire
 *             success analytics, or move to the next step.
 * `message` is safe to show the host.
 */
export type RsvpDesignWriteErrorKind = "refused" | "unknown";

export class RsvpDesignWriteError extends Error {
  readonly kind: RsvpDesignWriteErrorKind;
  constructor(kind: RsvpDesignWriteErrorKind, message: string) {
    super(message);
    this.name = "RsvpDesignWriteError";
    this.kind = kind;
  }
}

const MSG_WRITE_UNKNOWN =
  "The server's answer could not be confirmed. Check the saved design before trying again.";

function writeError(body: unknown, what: string): RsvpDesignWriteError {
  const refusal = envelopeError(body);
  if (refusal) return new RsvpDesignWriteError("refused", refusal);
  return new RsvpDesignWriteError("unknown", `${what}: ${MSG_WRITE_UNKNOWN}`);
}

/**
 * Save contract: a success envelope (isSuccess true, no failing statusCode or
 * errorCode) whose data.version is a positive integer. Returns that version.
 * Throws RsvpDesignWriteError otherwise, so a business refusal that happens to
 * carry a version, or a bare 200, is never read as a saved draft.
 */
export function assertDesignSaved(body: unknown): number {
  if (!isSuccessEnvelope(body)) throw writeError(body, "Save not confirmed");
  const v = (body.data as { version?: unknown } | null | undefined)?.version;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1) {
    throw new RsvpDesignWriteError("unknown", `Save not confirmed: ${MSG_WRITE_UNKNOWN}`);
  }
  return v;
}

/**
 * Publish contract: a success envelope whose data is exactly `true`
 * (RsvpDesignService.PublishAsync returns ApiResponse<bool> true). Anything
 * else throws RsvpDesignWriteError.
 */
export function assertDesignPublished(body: unknown): void {
  if (!isSuccessEnvelope(body)) throw writeError(body, "Publish not confirmed");
  if (body.data === false) {
    throw new RsvpDesignWriteError("refused", "The server did not publish this version.");
  }
  if (body.data !== true) {
    throw new RsvpDesignWriteError("unknown", `Publish not confirmed: ${MSG_WRITE_UNKNOWN}`);
  }
}

/**
 * Save or update RSVP Design
 *
 * Resolves only on a confirmed save (see assertDesignSaved): data.version is
 * then a positive integer. Rejects with RsvpDesignWriteError otherwise.
 * Accepts frontend design state and transforms it to backend payload
 */
export function useSaveRsvpDesign(eventGuid: string) {
  const qc = useQueryClient();

  return useMutation<
    ApiRsvpDesignResponse,
    Error,
    {
      design: RsvpDesign;
      isPublished?: boolean;
      isDraft?: boolean;
      shareToken?: string | null;
      publicLink?: string | null;
      /** Designer writing this save (the v4 designer passes 4). Omitted = key not sent. */
      designerVersion?: number;
    }
  >({
    mutationFn: async ({ design, isPublished = false, isDraft = true, shareToken, publicLink, designerVersion }) => {
      // Transform frontend design to backend payload
      const payload = mapToBackendPayload(
        design,
        eventGuid,
        shareToken,
        publicLink,
        isPublished,
        isDraft,
        designerVersion
      );

      const response = await client.post(
        RsvpDesignEndpoints.save(eventGuid),
        payload
      );

      assertDesignSaved(response.data);
      return response.data;
    },
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: ["rsvpDesign", eventGuid] });
      // A save can itself be the publish (the caller passes isPublished), so
      // split the two: a draft save is design effort, a published save is the
      // invitation going live, and only the second belongs in a funnel.
      trackAction("rsvp_design", vars.isPublished ? "published" : "saved");
    },
  });
}

/**
 * Publish RSVP Design (mark as published)
 * Requires the version number from the latest saved design
 */
export function usePublishRsvpDesign(eventGuid: string) {
  const qc = useQueryClient();

  // designerVersion: the designer publishing (the v4 designer passes 4). Omitted = the old one.
  return useMutation<ApiRsvpDesignResponse, Error, { version: number; designerVersion?: number }>({
    mutationFn: async ({ version, designerVersion }) => {
      const response = await client
        .put(RsvpDesignEndpoints.publish(eventGuid, version), {}, designerVersion ? { params: { designerVersion } } : undefined)
        .catch((error: unknown) => {
          // Known not to have happened, unlike other failed requests.
          throw isDesignerMismatch(error) ? new RsvpDesignWriteError("refused", DESIGNER_MISMATCH_MESSAGE) : error;
        });
      // Publish answers HTTP 200 even when it refused (ApiResponse<bool> with
      // isSuccess:false), so a resolved request is not a published design.
      // Only { isSuccess: true, data: true } counts; anything else throws
      // RsvpDesignWriteError and no success analytics fire.
      assertDesignPublished(response.data);
      return response.data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["rsvpDesign", eventGuid] });
      trackAction("rsvp_design", "published");
    },
  });
}


/**
 * Generate a share token for a specific design version (used for preview)
 */
export function useGenerateShareToken(eventGuid: string) {
  return useMutation<string, Error, { version: number }>({
    mutationFn: async ({ version }) => {
      const response = await client.post(
        RsvpDesignEndpoints.shareToken(eventGuid, version)
      );
      return response.data?.data ?? response.data;
    },
    onSuccess: () => trackAction("rsvp_design", "share_token_generated"),
  });
}

/**
 * Helper hook to check if design has been saved. hasDesign is only true/false
 * once the server has answered; an error is neither (it is reported separately).
 */
export function useHasRsvpDesign(eventGuid: string) {
  const { data, isLoading, isError } = useRsvpDesign(eventGuid);

  return {
    hasDesign: data !== null && data !== undefined,
    isLoading,
    isError,
  };
}
