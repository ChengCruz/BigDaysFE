import type { FloorItem, FloorItemType } from "../useFloorPlanState";
export type Entry = [string, string, number, number];
export const library: Entry[] = [
  ["blooms", "Flowers", 54, 54],
  ["arch", "Floral arch", 130, 82],
  ["palm", "Palm", 68, 68],
  ["candles", "Candles", 42, 42],
  ["light", "Pendant", 48, 48],
  ["balloons", "Balloons", 62, 70],
  ["disco", "Mirror ball", 52, 52],
  ["tulips", "Tulips", 52, 58],
  ["sign", "Welcome", 86, 58],
  ["stage", "Stage", 240, 70],
  ["danceFloor", "Dance floor", 180, 150],
  ["walkway", "Aisle", 210, 48],
  ["wall", "Wall", 140, 24],
  ["pillar", "Pillar", 48, 48],
];
const legacy: Record<string, string> = {
  "🌴": "palm",
  "💡": "light",
  "🎊": "disco",
  "🌷": "tulips",
  "🎈": "balloons",
  "🌸": "blooms",
};
export function decorKey(o: FloorItem) {
  return o.type === "deco" ? String(o.meta?.art || "") || legacy[String(o.meta?.emoji)] || "blooms" : o.type;
}
export const isDecoration = ([key]: Entry) => !["stage", "danceFloor", "walkway", "wall", "pillar"].includes(key);
export function itemType(r: Entry): FloorItemType {
  return isDecoration(r) ? "deco" : (r[0] as FloorItemType);
}
