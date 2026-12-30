// The guest list the door works against: the real event, or the practice sandbox.
// Practice answers every call from localStorage, so nothing it does can reach the server.
import { useState } from "react";
import { useGuestsApi } from "../../../api/hooks/useGuestsApi";
import { useTablesApi } from "../../../api/hooks/useTablesApi";
import { useCheckInScanApi, useForceCheckInApi, useQrListApi, useUndoCheckInApi } from "../../../api/hooks/useQrApi";
import type { CheckInResult, QrToken } from "../../../types/qr";
import {
  checkInPractice,
  getPracticeStatuses,
  resetAllPractice,
  resolvePracticeToken,
  undoPractice,
} from "../../../utils/practiceCheckIn";

export interface DoorGuest {
  id: string;
  name: string;
  phoneNo?: string;
  pax: number;
  isDeleted?: boolean;
  tableId?: string;
}

const refusal = (status: number, errorCode?: string) =>
  Object.assign(new Error("Practice refusal"), { response: { status, data: { errorCode } } });

export function useDoorData(eventId: string, practice: boolean) {
  const liveId = practice ? "" : eventId;
  const guestsQuery = useGuestsApi(liveId);
  const qrQuery = useQrListApi(liveId);
  const { data: tables } = useTablesApi(liveId);
  const scan = useCheckInScanApi(eventId);
  const force = useForceCheckInApi(eventId);
  const undo = useUndoCheckInApi();
  const [, setPracticeVersion] = useState(0);

  if (practice) {
    const statuses = getPracticeStatuses();
    const changed = () => setPracticeVersion((v) => v + 1);
    const checkIn = async (token: string): Promise<CheckInResult> => {
      const id = resolvePracticeToken(token);
      const guest = getPracticeStatuses().find((g) => g.id === id);
      if (!guest) throw refusal(404);
      if (guest.checkedInAt != null) throw refusal(422, "ALREADY_CHECKED_IN");
      checkInPractice(guest.id);
      changed();
      return { guestName: guest.name, noOfPax: guest.pax };
    };
    return {
      guests: statuses.map((g): DoorGuest => ({ id: g.id, name: g.name, phoneNo: g.phoneNo, pax: g.pax })),
      tokens: statuses.map((g): QrToken => ({
        guestId: g.id,
        eventId,
        token: g.token,
        generatedAt: "",
        isRevoked: false,
        checkedInAt: g.checkedInAt == null ? null : new Date(g.checkedInAt).toISOString(),
      })),
      tableOf: (): string | null => null,
      loading: false,
      failed: false,
      refresh: () => {},
      checkIn,
      // Every demo guest has a QR, so there is nothing to force.
      force: async (): Promise<CheckInResult & { token: string }> => { throw refusal(404); },
      undo: async (token: string) => {
        const id = resolvePracticeToken(token);
        if (id) undoPractice(id);
        changed();
      },
      reset: () => { resetAllPractice(); changed(); },
    };
  }

  return {
    guests: (guestsQuery.data ?? []).map((g): DoorGuest => ({
      id: g.id,
      name: g.name ?? "",
      phoneNo: g.phoneNo,
      pax: g.pax ?? 1,
      isDeleted: g.isDeleted,
      tableId: g.tableId,
    })),
    tokens: qrQuery.data ?? [],
    /** null when it is not known, so the screen never guesses "No table yet". */
    tableOf: (guest: DoorGuest): string | null => {
      if (!guest.tableId) return "No table yet";
      return tables?.find((t) => t.id === guest.tableId)?.name ?? null;
    },
    loading: (!guestsQuery.data && !guestsQuery.isError) || (!qrQuery.data && !qrQuery.isError),
    // Without the QR list every guest would look like they have no QR, so it counts as not loaded.
    failed: (!guestsQuery.data && guestsQuery.isError) || (!qrQuery.data && qrQuery.isError),
    refresh: () => { void guestsQuery.refetch(); void qrQuery.refetch(); },
    checkIn: (token: string) => scan.mutateAsync(token),
    force: (guestId: string) => force.mutateAsync(guestId),
    undo: async (token: string) => {
      const res = (await undo.mutateAsync({ token, eventId })) as { isSuccess?: boolean; statusCode?: number; errorCode?: string } | undefined;
      // The endpoint can refuse with HTTP 200; that is not an undo.
      if (res?.isSuccess === false) throw refusal(Number(res.statusCode) || 422, res.errorCode);
    },
    reset: () => {},
  };
}
