import type { Guest } from "../../../api/hooks/useGuestsApi";

export const displayName = (g: Guest) => g.guestName || g.name;
export const formatPhone = (phone?: string) => (!phone ? "" : phone.startsWith("+") ? phone : `+${phone}`);
