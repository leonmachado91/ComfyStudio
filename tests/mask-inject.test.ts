import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { injectMaskInpaint } from "../server/mask-inject.ts";
import { validateAppAgainstGraphAndComfy } from "../server/registry.ts";
import type { AppManifest, ComfyPromptGraph, MaskTarget } from "../server/types.ts";

function makeEditGraph(): ComfyPromptGraph {
  return {
    "204": { class_type: "VAELoader", inputs: { vae_name: "flux2-vae.safetensors" } },
    "210": { class_type: "GalleryToIdeogram46Encode", inputs: { prompt: "", match_reference: true } },
    "305": { class_type: "SamplerCustomAdvanced", inputs: { latent_image: ["210", 1] } },
    "307": { class_type: "VAEDecode", inputs: { samples: ["305", 0], vae: ["204", 0] } },
    "308": { class_type: "Ideogram46OptionalSnapback", inputs: { image: ["307", 0], enable: true, feather: 60 } },
    "309": { class_type: "SaveImage", inputs: { images: ["308", 0], filename_prefix: "comfystudio/test_" } },
  };
}

const VALID_TARGET: MaskTarget = {
  mode: "latent_inpaint",
  latent_consumer: { node: "305", input: "latent_image" },
  image_source: { node: "210", output: 2 },
  vae_source: { node: "204", output: 0 },
  decoded_source: { node: "307", output: 0 },
  composite_consumers: [{ node: "309", input: "images" }],
  width_source: { node: "210", output: 4 },
  height_source: { node: "210", output: 5 },
  disable_when_masked: [{ node: "308", field: "enable", value: false }],
};

