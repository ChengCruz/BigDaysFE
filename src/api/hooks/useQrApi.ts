import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import client from "../client";
import { CheckInEndpoints, QrEndpoints } from "../endpoints";
import type { CheckInResult, GenerateQrResult, QrToken } from "../../types/qr";
import { trackAction } from "../../utils/analytics";
import { assertCheckInSuccess } from "../../utils/checkInErrors";

export function useQrListApi(eventId: string) {
  return useQuery<QrToken[]>({
    queryKey: ["qr", eventId],
    queryFn: async () => {
      const res = await client.get(QrEndpoints.listByEvent(eventId));
      const payload = res.data?.data ?? res.data;
      return Array.isArray(payload) ? payload : [];
    },
    enabled: Boolean(eventId),
  });
}

export function useGenerateQrApi() {
  const qc = useQueryClient();
  return useMutation<GenerateQrResult, Error, string>({
    mutationFn: async (eventId: string) => {
      const res = await client.post(QrEndpoints.generateAll(eventId));
      return res.data?.data ?? res.data;
    },
    onSuccess: (_data, eventId) => {
      trackAction("qr", "generated");
      qc.invalidateQueries({ queryKey: ["qr", eventId] });
    },
  });
}

export function useRevokeQrApi() {
  const qc = useQueryClient();
  return useMutation<void, Error, { token: string; eventId: string }>({
    mutationFn: async ({ token }) => {
      await client.patch(QrEndpoints.revoke(token));
    },
    onSuccess: (_data, { eventId }) => {
      trackAction("qr", "revoked");
      qc.invalidateQueries({ queryKey: ["qr", eventId] });
    },
  });
}

export function useCheckInScanApi(eventId: string) {
  const qc = useQueryClient();
  return useMutation<CheckInResult, Error, string>({
    mutationFn: async (token: string) => {
      // eventGuid: the server refuses (WRONG_EVENT) a token of any other event, so a host who runs
      // two events never checks a guest into one while this screen shows the other.
      const res = await client.post(CheckInEndpoints.scan, { token, eventGuid: eventId });
      // Only a confirmed check-in resolves: no success toast, count or analytics otherwise.
      return assertCheckInSuccess<CheckInResult>(res.data);
    },
    onSuccess: () => {
      trackAction("checkin", "scanned");
      qc.invalidateQueries({ queryKey: ["qr", eventId] });
    },
  });
}

// Force check-in: generates a QR token for a guest who doesn't have one, then checks them in.
// Uses generateAll as a workaround since there's no single-guest generate endpoint yet.
export function useForceCheckInApi(eventId: string) {
  const qc = useQueryClient();
  return useMutation<CheckInResult & { token: string }, Error, string>({
    mutationFn: async (guestId: string) => {
      await client.post(QrEndpoints.generateAll(eventId));
      const res = await client.get(QrEndpoints.listByEvent(eventId));
      const payload = res.data?.data ?? res.data;
      const tokens: QrToken[] = Array.isArray(payload) ? payload : [];
      const tokenRec = tokens.find((t) => t.guestId === guestId);
      if (!tokenRec) throw new Error("Token could not be created for this guest");
      const checkInRes = await client.post(CheckInEndpoints.scan, { token: tokenRec.token, eventGuid: eventId });
      const result = assertCheckInSuccess<CheckInResult>(checkInRes.data);
      return { ...result, token: tokenRec.token };
    },
    onSuccess: () => {
      trackAction("checkin", "forced");
      qc.invalidateQueries({ queryKey: ["qr", eventId] });
    },
  });
}

export function useUndoCheckInApi() {
  const qc = useQueryClient();
  return useMutation<CheckInResult, Error, { token: string; eventId: string }>({
    mutationFn: async ({ token, eventId }) => {
      const res = await client.post(CheckInEndpoints.undo, { token, eventGuid: eventId });
      return res.data?.data ?? res.data;
    },
    onSuccess: (_data, { eventId }) => {
      trackAction("checkin", "undone");
      qc.invalidateQueries({ queryKey: ["qr", eventId] });
    },
  });
}
