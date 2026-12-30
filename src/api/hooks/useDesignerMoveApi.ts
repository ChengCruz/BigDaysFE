// The one-way move of an event from the old RSVP designer (3) to the new one (4).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import client from "../client";
import { RsvpDesignEndpoints } from "../endpoints";
import { envelopeError, isSuccessEnvelope } from "../../utils/apiEnvelope";
import { trackAction } from "../../utils/analytics";

/** What the move would do. The server decides whether it is offered at all. */
export interface DesignerMoveOption {
  canMove: boolean;
  /** Newest version after the move, null when nothing has been designed yet. */
  latestVersion: number | null;
  /** The version guests see after the move, null when nothing is published. */
  publishedVersion: number | null;
  versionsDeleted: number;
}

/** Any failure means "not offered": the event simply stays on the old designer. */
export function useDesignerMoveOption(eventGuid: string, enabled: boolean) {
  return useQuery<DesignerMoveOption>({
    queryKey: ["designerMove", eventGuid],
    enabled: enabled && Boolean(eventGuid),
    retry: false,
    // Always current: the dialog describes the versions the host has right now.
    staleTime: 0,
    queryFn: async () => {
      const { data: body } = await client.get(RsvpDesignEndpoints.designerMove(eventGuid));
      const data = (isSuccessEnvelope(body) ? body.data : null) as Partial<DesignerMoveOption> | null;
      return {
        canMove: data?.canMove === true,
        latestVersion: data?.latestVersion ?? null,
        publishedVersion: data?.publishedVersion ?? null,
        versionsDeleted: data?.versionsDeleted ?? 0,
      };
    },
  });
}

const UNCONFIRMED = "We couldn’t confirm the move. Check your connection and try again. Trying twice is safe.";

export function useMoveToNewDesigner(eventGuid: string) {
  const qc = useQueryClient();
  return useMutation<void, Error, DesignerMoveOption>({
    // The option is what the host read and agreed to. The server refuses when it is out of date.
    mutationFn: async ({ latestVersion, publishedVersion, versionsDeleted }) => {
      // A refusal (409, 422) explains itself. Any other failure may or may not have landed;
      // the server answers a repeated move with success, so trying again is always safe.
      const body: unknown = await client.post(RsvpDesignEndpoints.designerMove(eventGuid), { latestVersion, publishedVersion, versionsDeleted }).then(
        (res) => res.data,
        (error: { response?: { status?: number; data?: unknown } }) =>
          error.response?.status === 409 || error.response?.status === 422 ? error.response.data : null
      );
      if (!isSuccessEnvelope(body)) throw new Error(envelopeError(body) ?? UNCONFIRMED);
    },
    // After a refusal the open dialog must describe the invitation as it is now. After a lost
    // answer the event itself says whether the move landed.
    onError: () => {
      void qc.invalidateQueries({ queryKey: ["designerMove", eventGuid] });
      void qc.invalidateQueries({ queryKey: ["events"] });
    },
    onSuccess: (_, option) => {
      qc.setQueryData<DesignerMoveOption>(["designerMove", eventGuid], { ...option, canMove: false });
      trackAction("rsvp_design", "moved_to_new_designer");
      void qc.invalidateQueries({ queryKey: ["events"] });
      void qc.invalidateQueries({ queryKey: ["event", eventGuid] });
      void qc.invalidateQueries({ queryKey: ["rsvpDesign", eventGuid] });
    },
  });
}
