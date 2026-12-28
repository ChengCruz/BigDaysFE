import { ListChecks, Image, Palette, PlusSquare, SquaresFour, Stack, type Icon } from "@phosphor-icons/react";

/** The six Studio tools, in rail order. */
export type StudioTool = "templates" | "questions" | "blocks" | "layers" | "photos" | "styles";

export const STUDIO_TOOLS: { key: StudioTool; label: string; icon: Icon }[] = [
  { key: "templates", label: "Templates", icon: SquaresFour },
  { key: "questions", label: "Questions", icon: ListChecks },
  { key: "blocks", label: "Blocks", icon: PlusSquare },
  { key: "layers", label: "Layers", icon: Stack },
  { key: "photos", label: "Photos", icon: Image },
  { key: "styles", label: "Styles", icon: Palette },
];

export const toolLabel = (tool: StudioTool): string => STUDIO_TOOLS.find((t) => t.key === tool)!.label;
