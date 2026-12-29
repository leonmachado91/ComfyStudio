import fs from "node:fs";
import path from "node:path";
import type {
  AppManifest,
  GenerationRecipe,
  LoraSelection,
  ParamDeclaration,
  RecipeIncludedSections,
  RecipeMatchKind,
} from "./types.ts";

const ALLOWED_COVER_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);

export const RECIPE_ALWAYS_EXCLUDED_KEYS = new Set([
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

export const RECIPE_ASPECT_KEYS = new Set(["aspect_ratio"]);
export const RECIPE_DIMENSION_KEYS = new Set([
  "megapixels",
  "resolution",
  "width",
  "height",
  "duration",
  "duration_sec",
  "frames",
]);

export function resolveModelFamily(manifest: Pick<AppManifest, "id" | "model_family">): string {
  const raw = manifest.model_family?.trim();
  return raw || manifest.id;
}

export function extractRecipeParamsFromSnapshot(
  manifest: Pick<AppManifest, "params">,
  rawParams: Record<string, unknown>,
  includedSections: RecipeIncludedSections,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const paramMap = new Map((manifest.params ?? []).map((p) => [p.key, p]));
  for (const [key, value] of Object.entries(rawParams)) {
    if (value === undefined) continue;
    if (RECIPE_ALWAYS_EXCLUDED_KEYS.has(key)) continue;
    if (RECIPE_ASPECT_KEYS.has(key)) {
      if (includedSections.aspect) out[key] = value;
      continue;
    }
    if (RECIPE_DIMENSION_KEYS.has(key)) {
      if (includedSections.dimensions) out[key] = value;
      continue;
    }
    const decl = paramMap.get(key);
    if (!decl) continue;
    if (decl.type === "loras" || decl.type === "media_refs" || decl.type === "seed") continue;
    out[key] = value;
  }
  return out;
}

export function resolveRecipeCompatibility(
  recipe: Pick<GenerationRecipe, "sourceAppId" | "modelFamily">,
  targetAppId: string,
  targetModelFamily: string,
): RecipeMatchKind | null {
  if (recipe.sourceAppId === targetAppId) return "exact";
  if (recipe.modelFamily && targetModelFamily && recipe.modelFamily === targetModelFamily) {
    return "family";
  }
  return null;
}

function normalizeParamOptionValues(decl: ParamDeclaration): string[] | null {
  if (!decl.options || decl.options.length === 0) return null;
  return decl.options.map((opt) => (typeof opt === "string" ? opt : opt.value));
}

function coerceAndClampParam(
  decl: ParamDeclaration,
  raw: unknown,
): { ok: true; value: unknown; clamped?: boolean } | { ok: false; reason: string } {
  if (decl.type === "number" || decl.type === "integer") {
    const n = Number(raw);
    if (!Number.isFinite(n)) return { ok: false, reason: `valor inválido para ${decl.label}` };
    let val = decl.type === "integer" ? Math.round(n) : n;
    let clamped = false;
    if (typeof decl.min === "number" && val < decl.min) {
      val = decl.min;
      clamped = true;
    }
    if (typeof decl.max === "number" && val > decl.max) {
      val = decl.max;
      clamped = true;
    }
    return { ok: true, value: val, clamped };
  }
  if (decl.type === "boolean") {
    return { ok: true, value: Boolean(raw) };
  }
  if (decl.type === "select") {
    const opts = normalizeParamOptionValues(decl);
    const asStr = String(raw);
    if (opts && !opts.includes(asStr)) {
      return { ok: false, reason: `opção "${asStr}" indisponível em ${decl.label}` };
    }
    return { ok: true, value: asStr };
  }
  if (decl.type === "string") {
    return { ok: true, value: String(raw) };
  }
  return { ok: false, reason: `tipo não suportado (${decl.type})` };
}

export interface AppliedRecipeResult {
  values: Record<string, unknown>;
  promptPresetIds: string[] | null;
  styleRefDisabledIds: string[] | null;
  missingLoras: string[];
  warnings: string[];
}

export function buildRecipePayloadForApp(args: {
  recipe: GenerationRecipe;
  targetManifest: Pick<AppManifest, "id" | "model_family" | "modules" | "params" | "speed_profiles">;
  currentValues: Record<string, unknown>;
  availableLoraNames?: Set<string>;
  availablePresetIds?: Set<string>;
}): AppliedRecipeResult {
  const { recipe, targetManifest, currentValues, availableLoraNames, availablePresetIds } = args;
  const warnings: string[] = [];
  const missingLoras: string[] = [];

  // Start from current draft so prompt, seed and media_refs are always preserved.
  const nextValues: Record<string, unknown> = { ...currentValues };
  const paramMap = new Map((targetManifest.params ?? []).map((p) => [p.key, p]));
  const hasLoraModule = targetManifest.modules.some((m) => m.kind === "lora_stack");

  if (hasLoraModule) {
    const nextLoras: LoraSelection[] = recipe.loras.map((l) => ({
      name: l.name,
      strength_model: l.strength_model,
      ...(l.strength_clip !== undefined ? { strength_clip: l.strength_clip } : {}),
    }));
    if (availableLoraNames) {
      for (const lora of nextLoras) {
        if (!availableLoraNames.has(lora.name)) {
          missingLoras.push(lora.name);
        }
      }
      if (missingLoras.length > 0) {
        warnings.push(`${missingLoras.length} LoRA(s) ausente(s) no disco.`);
      }
    }
    nextValues.loras = nextLoras;
  } else if (recipe.loras.length > 0) {
    warnings.push("Este app não suporta LoRAs; pilha ignorada.");
  }

  if (recipe.speedProfile) {
    const profiles = targetManifest.speed_profiles ?? [];
    if (profiles.some((p) => p.id === recipe.speedProfile)) {
      nextValues.speed_profile = recipe.speedProfile;
    } else {
      warnings.push(`Perfil de velocidade "${recipe.speedProfile}" indisponível neste app.`);
    }
  }

  const droppedKeys: string[] = [];
  for (const [key, value] of Object.entries(recipe.params ?? {})) {
    if (RECIPE_ALWAYS_EXCLUDED_KEYS.has(key)) continue;
    if (RECIPE_ASPECT_KEYS.has(key) && !recipe.includedSections.aspect) continue;
    if (RECIPE_DIMENSION_KEYS.has(key) && !recipe.includedSections.dimensions) continue;
    const decl = paramMap.get(key);
    if (!decl) {
      droppedKeys.push(key);
      continue;
    }
    const coerced = coerceAndClampParam(decl, value);
    if (!coerced.ok) {
      warnings.push(coerced.reason);
      continue;
    }
    if (coerced.clamped) {
      warnings.push(`${decl.label} ajustado para ${String(coerced.value)} (limite do app).`);
    }
    nextValues[key] = coerced.value;
  }
  if (droppedKeys.length > 0) {
    warnings.push(`Parâmetros incompatíveis ignorados: ${droppedKeys.join(", ")}.`);
  }

  let promptPresetIds: string[] | null = null;
  let styleRefDisabledIds: string[] | null = null;
  if (recipe.includedSections.prompts) {
    const filtered = availablePresetIds
      ? recipe.promptPresetIds.filter((id) => availablePresetIds.has(id))
      : [...recipe.promptPresetIds];
    if (availablePresetIds && filtered.length < recipe.promptPresetIds.length) {
      warnings.push("Alguns presets da receita não existem mais e foram ignorados.");
    }
    promptPresetIds = filtered;
    const allowedSet = new Set(filtered);
    styleRefDisabledIds = recipe.styleRefDisabledIds.filter((id) => allowedSet.has(id));
  }

  return {
    values: nextValues,
    promptPresetIds,
    styleRefDisabledIds,
    missingLoras,
    warnings,
  };
}

function lorasEqual(a: LoraSelection[], b: LoraSelection[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].name !== b[i].name) return false;
    if (Math.abs((a[i].strength_model ?? 1) - (b[i].strength_model ?? 1)) > 0.001) return false;
    if ((a[i].strength_clip ?? null) !== (b[i].strength_clip ?? null)) return false;
  }
  return true;
}