describe("mask_target validation & injectMaskInpaint", () => {
  it("reports mask_target_node_missing when manifest references missing nodes", () => {
    const graph = makeEditGraph();
    const manifest: AppManifest = {
      id: "test-edit",
      name: "Test Edit",
      description: "test",
      group: "image-edit",
      zone: "rail",
      workflow: "workflow.api.json",
      workflow_sha256: "a".repeat(64),
      output_kind: "image",
      output_nodes: ["309"],
      modules: [{ id: "prompt", kind: "prompt" }],
      params: [{ key: "prompt", module: "prompt", type: "string", label: "Prompt", default: "" }],
      bindings: [{ param: "prompt", node: "210", field: "prompt", expected_type: "STRING" }],
      mask_target: {
        ...VALID_TARGET,
        latent_consumer: { node: "999", input: "latent_image" },
        disable_when_masked: [{ node: "888", field: "enable", value: false }],
      },
    };
    const diags = validateAppAgainstGraphAndComfy(manifest, graph, "a".repeat(64));
    const missing = diags.filter((d) => d.code === "mask_target_node_missing");
    assert.ok(missing.length >= 2, `expected >= 2 mask_target_node_missing diagnostics, got ${JSON.stringify(diags)}`);
  });

  it("leaves graph untouched when maskRef is undefined", () => {
    const graph = makeEditGraph();
    const before = structuredClone(graph);
    injectMaskInpaint(graph, VALID_TARGET, undefined);
    assert.deepEqual(graph, before);
  });

  it("injects latent inpaint chain on encoded base image, disables snapback, and composites output", () => {
    const graph = makeEditGraph();
    injectMaskInpaint(
      graph,
      VALID_TARGET,
      {
        id: "m1",
        fileName: "mask.png",
        mimeType: "image/png",
        role: "mask",
        comfyFilename: "mask.png",
        comfySubfolder: "comfystudio",
      },
      { expand: 10, blurRadius: 14 },
    );

    assert.equal(graph["308"].inputs.enable, false);

    const latentRef = graph["305"].inputs.latent_image as [string, number];
    assert.ok(Array.isArray(latentRef));
    const noiseMaskNode = graph[latentRef[0]];
    assert.equal(noiseMaskNode.class_type, "SetLatentNoiseMask");

    const vaeEncRef = noiseMaskNode.inputs.samples as [string, number];
    const vaeEncNode = graph[vaeEncRef[0]];
    assert.equal(vaeEncNode.class_type, "VAEEncode");
    assert.deepEqual(vaeEncNode.inputs.vae, ["204", 0]);

    const scaledBaseRef = vaeEncNode.inputs.pixels as [string, number];
    const scaledBaseNode = graph[scaledBaseRef[0]];
    assert.equal(scaledBaseNode.class_type, "ImageScale");
    assert.deepEqual(scaledBaseNode.inputs.image, ["210", 2]);

    const saveRef = graph["309"].inputs.images as [string, number];
    const compositeNode = graph[saveRef[0]];
    assert.equal(compositeNode.class_type, "ImageCompositeMasked");
    assert.deepEqual(compositeNode.inputs.destination, scaledBaseRef);
    assert.deepEqual(compositeNode.inputs.source, ["307", 0]);
    assert.deepEqual(compositeNode.inputs.mask, noiseMaskNode.inputs.mask);

    const loadMaskNode = Object.values(graph).find((n) => n.class_type === "LoadImage");
    assert.ok(loadMaskNode);
    assert.equal(loadMaskNode.inputs.image, "comfystudio/mask.png");

    const blurNode = Object.values(graph).find((n) => n.class_type === "GrowMaskWithBlur");
    assert.ok(blurNode);
    assert.equal(blurNode.inputs.expand, 10);
    assert.equal(blurNode.inputs.blur_radius, 14);
  });

  it("supports h3_av_inpaint mode using H3InjectVideoLatent and MiniMaxH3SetAVNoiseMask with no post composite", () => {
    const h3Graph: ComfyPromptGraph = {
      "14": { class_type: "LeonPH3ImagePrepare", inputs: {} },
      "16": { class_type: "MiniMaxH3EasyMediaSplitter", inputs: { media_bundle: ["15", 0] } },
      "2703": { class_type: "VAELoader", inputs: {} },
      "3468": { class_type: "LazySwitch2 (obvpm)", inputs: {} },
      "6": { class_type: "SamplerCustomAdvanced", inputs: { latent_image: ["14", 1] } },
      "19": { class_type: "LeonH3SPEEDSamplerManual", inputs: { latent_image: ["14", 1] } },
      "2989": { class_type: "SaveImage", inputs: { images: ["3094", 0] } },
    };
    injectMaskInpaint(
      h3Graph,
      {
        mode: "h3_av_inpaint",
        image_source: { node: "16", output: 0 },
        latent_source: { node: "14", output: 1 },
        vae_source: { node: "2703", output: 0 },
        width_source: { node: "3468", output: 0 },
        height_source: { node: "3468", output: 1 },
        latent_consumers: [
          { node: "6", input: "latent_image" },
          { node: "19", input: "latent_image" },
        ],
      },
      {
        id: "m2",
        fileName: "mask.png",
        mimeType: "image/png",
        role: "mask",
        comfyFilename: "mask.png",
        comfySubfolder: "comfystudio",
      },
    );
    const latentRef = h3Graph["6"].inputs.latent_image as [string, number];
    assert.deepEqual(latentRef, h3Graph["19"].inputs.latent_image);
    const setMaskNode = h3Graph[latentRef[0]];
    assert.equal(setMaskNode.class_type, "MiniMaxH3SetAVNoiseMask");
    const injectRef = setMaskNode.inputs.latent as [string, number];
    assert.equal(h3Graph[injectRef[0]].class_type, "H3InjectVideoLatent");
    assert.equal(Object.values(h3Graph).filter((n) => n.class_type === "ImageCompositeMasked").length, 0);
    assert.deepEqual(h3Graph["2989"].inputs.images, ["3094", 0]);
  });

  it("supports pure latent_inpaint without post-hoc ImageCompositeMasked", () => {
    const g: ComfyPromptGraph = {
      "33": { class_type: "VAELoader", inputs: {} },
      "3458": { class_type: "MiniMaxH3EasyMediaSplitter", inputs: {} },
      "3468": { class_type: "LazySwitch2 (obvpm)", inputs: {} },
      "3507": { class_type: "SamplerCustomAdvanced", inputs: { latent_image: ["34", 1] } },
      "9": { class_type: "SaveImage", inputs: { images: ["37", 0] } },
    };
    injectMaskInpaint(
      g,
      {
        mode: "latent_inpaint",
        image_source: { node: "3458", output: 0 },
        vae_source: { node: "33", output: 0 },
        width_source: { node: "3468", output: 0 },
        height_source: { node: "3468", output: 1 },
        latent_consumer: { node: "3507", input: "latent_image" },
      },
      {
        id: "m3",
        fileName: "mask.png",
        mimeType: "image/png",
        role: "mask",
        comfyFilename: "mask.png",
        comfySubfolder: "comfystudio",
      },
    );
    const ref = g["3507"].inputs.latent_image as [string, number];
    assert.equal(g[ref[0]].class_type, "SetLatentNoiseMask");
    assert.equal(Object.values(g).filter((n) => n.class_type === "ImageCompositeMasked").length, 0);
    assert.deepEqual(g["9"].inputs.images, ["37", 0]);
  });
});
