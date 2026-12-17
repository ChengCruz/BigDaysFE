import { useEffect, useRef, useState } from "react";
import type { FloorItem } from "../useFloorPlanState";

// Undo local canvas edits only. Table records and party assignments belong to the API.
export function useLayoutUndo(
  eventId: string | null | undefined,
  items: FloorItem[],
  restore: (items: FloorItem[]) => void,
) {
  const history = useRef<FloorItem[][]>([]);
  const [canUndo, setCanUndo] = useState(false);
  const identities = JSON.stringify(
    items
      .filter((i) => i.type === "table")
      .map((i) => i.id)
      .sort(),
  );
  useEffect(() => {
    history.current = [];
  }, [eventId, identities]);
  useEffect(() => {
    const save = () => {
      const stack = history.current;
      if (JSON.stringify(stack[stack.length - 1]) !== JSON.stringify(items)) {
        stack.push(items);
        if (stack.length > 40) stack.shift();
      }
      setCanUndo(stack.length > 1);
    };
    // Coalesce mouse moves until the drag finishes.
    const timer = setTimeout(save, history.current.length ? 150 : 0);
    window.addEventListener("pointerup", save);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointerup", save);
    };
  }, [items, eventId]);
  function undo() {
    const stack = history.current;
    if (stack.length < 2) return;
    if (stack[stack.length - 1] === items) stack.pop();
    restore(stack[stack.length - 1]);
    setCanUndo(stack.length > 1);
  }
  return { canUndo, undo };
}