export function diffRecipeFromState(args: {
  recipe: GenerationRecipe;
  manifest: Pick<AppManifest, "params" | "modules" | "speed_profiles">;
  values: Record<string, unknown>;
  activePresetIds?: string[];
  disabledStyleRefIds?: string[];
}): boolean {
  const { recipe, manifest, values, activePresetIds, disabledStyleRefIds } = args;
  const hasLoraModule = manifest.modules.some((m) => m.kind === "lora_stack");
  if (hasLoraModule) {
    const curLoras = Array.isArray(values.loras) ? (values.loras as LoraSelection[]) : [];
    if (!lorasEqual(curLoras, recipe.loras)) return true;
  }
  if (recipe.speedProfile) {
    const curSpeed = typeof values.speed_profile === "string" ? values.speed_profile : null;
    if (curSpeed && curSpeed !== recipe.speedProfile) return true;
  }
  const paramMap = new Map((manifest.params ?? []).map((p) => [p.key, p]));
  for (const [key, expected] of Object.entries(recipe.params ?? {})) {
    if (RECIPE_ALWAYS_EXCLUDED_KEYS.has(key)) continue;
    if (RECIPE_ASPECT_KEYS.has(key) && !recipe.includedSections.aspect) continue;
    if (RECIPE_DIMENSION_KEYS.has(key) && !recipe.includedSections.dimensions) continue;
    if (!paramMap.has(key)) continue;
    const actual = values[key];
    if (typeof expected === "number") {
      if (Math.abs(Number(actual) - expected) > 0.001) return true;
    } else if (String(actual ?? "") !== String(expected ?? "")) {
      return true;
    }
  }
  if (recipe.includedSections.prompts && activePresetIds) {
    if (activePresetIds.join(",") !== recipe.promptPresetIds.join(",")) return true;
    if (disabledStyleRefIds) {
      const a = [...disabledStyleRefIds].sort().join(",");
      const b = [...recipe.styleRefDisabledIds].sort().join(",");
      if (a !== b) return true;
    }
  }
  return false;
}

