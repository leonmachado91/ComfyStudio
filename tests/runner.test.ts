import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { ComfyClient } from "../server/comfy-client.ts";
import { PROJECT_ROOT } from "../server/config.ts";
import { AppRegistry } from "../server/registry.ts";
import { StudioRunner, buildExecutionGraph } from "../server/runner.ts";
import { StudioStore } from "../server/store.ts";
import type { ComfyPromptGraph, StudioSettings } from "../server/types.ts";

const FIXTURES_APPS = path.join(PROJECT_ROOT, "tests", "fixtures", "apps");

const TINY_PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082",
  "hex",
);

describe("StudioRunner sequential queue against mock ComfyUI", () => {
  let mockServer: http.Server;
  let mockUrl = "";
  let tempDir = "";
  let receivedPrompts: ComfyPromptGraph[] = [];
  let promptCounter = 0;

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "comfystudio-test-"));
    mockServer = http.createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (req.method === "POST" && url.pathname === "/prompt") {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(Buffer.from(c));
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { prompt: ComfyPromptGraph };
        receivedPrompts.push(body.prompt);
        promptCounter += 1;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ prompt_id: `mock-${promptCounter}` }));
        return;
      }
      if (req.method === "GET" && url.pathname.startsWith("/history/")) {
        const id = url.pathname.split("/").pop()!;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            [id]: {
              status: { status_str: "success", completed: true },
              outputs: {
                "6": {
                  images: [{ filename: `${id}.png`, subfolder: "comfystudio", type: "output" }],
                },
              },
            },
          }),
        );
        return;
      }
      if (req.method === "GET" && url.pathname === "/view") {
        res.writeHead(200, { "Content-Type": "image/png" });
        res.end(TINY_PNG);
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", () => resolve()));
    const addr = mockServer.address();
    if (!addr || typeof addr === "string") throw new Error("Mock server address missing");
    mockUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function makeStore(sub: string): StudioStore {
    const dir = path.join(tempDir, sub);
    const defaultSettings: StudioSettings = {
      comfyUrl: mockUrl,
      comfyModelsDir: dir,
      comfyLorasDir: path.join(dir, "loras"),
      tailscaleUrl: "",
      refMaxMp: 1.0,
      refine: {
        provider: "local",
        localBaseUrl: "",
        localModel: "",
        openaiBaseUrl: "",
        openaiModel: "",
        openaiApiKey: "",
      },
      civitaiApiKey: "",
    };
    return new StudioStore({
      dataDir: dir,
      outputsDir: path.join(dir, "outputs"),
      uploadsDir: path.join(dir, "uploads"),
      defaultSettings,
    });
  }

  it("splits quantity=2 into sequential jobs, injects params/native LoRA, persists PNGs and toggles favorite @spec:AC-AGN-02 @spec:AC-AGN-03", async () => {
    receivedPrompts = [];
    const store = makeStore("q2");
    const registry = new AppRegistry(FIXTURES_APPS);
    registry.load();
    const runner = new StudioRunner({
      comfy: new ComfyClient(mockUrl),
      registry,
      store,
      outputsDir: path.join(tempDir, "q2", "outputs"),
      pollIntervalMs: 25,
    });

    const jobs = runner.enqueue({
      appId: "t2i-basic",
      params: {
        prompt: "quiet espresso bar at night",
        draft_prompt: "café escuro à noite",
        steps: 6,
        seed: 100,
        quantity: 2,
        loras: [{ name: "demo/style.safetensors", strength_model: 0.7 }],
      },
    });
    assert.equal(jobs.length, 2);
    assert.equal(jobs[0].seed, 100);
    assert.equal(jobs[1].seed, 101);

    const deadline = Date.now() + 4000;
    while (Date.now() < deadline && store.listOutputs({ appId: "t2i-basic" }).length < 2) {
      await new Promise((r) => setTimeout(r, 30));
    }
    assert.equal(receivedPrompts.length, 2);
    assert.equal(receivedPrompts[0]["2"].inputs.text, "quiet espresso bar at night");
    assert.equal(receivedPrompts[0]["4"].inputs.steps, 6);
    assert.equal(receivedPrompts[0]["9000"].class_type, "LoraLoaderModelOnly");
    assert.equal(receivedPrompts[0]["9000"].inputs.lora_name, "demo/style.safetensors");

    const outputs = store.listOutputs({ appId: "t2i-basic" });
    assert.equal(outputs.length, 2);
    const fav = store.setOutputFavorite(outputs[0].id, true);
    assert.equal(fav?.favorite, true);
    runner.stop();
    store.close();
  });

  it("reconciles an interrupted job with promptId that already completed in ComfyUI @spec:AC-AGN-03", async () => {
    const store = makeStore("reconcile");
    const registry = new AppRegistry(FIXTURES_APPS);
    registry.load();
    store.upsertJob({
      id: "orphan-job-1",
      batchId: "b-1",
      appId: "t2i-basic",
      appGroup: "image-gen",
      status: "running",
      progress: 0.5,
      promptId: "orphan-99",
      prompt: "recovered shot",
      seed: 42,
      params: {},
      loras: [],
      mediaRefs: [],
      outputIds: [],
      createdAt: new Date().toISOString(),
    });
    const runner = new StudioRunner({
      comfy: new ComfyClient(mockUrl),
      registry,
      store,
      outputsDir: path.join(tempDir, "reconcile", "outputs"),
      pollIntervalMs: 25,
    });
    runner.start();
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline && store.getJob("orphan-job-1")?.status !== "succeeded") {
      await new Promise((r) => setTimeout(r, 30));
    }
    assert.equal(store.getJob("orphan-job-1")?.status, "succeeded");
    assert.equal(store.listOutputs({ appId: "t2i-basic" }).length, 1);
    runner.stop();
    store.close();
  });

  it("injects DynamicCombo format.quality for mp3/opus and omits it for flac on SaveAudioAdvanced @spec:AC-AGN-03", () => {
    const registry = new AppRegistry(FIXTURES_APPS);
    registry.load();
    const sfx = registry.get("audio-sfx")!;

    const mp3 = buildExecutionGraph(sfx, { prompt: "rain", format: "mp3", quality: "320k" }, 1, []);
    assert.equal(mp3["2"].inputs.format, "mp3");
    assert.equal(mp3["2"].inputs["format.quality"], "320k");

    const opus = buildExecutionGraph(sfx, { prompt: "rain", format: "opus", quality: "192k" }, 1, []);
    assert.equal(opus["2"].inputs.format, "opus");
    assert.equal(opus["2"].inputs["format.quality"], "192k");

    const flac = buildExecutionGraph(sfx, { prompt: "rain", format: "flac", quality: "320k" }, 1, []);
    assert.equal(flac["2"].inputs.format, "flac");
    assert.equal("format.quality" in flac["2"].inputs, false);
  });

  it("skips media_refs uploads on text-only apps like t2i-basic @spec:AC-AGN-03", async () => {
    const store = makeStore("refine-only");
    const registry = new AppRegistry(FIXTURES_APPS);
    registry.load();
    const runner = new StudioRunner({
      comfy: new ComfyClient(mockUrl),
      registry,
      store,
      outputsDir: path.join(tempDir, "refine-only", "outputs"),
      pollIntervalMs: 25,
    });
    const prevCount = receivedPrompts.length;
    runner.enqueue({
      appId: "t2i-basic",
      params: {
        prompt: "lighthouse in mist",
        media_refs: [{ id: "nonexistent-refine-only", fileName: "ref.png", mimeType: "image/png", role: "style_ref" }],
      },
    });
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline && receivedPrompts.length <= prevCount) {
      await new Promise((r) => setTimeout(r, 30));
    }
    assert.ok(receivedPrompts.length > prevCount);
    runner.stop();
    store.close();
  });
});
