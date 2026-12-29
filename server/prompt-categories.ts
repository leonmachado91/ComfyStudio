import type { PromptPresetKind } from "./types.ts";

export type PromptCategoryGroup = "core" | "cinema";
export type PromptConflictMode = "single" | "multi";
export type PromptMediaScope = "both" | "image" | "video";

export interface PromptCategoryDefinition {
  id: PromptPresetKind;
  group: PromptCategoryGroup;
  label: string;
  shortLabel: string;
  conflictMode: PromptConflictMode;
  mediaScope: PromptMediaScope;
  sortOrder: number;
}

export const PROMPT_CATEGORIES: PromptCategoryDefinition[] = [
  {
    id: "style",
    group: "core",
    label: "Estilos",
    shortLabel: "Estilo",
    conflictMode: "multi",
    mediaScope: "both",
    sortOrder: 10,
  },
  {
    id: "function",
    group: "core",
    label: "Funções",
    shortLabel: "Função",
    conflictMode: "multi",
    mediaScope: "both",
    sortOrder: 20,
  },
  {
    id: "shot_size",
    group: "cinema",
    label: "Enquadramentos",
    shortLabel: "Plano",
    conflictMode: "single",
    mediaScope: "both",
    sortOrder: 100,
  },
  {
    id: "camera_angle",
    group: "cinema",
    label: "Ângulos",
    shortLabel: "Ângulo",
    conflictMode: "single",
    mediaScope: "both",
    sortOrder: 110,
  },
  {
    id: "camera_movement",
    group: "cinema",
    label: "Movimentos",
    shortLabel: "Movimento",
    conflictMode: "single",
    mediaScope: "video",
    sortOrder: 120,
  },
  {
    id: "lens",
    group: "cinema",
    label: "Lentes",
    shortLabel: "Lente",
    conflictMode: "single",
    mediaScope: "both",
    sortOrder: 130,
  },
  {
    id: "lighting",
    group: "cinema",
    label: "Iluminação",
    shortLabel: "Luz",
    conflictMode: "multi",
    mediaScope: "both",
    sortOrder: 140,
  },
  {
    id: "composition",
    group: "cinema",
    label: "Composição",
    shortLabel: "Comp.",
    conflictMode: "multi",
    mediaScope: "both",
    sortOrder: 150,
  },
  {
    id: "color_look",
    group: "cinema",
    label: "Cor & Look",
    shortLabel: "Cor",
    conflictMode: "single",
    mediaScope: "both",
    sortOrder: 160,
  },
  {
    id: "atmosphere",
    group: "cinema",
    label: "Atmosfera",
    shortLabel: "Atmosfera",
    conflictMode: "multi",
    mediaScope: "both",
    sortOrder: 170,
  },
  {
    id: "visual_technique",
    group: "cinema",
    label: "Óptica & VFX",
    shortLabel: "Óptica",
    conflictMode: "multi",
    mediaScope: "both",
    sortOrder: 180,
  },
  {
    id: "genre_look",
    group: "cinema",
    label: "Estética & Gênero",
    shortLabel: "Gênero",
    conflictMode: "single",
    mediaScope: "both",
    sortOrder: 190,
  },
  {
    id: "time_motion",
    group: "cinema",
    label: "Tempo",
    shortLabel: "Tempo",
    conflictMode: "single",
    mediaScope: "video",
    sortOrder: 200,
  },
  {
    id: "editing_transition",
    group: "cinema",
    label: "Montagem",
    shortLabel: "Montagem",
    conflictMode: "multi",
    mediaScope: "video",
    sortOrder: 210,
  },
];

export const PROMPT_CATEGORY_MAP = new Map<PromptPresetKind, PromptCategoryDefinition>(
  PROMPT_CATEGORIES.map((c) => [c.id, c]),
);

export const CINEMA_CATEGORY_IDS: PromptPresetKind[] = PROMPT_CATEGORIES.filter(
  (c) => c.group === "cinema",
).map((c) => c.id);

export function isPromptPresetKind(raw: unknown): raw is PromptPresetKind {
  return typeof raw === "string" && PROMPT_CATEGORY_MAP.has(raw as PromptPresetKind);
}

export function getPromptCategoryMeta(kind: PromptPresetKind): PromptCategoryDefinition {
  return PROMPT_CATEGORY_MAP.get(kind) ?? PROMPT_CATEGORIES[1];
}
