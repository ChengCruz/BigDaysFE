// The server refuses a design save or publish that comes from the wrong designer
// (409 DESIGNER_VERSION_MISMATCH): the event moved to the new one while an old tab
// was still open. Announced from the API client, so both designers are covered
// without either of them knowing about it.

export const DESIGNER_MISMATCH_EVENT = "mbd:designer-mismatch";

export const DESIGNER_MISMATCH_MESSAGE =
  "Nothing was saved. This invitation now uses a different designer.";

export function isDesignerMismatch(error: unknown): boolean {
  const res = (error as { response?: { status?: number; data?: { errorCode?: string } } } | null)?.response;
  return res?.status === 409 && res.data?.errorCode === "DESIGNER_VERSION_MISMATCH";
}

/** Gives the error a message a host can read, and tells the open designer. */
export function announceDesignerMismatch(error: unknown): void {
  if (!isDesignerMismatch(error)) return;
  (error as Error).message = DESIGNER_MISMATCH_MESSAGE;
  window.dispatchEvent(new Event(DESIGNER_MISMATCH_EVENT));
}
