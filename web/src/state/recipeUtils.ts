import type { GenerationRecipe, LoraSelection, StudioApp } from "../types";

const ALWAYS_EXCLUDED = new Set([
  "prompt",
  "draft_prompt",
  "seed",
  "quantity",
  "media_refs",
  "loras",
  "prompt_presets",
  "style_ref_disabled_ids",
  "speed_profile",
]);
const ASPECT_KEYS = new Set(["aspect_ratio"]);
const DIM_KEYS = new Set([
  "megapixels",
  "resolution",
  "width",
  "height",
  "duration",
  "duration_sec",
  "frames",
]);

function optionValues(optList: StudioApp["params"][number]["options"]): string[] | null {
  if (!optList || optList.length === 0) return null;
  return optList.map((o) => (typeof o === "string" ? o : o.value));
}

export function applyRecipeToAppState(args: {
  recipe: GenerationRecipe;
  app: StudioApp;
  currentValues: Record<string, unknown>;
  availableLoraNames: Set<string>;
  availablePresetIds: Set<string>;
}): {
  values: Record<string, unknown>;
  promptPresetIds: string[] | null;
  styleRefDisabledIds: string[] | null;
  warnings: string[];
} {
  const { recipe, app, currentValues, availableLoraNames, availablePresetIds } = args;
  const warnings: string[] = [];
  const nextValues: Record<string, unknown> = { ...currentValues };
  const paramMap = new Map(app.params.map((p) => [p.key, p]));

  if (app.has_loras) {
    nextValues.loras = recipe.loras.map((l) => ({ ...l }));
    const missing = recipe.loras.filter((l) => !availableLoraNames.has(l.name));
    if (missing.length > 0) {
      warnings.push(`${missing.length} LoRA(s) não encontrado(s) no disco.`);
    }
  } else if (recipe.loras.length > 0) {
    warnings.push("Este app não suporta LoRAs; pilha ignorada.");
  }

  if (recipe.speedProfile) {
    const profiles = app.speed_profiles ?? [];
    if (profiles.some((p) => p.id === recipe.speedProfile)) {
      nextValues.speed_profile = recipe.speedProfile;
    } else {
      warnings.push(`Perfil "${recipe.speedProfile}" indisponível neste app.`);
    }
  }

  for (const [key, value] of Object.entries(recipe.params ?? {})) {
    if (ALWAYS_EXCLUDED.has(key)) continue;
    if (ASPECT_KEYS.has(key) && !recipe.includedSections.aspect) continue;
    if (DIM_KEYS.has(key) && !recipe.includedSections.dimensions) continue;
    const decl = paramMap.get(key);
    if (!decl) continue;
    if (decl.type === "number" || decl.type === "integer") {
      const num = Number(value);
      if (!Number.isFinite(num)) continue;
      let val = decl.type === "integer" ? Math.round(num) : num;
      if (typeof decl.min === "number" && val < decl.min) val = decl.min;
      if (typeof decl.max === "number" && val > decl.max) val = decl.max;
      nextValues[key] = val;
    } else if (decl.type === "boolean") {
      nextValues[key] = Boolean(value);
    } else if (decl.type === "select") {
      const opts = optionValues(decl.options);
      const asStr = String(value);
      if (opts && !opts.includes(asStr)) {
        warnings.push(`${decl.label}: opção "${asStr}" indisponível.`);
        continue;
      }
      nextValues[key] = asStr;
    } else if (decl.type === "string") {
      nextValues[key] = String(value);
    }
  }

  let promptPresetIds: string[] | null = null;
  let styleRefDisabledIds: string[] | null = null;
  if (recipe.includedSections.prompts) {
    const kept = recipe.promptPresetIds.filter((id) => availablePresetIds.has(id));
    promptPresetIds = kept;
    const keptSet = new Set(kept);
    styleRefDisabledIds = recipe.styleRefDisabledIds.filter((id) => keptSet.has(id));
  }

  return { values: nextValues, promptPresetIds, styleRefDisabledIds, warnings };
}

export function isRecipeDirty(args: {
  recipe: GenerationRecipe;
  app: StudioApp;
  values: Record<string, unknown>;
  activePresetIds: string[];
  disabledStyleRefIds: string[];
}): boolean {
  const { recipe, app, values, activePresetIds, disabledStyleRefIds } = args;
  if (app.has_loras) {
    const cur = Array.isArray(values.loras) ? (values.loras as LoraSelection[]) : [];
    if (cur.length !== recipe.loras.length) return true;
    for (let i = 0; i < cur.length; i += 1) {
      if (cur[i].name !== recipe.loras[i].name) return true;
      if (Math.abs((cur[i].strength_model ?? 1) - (recipe.loras[i].strength_model ?? 1)) > 0.001) {
        return true;
      }
    }
  }
  if (recipe.speedProfile) {
    const curSpeed = typeof values.speed_profile === "string" ? values.speed_profile : null;
    if (curSpeed && curSpeed !== recipe.speedProfile) return true;
  }
  const paramMap = new Map(app.params.map((p) => [p.key, p]));
  for (const [key, expected] of Object.entries(recipe.params ?? {})) {
    if (ALWAYS_EXCLUDED.has(key)) continue;
    if (ASPECT_KEYS.has(key) && !recipe.includedSections.aspect) continue;
    if (DIM_KEYS.has(key) && !recipe.includedSections.dimensions) continue;
    if (!paramMap.has(key)) continue;
    const actual = values[key];
    if (typeof expected === "number") {
      if (Math.abs(Number(actual) - expected) > 0.001) return true;
    } else if (String(actual ?? "") !== String(expected ?? "")) {
      return true;
    }
  }
  if (recipe.includedSections.prompts) {
    if (activePresetIds.join(",") !== recipe.promptPresetIds.join(",")) return true;
    const a = [...disabledStyleRefIds].sort().join(",");
    const b = [...recipe.styleRefDisabledIds].sort().join(",");
    if (a !== b) return true;
  }
  return false;
}
