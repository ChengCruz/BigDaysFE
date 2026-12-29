import { useEffect, useState } from "react";

const QUERY = "(max-width: 767px)";

/** True below the md breakpoint, where side panels become bottom drawers. */
export const useIsNarrow = (): boolean => useMediaQuery(QUERY);

export function useMediaQuery(query: string): boolean {
  const [narrow, setNarrow] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(query).matches : false
  );
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(query);
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return narrow;
}
