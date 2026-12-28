// src/api/hooks/useSeatingSummary.ts
//
// Live seating numbers for the workspace home pages. Reads the same two cached
// queries as the seating pages, so seating someone there updates Home at once
// (the dashboard summary is cached for 60s on the server and would lag).

import { useMemo } from "react";
import { useGuestsApi } from "./useGuestsApi";
import { useTablesApi } from "./useTablesApi";
import { summarizeSeating } from "../../utils/seatingSummary";

export function useSeatingSummary(eventId: string | undefined) {
  const tables = useTablesApi(eventId ?? "");
  const guests = useGuestsApi(eventId ?? "");

  const summary = useMemo(
    () => (tables.data && guests.data ? summarizeSeating(tables.data, guests.data) : undefined),
    [tables.data, guests.data]
  );

  return {
    /** Undefined until both lists have loaded: never a misleading zero. */
    summary,
    guests: guests.data,
    isError: !summary && (tables.isError || guests.isError),
    refetch: () => {
      if (tables.isError) void tables.refetch();
      if (guests.isError) void guests.refetch();
    },
  };
}
