import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { PROJECT_ROOT } from "../server/config.ts";
import { injectLoraChain } from "../server/lora-inject.ts";
import { AppRegistry, validateAppAgainstGraphAndComfy } from "../server/registry.ts";
import type { ComfyObjectInfo, ComfyPromptGraph } from "../server/types.ts";

const FIXTURES_APPS = path.join(PROJECT_ROOT, "tests", "fixtures", "apps");

describe("AppRegistry & validation", () => {
  it("loads self-contained fixture apps with matching SHA-256 and zero diagnostics @spec:AC-AGN-03", async () => {
    const registry = new AppRegistry(FIXTURES_APPS);
    const apps = registry.load();
    await registry.loadExtensions();
    assert.deepEqual(
      apps.map((a) => a.manifest.id).sort(),
      ["audio-sfx", "img-edit", "img-refs", "t2i-basic", "vid-i2v"],
    );
    for (const app of apps) {
      assert.equal(app.status, "ready", `${app.manifest.id}: ${JSON.stringify(app.diagnostics)}`);
      assert.equal(app.diagnostics.length, 0);
    }
  });

  it("reports warning on workflow hash drift and errors on missing nodes/models/types", () => {
    const registry = new AppRegistry(FIXTURES_APPS);
    registry.load();
    const base = structuredClone(registry.get("t2i-basic")!);
    base.manifest.workflow_sha256 = "0".repeat(64);
    const fakeInfo: ComfyObjectInfo = {
      UNETLoader: {
        input: { required: { unet_name: [["other.safetensors"]], weight_dtype: [["default"]] } },
      },
      CLIPTextEncode: { input: { required: { text: ["INT"] } } },
      EmptyLatentImage: { input: { required: { width: ["INT"], height: ["INT"], batch_size: ["INT"] } } },
      KSampler: { input: { required: { steps: ["INT"], seed: ["INT"] } } },
      VAEDecode: { input: { required: {} } },
    };
    const diags = validateAppAgainstGraphAndComfy(base.manifest, base.graph, base.computedSha256, fakeInfo);
    assert.ok(diags.some((d) => d.level === "warning" && d.code === "workflow_hash_drift"));
    assert.ok(diags.some((d) => d.level === "error" && d.code === "comfy_node_missing"));
    assert.ok(diags.some((d) => d.level === "error" && d.code === "comfy_type_mismatch"));
  });

  it("flags explicit leon_gallery backend when LeonLoraGallery is absent in /object_info @spec:AC-AGN-02", () => {
    const registry = new AppRegistry(FIXTURES_APPS);
    registry.load();
    const app = structuredClone(registry.get("t2i-basic")!);
    app.manifest.lora_target!.backend = "leon_gallery";
    const diags = validateAppAgainstGraphAndComfy(app.manifest, app.graph, app.computedSha256, {});
    assert.ok(diags.some((d) => d.level === "error" && /LeonLoraGallery/.test(d.message)));
  });
});

describe("injectLoraChain", () => {
  const baseGraph: ComfyPromptGraph = {
    "1": { class_type: "UNETLoader", inputs: { unet_name: "m.safetensors" } },
    "2": { class_type: "CLIPLoader", inputs: { clip_name: "c.safetensors" } },
    "3": { class_type: "KSampler", inputs: { model: ["1", 0], clip: ["2", 0] } },
  };

  it("defaults to native LoraLoaderModelOnly / LoraLoader without mutating source graph @spec:AC-AGN-02", () => {
    const modelOnly = structuredClone(baseGraph);
    injectLoraChain(
      modelOnly,
      {
        mode: "model_only",
        model_source_node: "1",
        model_source_output: 0,
        model_consumers: [{ node: "3", input: "model" }],
      },
      [{ name: "style.safetensors", strength_model: 0.8 }],
    );
    assert.equal(modelOnly["9000"].class_type, "LoraLoaderModelOnly");
    assert.equal(modelOnly["9000"].inputs.lora_name, "style.safetensors");
    assert.deepEqual(modelOnly["3"].inputs.model, ["9000", 0]);
    assert.deepEqual(baseGraph["3"].inputs.model, ["1", 0]);

    const modelAndClip = structuredClone(baseGraph);
    injectLoraChain(
      modelAndClip,
      {
        mode: "model_and_clip",
        model_source_node: "1",
        model_source_output: 0,
        model_consumers: [{ node: "3", input: "model" }],
        clip_source_node: "2",
        clip_source_output: 0,
        clip_consumers: [{ node: "3", input: "clip" }],
      },
      [
        { name: "a.safetensors", strength_model: 0.7, strength_clip: 0.5 },
        { name: "b.safetensors", strength_model: 0.4, strength_clip: 0.4 },
      ],
    );
    assert.equal(modelAndClip["9000"].class_type, "LoraLoader");
    assert.equal(modelAndClip["9001"].class_type, "LoraLoader");
    assert.deepEqual(modelAndClip["3"].inputs.model, ["9001", 0]);
    assert.deepEqual(modelAndClip["3"].inputs.clip, ["9001", 1]);
  });

  it("supports optional LeonLoraGallery injection and merges into existing nodes @spec:AC-AGN-02", () => {
    const graph = structuredClone(baseGraph);
    injectLoraChain(
      graph,
      {
        mode: "model_and_clip",
        model_source_node: "1",
        model_source_output: 0,
        model_consumers: [{ node: "3", input: "model" }],
        clip_source_node: "2",
        clip_source_output: 0,
        clip_consumers: [{ node: "3", input: "clip" }],
      },
      [{ name: "w4a8_fast.safetensors", strength_model: 1.0 }],
      { useLoraGallery: true },
    );
    assert.equal(graph["9000"].class_type, "LeonLoraGallery");
    assert.equal(graph["9000"].inputs.apply_mode, "auto");
    assert.deepEqual(graph["3"].inputs.model, ["9000", 0]);
    assert.deepEqual(graph["3"].inputs.clip, ["9000", 1]);

    injectLoraChain(
      graph,
      {
        mode: "model_only",
        model_source_node: "9000",
        model_source_output: 0,
        model_consumers: [{ node: "3", input: "model" }],
      },
      [{ name: "user_style.safetensors", strength_model: 0.6 }],
      { position: "append" },
    );
    assert.equal(graph["9001"], undefined);
    const stack = JSON.parse(String(graph["9000"].inputs.stack_json)) as Array<{ name: string }>;
    assert.equal(stack.length, 2);
  });
});