function coverExtFromMimeOrName(mimeType: string, fallbackName: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes("jpeg") || lower.includes("jpg")) return ".jpg";
  if (lower.includes("webp")) return ".webp";
  if (lower.includes("gif")) return ".gif";
  if (lower.includes("png")) return ".png";
  const fromName = path.extname(fallbackName).toLowerCase();
  return ALLOWED_COVER_EXTS.has(fromName) ? fromName : ".png";
}

export function resolveRecipeCoverPath(coversDir: string, fileName: string): string | null {
  if (!fileName || fileName.includes("..") || fileName.includes("/") || fileName.includes("\\")) {
    return null;
  }
  const root = path.resolve(coversDir);
  const full = path.resolve(root, fileName);
  if (!full.startsWith(root + path.sep)) return null;
  return full;
}

export function saveRecipeCoverBytes(
  coversDir: string,
  recipeId: string,
  bytes: Buffer,
  mimeType: string,
  fallbackName = "cover.png",
): string {
  const safeId = recipeId.replace(/[^a-zA-Z0-9._-]/g, "-").slice(0, 64) || "recipe";
  const ext = coverExtFromMimeOrName(mimeType, fallbackName);
  const fileName = `${safeId}-${Date.now()}${ext}`;
  const full = resolveRecipeCoverPath(coversDir, fileName);
  if (!full) throw new Error("Caminho de capa inválido.");
  fs.mkdirSync(coversDir, { recursive: true });
  fs.writeFileSync(full, bytes);
  return fileName;
}

export function deleteRecipeCoverFile(coversDir: string, fileName: string | null | undefined): void {
  if (!fileName) return;
  const full = resolveRecipeCoverPath(coversDir, fileName);
  if (!full) return;
  try {
    if (fs.existsSync(full)) fs.unlinkSync(full);
  } catch {
    // ignore cleanup failure
  }
}
