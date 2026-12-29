import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  buildRecipePayloadForApp,
  diffRecipeFromState,
  resolveRecipeCompatibility,
  saveRecipeCoverBytes,
  resolveRecipeCoverPath,
} from "../server/recipes.ts";
import { StudioStore } from "../server/store.ts";
import type { AppManifest, GenerationRecipe } from "../server/types.ts";

function makeTempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "comfystudio-recipes-"));
  const coversDir = path.join(dir, "recipe-covers");
  const store = new StudioStore({
    dataDir: dir,
    outputsDir: path.join(dir, "outputs"),
    uploadsDir: path.join(dir, "uploads"),
    defaultSettings: {
      comfyUrl: "http://127.0.0.1:8190",
      comfyModelsDir: dir,
      comfyLorasDir: dir,
      tailscaleUrl: "",
      refMaxMp: 1,
      refine: {
        provider: "local",
        localBaseUrl: "",
        localModel: "",
        openaiBaseUrl: "",
        openaiModel: "",
        openaiApiKey: "",
      },
      civitaiApiKey: "",
    },
  });
  return { dir, coversDir, store, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

function makeManifest(overrides: Partial<AppManifest> = {}): AppManifest {
  return {
    id: "h3-image-official-create",
    name: "H3 Official INT8",
    description: "",
    model_family: "h3-image-official",
    group: "image-gen",
    zone: "rail",
    workflow: "workflow.api.json",
    workflow_sha256: "",
    output_kind: "image",
    output_nodes: ["9"],
    modules: [
      { id: "prompt", kind: "prompt" },
      { id: "lora_stack", kind: "lora_stack" },
    ],
    speed_profiles: [
      { id: "turbo", label: "Turbo", short_label: "4p", steps: 4 },
      { id: "balanced", label: "Balanced", short_label: "8p", steps: 8 },
    ],
    params: [
      { key: "steps", module: "sampling", type: "integer", label: "Steps", section: "params", default: 8, min: 1, max: 50 },
      { key: "cfg", module: "sampling", type: "number", label: "CFG", section: "params", default: 3.5, min: 1, max: 12 },
      { key: "sampler_name", module: "sampling", type: "select", label: "Sampler", section: "params", default: "euler", options: ["euler", "dpmpp_2m"] },
      { key: "aspect_ratio", module: "dimensions", type: "select", label: "Aspect", section: "composer", default: "1:1", options: ["1:1", "16:9"] },
      { key: "megapixels", module: "dimensions", type: "number", label: "MP", section: "composer", default: 1.0, min: 0.2, max: 16 },
    ],
    bindings: [],
    ...overrides,
  };
}

test("@spec:AC-REC-01 @spec:AC-REC-02 StudioStore CRUD + family matching prioritizes exact then sibling variants", () => {
  const { store, coversDir, cleanup } = makeTempStore();
  try {
    const coverFile = saveRecipeCoverBytes(coversDir, "rec-int8", Buffer.from([137, 80, 78, 71]), "image/png", "cover.png");
    assert.ok(resolveRecipeCoverPath(coversDir, coverFile));
    assert.equal(resolveRecipeCoverPath(coversDir, "../evil.png"), null);

    const exact = store.upsertRecipe({
      id: "rec-w4a8",
      name: "Film Grain W4A8",
      sourceAppId: "h3-image-official-create-w4a8",
      modelFamily: "h3-image-official",
      appGroup: "image-gen",
      loras: [{ name: "styles/grain.safetensors", strength_model: 0.85 }],
      speedProfile: "turbo",
      params: { steps: 6, cfg: 2.5 },
      includedSections: { aspect: false, dimensions: false, prompts: true },
      promptPresetIds: ["atlas-lighting-rembrandt-lighting"],
      styleRefDisabledIds: ["style-a"],
      favorite: false,
    });
    assert.equal(exact.promptPresetIds.length, 1);
    assert.deepEqual(exact.styleRefDisabledIds, ["style-a"]);

    store.upsertRecipe({
      id: "rec-int8",
      name: "Soft Portrait INT8",
      sourceAppId: "h3-image-official-create",
      modelFamily: "h3-image-official",
      appGroup: "image-gen",
      loras: [{ name: "styles/soft.safetensors", strength_model: 1.0 }],
      speedProfile: "balanced",
      params: { steps: 12 },
      coverFileName: coverFile,
      favorite: true,
    });

    store.upsertRecipe({
      id: "rec-krea",
      name: "Krea Poster",
      sourceAppId: "krea2-create",
      modelFamily: "krea2",
      appGroup: "image-gen",
      loras: [],
      params: { steps: 4 },
    });

    const forW4a8 = store.listRecipes({
      appId: "h3-image-official-create-w4a8",
      modelFamily: "h3-image-official",
    });
    assert.equal(forW4a8.length, 2);
    assert.equal(forW4a8[0].id, "rec-w4a8");
    assert.equal(forW4a8[0].matchKind, "exact");
    assert.equal(forW4a8[1].id, "rec-int8");
    assert.equal(forW4a8[1].matchKind, "family");
    assert.ok(forW4a8[1].coverUrl?.includes("/api/recipes/rec-int8/cover"));

    assert.equal(resolveRecipeCompatibility(forW4a8[1], "h3-image-official-create-w4a8", "h3-image-official"), "family");
    assert.equal(resolveRecipeCompatibility(store.getRecipe("rec-krea")!, "h3-image-official-create-w4a8", "h3-image-official"), null);

    const deleted = store.deleteRecipe("rec-int8");
    assert.equal(deleted?.id, "rec-int8");
    assert.equal(store.getRecipe("rec-int8"), null);
  } finally {
    cleanup();
  }
});

test("@spec:AC-REC-03 buildRecipePayloadForApp preserves prompt/seed/media_refs, clamps params, flags missing loras, respects includedSections", () => {
  const recipe: GenerationRecipe = {
    id: "r1",
    name: "Test Recipe",
    description: "",
    sourceAppId: "h3-image-official-create",
    modelFamily: "h3-image-official",
    appGroup: "image-gen",
    loras: [
      { name: "styles/ok.safetensors", strength_model: 0.7 },
      { name: "styles/missing.safetensors", strength_model: 1.0 },
    ],
    speedProfile: "nonexistent-speed",
    params: {
      steps: 99,
      cfg: 4,
      sampler_name: "invalid_sampler",
      aspect_ratio: "16:9",
      megapixels: 4,
      unknown_key: "drop-me",
    },
    includedSections: { aspect: true, dimensions: false, prompts: true },
    promptPresetIds: ["p1", "p2"],
    styleRefDisabledIds: ["p1"],
    favorite: false,
    createdAt: "2026-12-28T00:00:00Z",
    updatedAt: "2026-12-28T00:00:00Z",
  };

  const target = makeManifest({ id: "h3-image-official-create-w4a8" });
  const result = buildRecipePayloadForApp({
    recipe,
    targetManifest: target,
    currentValues: {
      prompt: "Keep my scene",
      seed: 4242,
      media_refs: [{ id: "u1", fileName: "me.png", mimeType: "image/png" }],
      aspect_ratio: "1:1",
      megapixels: 1.0,
      steps: 8,
    },
    availableLoraNames: new Set(["styles/ok.safetensors"]),
    availablePresetIds: new Set(["p1", "p2"]),
  });

  assert.equal(result.values.prompt, "Keep my scene");
  assert.equal(result.values.seed, 4242);
  assert.deepEqual(result.values.media_refs, [{ id: "u1", fileName: "me.png", mimeType: "image/png" }]);
  assert.equal(result.values.steps, 50); // clamped to max
  assert.equal(result.values.cfg, 4);
  assert.equal(result.values.sampler_name, undefined); // invalid option skipped
  assert.equal(result.values.unknown_key, undefined);
  assert.equal(result.values.aspect_ratio, "16:9"); // includedSections.aspect = true
  assert.equal(result.values.megapixels, 1.0); // includedSections.dimensions = false -> kept current
  assert.deepEqual(result.values.loras, [
    { name: "styles/ok.safetensors", strength_model: 0.7 },
    { name: "styles/missing.safetensors", strength_model: 1.0 },
  ]);
  assert.deepEqual(result.missingLoras, ["styles/missing.safetensors"]);
  assert.deepEqual(result.promptPresetIds, ["p1", "p2"]);
  assert.deepEqual(result.styleRefDisabledIds, ["p1"]);
  assert.ok(result.warnings.length >= 2);
});

test("@spec:AC-REC-03 diffRecipeFromState flags dirty on lora/speed/param change but ignores prompt/seed changes", () => {
  const recipe: GenerationRecipe = {
    id: "r1",
    name: "Diff Test",
    description: "",
    sourceAppId: "h3-image-official-create",
    modelFamily: "h3-image-official",
    appGroup: "image-gen",
    loras: [{ name: "styles/a.safetensors", strength_model: 0.8 }],
    speedProfile: "balanced",
    params: { steps: 8, cfg: 3.5 },
    includedSections: { aspect: false, dimensions: false, prompts: false },
    promptPresetIds: [],
    styleRefDisabledIds: [],
    favorite: false,
    createdAt: "2026-12-28T00:00:00Z",
    updatedAt: "2026-12-28T00:00:00Z",
  };
  const manifest = makeManifest();

  assert.equal(
    diffRecipeFromState({
      recipe,
      manifest,
      values: { prompt: "New scene", seed: 999, loras: [{ name: "styles/a.safetensors", strength_model: 0.8 }], speed_profile: "balanced", steps: 8, cfg: 3.5 },
    }),
    false,
  );
  assert.equal(
    diffRecipeFromState({
      recipe,
      manifest,
      values: { prompt: "New scene", seed: 999, loras: [{ name: "styles/a.safetensors", strength_model: 1.0 }], speed_profile: "balanced", steps: 8, cfg: 3.5 },
    }),
    true,
  );
  assert.equal(
    diffRecipeFromState({
      recipe,
      manifest,
      values: { prompt: "New scene", seed: 999, loras: [{ name: "styles/a.safetensors", strength_model: 0.8 }], speed_profile: "turbo", steps: 8, cfg: 3.5 },
    }),
    true,
  );
});
