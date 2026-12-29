import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveMentions } from "../server/mentions.ts";
import { refinePrompt } from "../server/refine.ts";
import { StudioStore } from "../server/store.ts";
import type { LoadedApp, MediaRef, StudioSettings } from "../server/types.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

describe("resolveMentions", () => {
  const refs: MediaRef[] = [
    { id: "ref-extra", fileName: "jacket.png", mimeType: "image/png", role: "reference" },
    { id: "ref-src", fileName: "portrait.png", mimeType: "image/png", role: "source" },
    { id: "ref-vid", fileName: "walk.mp4", mimeType: "video/mp4", role: "reference" },
    { id: "ref-aud", fileName: "voice.wav", mimeType: "audio/wav", role: "reference" },
    { id: "ref-mask", fileName: "mask.png", mimeType: "image/png", role: "mask" },
  ];

  it("orders source as image 1 and resolves Ideogram format", () => {
    const out = resolveMentions(
      "Put [[ref:ref-extra]] on [[ref:ref-src]]",
      refs,
      { image: "image {n}" },
    );
    assert.equal(out, "Put image 2 on image 1");
  });

  it("resolves H3 Picture/Video/Audio format independently per kind", () => {
    const out = resolveMentions(
      "Combine [[ref:ref-src]] and [[ref:ref-extra]] with motion [[ref:ref-vid]] and [[ref:ref-aud]]",
      refs,
      { image: "<Picture {n}>", video: "<Video {n}>", audio: "<Audio {n}>" },
    );
    assert.equal(out, "Combine <Picture 1> and <Picture 2> with motion <Video 1> and <Audio 1>");
  });

  it("drops deleted/unknown mention tokens cleanly", () => {
    const out = resolveMentions("Keep [[ref:ref-src]] remove [[ref:missing-id]] now", refs);
    assert.equal(out, "Keep image 1 remove now");
  });
});

describe("refinePrompt with source, extra refs, and mask", () => {
  it("labels and sends base source, extra reference, and mask PNG to multimodal LLM", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cs-refine-mask-"));
    const uploadsDir = path.join(tmp, "uploads");
    fs.mkdirSync(uploadsDir, { recursive: true });
    const png1x1 = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=",
      "base64",
    );
    fs.writeFileSync(path.join(uploadsDir, "src.png"), png1x1);
    fs.writeFileSync(path.join(uploadsDir, "extra.png"), png1x1);
    fs.writeFileSync(path.join(uploadsDir, "mask.png"), png1x1);

    const settings: StudioSettings = {
      comfyUrl: "http://127.0.0.1:8190",
      comfyModelsDir: tmp,
      comfyLorasDir: tmp,
      tailscaleUrl: "",
      refMaxMp: 1.0,
      refine: {
        provider: "local",
        localBaseUrl: "http://127.0.0.1:1234/v1",
        localModel: "qwen-vl",
        openaiBaseUrl: "",
        openaiModel: "",
        openaiApiKey: "",
      },
      civitaiApiKey: "",
    };

    const store = new StudioStore({
      dataDir: path.join(tmp, "data"),
      outputsDir: path.join(tmp, "outputs"),
      uploadsDir,
      defaultSettings: settings,
    });
    store.insertUpload({ id: "u-src", fileName: "src.png", relativePath: "src.png", mimeType: "image/png", sizeBytes: png1x1.length, createdAt: new Date().toISOString() });
    store.insertUpload({ id: "u-extra", fileName: "extra.png", relativePath: "extra.png", mimeType: "image/png", sizeBytes: png1x1.length, createdAt: new Date().toISOString() });
    store.insertUpload({ id: "u-mask", fileName: "mask.png", relativePath: "mask.png", mimeType: "image/png", sizeBytes: png1x1.length, createdAt: new Date().toISOString() });

    let capturedBody: { messages: Array<{ role: string; content: unknown }> } | null = null;
    const mockFetch: typeof fetch = async (_url, init) => {
      capturedBody = JSON.parse(String(init?.body));
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "Replace masked area of image 1 with jacket from image 2." } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const app: LoadedApp = {
      manifest: {
        id: "ideogram46-edit",
        name: "Edit",
        description: "",
        group: "image-edit",
        zone: "rail",
        workflow: "workflow.api.json",
        workflow_sha256: "a".repeat(64),
        output_kind: "image",
        output_nodes: ["1"],
        refine_multimodal: true,
        mention_format: { image: "image {n}" },
        modules: [],
        bindings: [],
      },
      dir: tmp,
      workflowPath: path.join(tmp, "workflow.api.json"),
      graph: {},
      computedSha256: "a".repeat(64),
      diagnostics: [],
      status: "ready",
    };

    const result = await refinePrompt({
      prompt: "put [[ref:u-extra]] on [[ref:u-src]] inside the painted region",
      app,
      settings,
      mediaRefs: [
        { id: "u-extra", fileName: "extra.png", mimeType: "image/png", role: "reference" },
        { id: "u-src", fileName: "src.png", mimeType: "image/png", role: "source" },
        { id: "u-mask", fileName: "mask.png", mimeType: "image/png", role: "mask" },
      ],
      store,
      fetchImpl: mockFetch,
    });

    assert.equal(result.refinedPrompt, "Replace masked area of image 1 with jacket from image 2.");
    assert.ok(capturedBody);
    const parts = (capturedBody as { messages: Array<{ content: Array<{ type: string; text?: string }> }> }).messages[1].content;
    const textJoined = parts.filter((p) => p.type === "text").map((p) => p.text ?? "").join("\n");
    const imageParts = parts.filter((p) => p.type === "image_url");
    assert.equal(imageParts.length, 3, "expected source + extra ref + mask images");
    assert.match(textJoined, /put image 2 on image 1/);
    assert.match(textJoined, /base image to edit/i);
    assert.match(textJoined, /WHITE = area to edit/i);

    store.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });
});
