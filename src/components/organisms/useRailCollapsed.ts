// src/components/organisms/useRailCollapsed.ts
import { useState, useSyncExternalStore } from "react";
import { useMatch } from "react-router";

// Must stay identical to Tailwind's `md` query. It is in rem, so it moves with
// the browser's default font size, which a pixel query would not.
const MD_QUERY = "(min-width: 48rem)";

function subscribeMd(onChange: () => void) {
  const mq = window.matchMedia(MD_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

const matchesMd = () => window.matchMedia(MD_QUERY).matches;

/**
 * Collapsed state of the desktop rail, shared by the planner and couple shells.
 *
 * Floor Plan needs the width, so on desktop it always opens as the icon rail.
 * Expanding it there lasts only for that visit and never touches the preference
 * used everywhere else. The planner's mobile drawer is left alone.
 */
export function useRailCollapsed() {
  const onFloorPlan = useMatch("/app/tables/floorplan") !== null;
  const isMdUp = useSyncExternalStore(subscribeMd, matchesMd);
  const [preferCollapsed, setPreferCollapsed] = useState(false);
  const [floorPlanExpanded, setFloorPlanExpanded] = useState(false);
  if (!onFloorPlan && floorPlanExpanded) setFloorPlanExpanded(false);

  const floorPlanRail = onFloorPlan && isMdUp;
  return {
    collapsed: floorPlanRail ? !floorPlanExpanded : preferCollapsed,
    toggleCollapsed: () =>
      floorPlanRail ? setFloorPlanExpanded((e) => !e) : setPreferCollapsed((c) => !c),
  };
}
