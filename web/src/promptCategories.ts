import {
  Aperture,
  Clapperboard,
  Clock,
  CloudFog,
  Compass,
  Crop,
  Droplets,
  LayoutGrid,
  Move3d,
  Palette,
  Scissors,
  Sparkles,
  Sun,
  Wrench,
} from "lucide-react";
import type { ComponentType } from "react";
import type { PromptPresetKind } from "./types";

export interface PromptCategoryUI {
  id: PromptPresetKind;
  group: "core" | "cinema";
  label: string;
  shortLabel: string;
  conflictMode: "single" | "multi";
  mediaScope: "both" | "image" | "video";
  icon: ComponentType<{ size?: number; className?: string }>;
}

export const PROMPT_CATEGORIES_UI: PromptCategoryUI[] = [
  { id: "style", group: "core", label: "Estilos", shortLabel: "Estilo", conflictMode: "multi", mediaScope: "both", icon: Palette },
  { id: "function", group: "core", label: "Funções", shortLabel: "Função", conflictMode: "multi", mediaScope: "both", icon: Wrench },
  { id: "shot_size", group: "cinema", label: "Enquadramentos", shortLabel: "Plano", conflictMode: "single", mediaScope: "both", icon: Crop },
  { id: "camera_angle", group: "cinema", label: "Ângulos", shortLabel: "Ângulo", conflictMode: "single", mediaScope: "both", icon: Compass },
  { id: "camera_movement", group: "cinema", label: "Movimentos", shortLabel: "Movimento", conflictMode: "single", mediaScope: "video", icon: Move3d },
  { id: "lens", group: "cinema", label: "Lentes", shortLabel: "Lente", conflictMode: "single", mediaScope: "both", icon: Aperture },
  { id: "lighting", group: "cinema", label: "Iluminação", shortLabel: "Luz", conflictMode: "multi", mediaScope: "both", icon: Sun },
  { id: "composition", group: "cinema", label: "Composição", shortLabel: "Comp.", conflictMode: "multi", mediaScope: "both", icon: LayoutGrid },
  { id: "color_look", group: "cinema", label: "Cor & Look", shortLabel: "Cor", conflictMode: "single", mediaScope: "both", icon: Droplets },
  { id: "atmosphere", group: "cinema", label: "Atmosfera", shortLabel: "Atmosfera", conflictMode: "multi", mediaScope: "both", icon: CloudFog },
  { id: "visual_technique", group: "cinema", label: "Óptica & VFX", shortLabel: "Óptica", conflictMode: "multi", mediaScope: "both", icon: Sparkles },
  { id: "genre_look", group: "cinema", label: "Estética & Gênero", shortLabel: "Gênero", conflictMode: "single", mediaScope: "both", icon: Clapperboard },
  { id: "time_motion", group: "cinema", label: "Tempo", shortLabel: "Tempo", conflictMode: "single", mediaScope: "video", icon: Clock },
  { id: "editing_transition", group: "cinema", label: "Montagem", shortLabel: "Montagem", conflictMode: "multi", mediaScope: "video", icon: Scissors },
];

export const CORE_CATEGORIES_UI = PROMPT_CATEGORIES_UI.filter((c) => c.group === "core");
export const CINEMA_CATEGORIES_UI = PROMPT_CATEGORIES_UI.filter((c) => c.group === "cinema");

const CAT_MAP = new Map<PromptPresetKind, PromptCategoryUI>(
  PROMPT_CATEGORIES_UI.map((c) => [c.id, c]),
);

export function getPromptCategoryUI(kind: PromptPresetKind): PromptCategoryUI {
  return CAT_MAP.get(kind) ?? PROMPT_CATEGORIES_UI[1];
}

export function isCinemaCategory(kind: PromptPresetKind): boolean {
  return getPromptCategoryUI(kind).group === "cinema";
}
