import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { PROJECT_ROOT } from "../server/config.ts";
import { AppRegistry } from "../server/registry.ts";
import { buildExecutionGraph } from "../server/runner.ts";
import { transferDraft } from "../web/src/state/draftStore.ts";
import type { StudioApp } from "../web/src/types.ts";

const FIXTURES_APPS = path.join(PROJECT_ROOT, "tests", "fixtures", "apps");

function toStudioApp(loaded: ReturnType<AppRegistry["get"]>): StudioApp {
  const m = loaded!.manifest;
  return {
    id: m.id,
    name: m.name,
    short_name: m.short_name ?? m.name,
    model_family: m.model_family ?? m.id,
    family_label: m.family_label ?? m.short_name ?? m.name,
    variant_label: m.variant_label ?? m.short_name ?? m.name,
    variant_order: m.variant_order ?? 0,
    description: m.description,
    group: m.group,
    zone: m.zone,
    output_kind: m.output_kind,
    supports_batch_native: m.supports_batch_native ?? false,
    refine_multimodal: m.refine_multimodal ?? false,
    has_loras: Boolean(m.lora_target),
    has_media_refs: m.modules.some((mod) => mod.kind === "media_refs"),
    has_keyframes: m.modules.some((mod) => mod.kind === "keyframes"),
    has_aspect_lock: Boolean(m.aspect_lock),
    base_model_hint: m.lora_target?.base_model_hint ?? null,
    modules: m.modules,
    params: (m.params ?? []) as StudioApp["params"],
    status: loaded!.status,
    diagnostics: loaded!.diagnostics,
    workflow_sha256: loaded!.computedSha256,
  };
}

describe("Draft transfer, free steps & aspect_lock", () => {
  it("transfers prompt, normalized aspect_ratio, seed and media_refs while isolating app-specific params @spec:AC-AGN-03", () => {
    const registry = new AppRegistry(FIXTURES_APPS);
    registry.load();
    const refsApp = toStudioApp(registry.get("img-refs"));
    const t2iApp = toStudioApp(registry.get("t2i-basic"));

    const transferred = transferDraft(
      refsApp,
      {
        prompt: "espresso studio still life",
        media_refs: [{ id: "u1", fileName: "ref.png", mimeType: "image/png" }],
        aspect_ratio: "16:9 (Widescreen)",
        seed: 777,
        steps: 12,
      },
      t2iApp,
      { steps: 8 },
    );

    assert.equal(transferred.prompt, "espresso studio still life");
    assert.equal(transferred.aspect_ratio, "16:9");
    assert.equal(transferred.seed, 777);
    assert.equal(transferred.steps, 8, "steps remain independent per app");
  });

  it("applies aspect_lock only when media_ref is present if requires_media_ref is set @spec:AC-AGN-03", () => {
    const registry = new AppRegistry(FIXTURES_APPS);
    registry.load();
    const refsApp = registry.get("img-refs")!;

    const withRef = buildExecutionGraph(
      refsApp,
      { prompt: "editorial poster", steps: 16, lock_ref_aspect: true },
      123,
      [],
      [{ id: "r1", fileName: "r1.png", mimeType: "image/png", comfyFilename: "r1.png", comfySubfolder: "comfystudio" }],
    );
    assert.equal(withRef["4"].inputs.steps, 16);
    assert.equal(withRef["3"].inputs.batch_size, 1);

    const noRef = buildExecutionGraph(
      refsApp,
      { prompt: "editorial poster", steps: 10, lock_ref_aspect: true },
      123,
      [],
      [],
    );
    assert.equal(noRef["4"].inputs.steps, 10);
  });

  it("preserves and converts media_refs between keyframes and media_refs apps @spec:AC-AGN-03", () => {
    const registry = new AppRegistry(FIXTURES_APPS);
    registry.load();
    const i2v = toStudioApp(registry.get("vid-i2v"));
    const refsApp = toStudioApp(registry.get("img-refs"));

    const toRefs = transferDraft(
      i2v,
      {
        prompt: "walk",
        media_refs: [
          { id: "k1", fileName: "start.png", mimeType: "image/png", role: "first_frame" },
          { id: "k2", fileName: "end.png", mimeType: "image/png", role: "last_frame" },
        ],
      },
      refsApp,
      undefined,
    );
    assert.deepEqual(
      (toRefs.media_refs as Array<{ id: string; role: string }>).map((r) => [r.id, r.role]),
      [["k1", "reference"], ["k2", "reference"]],
    );

    const backToKf = transferDraft(
      refsApp,
      {
        prompt: "walk",
        media_refs: [
          { id: "a1", fileName: "voice.wav", mimeType: "audio/wav", role: "reference" },
          { id: "img1", fileName: "first.png", mimeType: "image/png", role: "reference" },
          { id: "img2", fileName: "last.png", mimeType: "image/png", role: "reference" },
        ],
      },
      i2v,
      undefined,
    );
    assert.deepEqual(
      (backToKf.media_refs as Array<{ id: string; role: string }>).map((r) => [r.id, r.role]),
      [["img1", "first_frame"], ["img2", "last_frame"]],
    );
  });
});
