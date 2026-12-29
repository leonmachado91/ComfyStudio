import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  JobMetricsTracker,
  buildAppMetricEstimate,
  classifyComfyNode,
} from "../server/metrics.ts";
import { StudioStore } from "../server/store.ts";
import type { JobRecord, StudioSettings } from "../server/types.ts";

function makeSettings(tmp: string): StudioSettings {
  return {
    comfyUrl: "http://127.0.0.1:8190",
    comfyModelsDir: tmp,
    comfyLorasDir: path.join(tmp, "loras"),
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
}

describe("Generation metrics & LoRA favorites persistence", () => {
  it("classifies ComfyUI nodes and computes live stage timings & ETA", () => {
    assert.equal(classifyComfyNode("UNETLoader").stage, "load_model");
    assert.equal(classifyComfyNode("VAEDecode").stage, "decode");
    assert.equal(classifyComfyNode("VideoDeflicker").stage, "deflicker");
    assert.equal(classifyComfyNode("SamplerCustomAdvanced").stage, "sample");

    const tracker = new JobMetricsTracker({
      startedMs: 1_000,
      appGroup: "video",
      estimate: {
        appId: "h3-t2v",
        sampleCount: 3,
        medianTotalMs: 60_000,
        avgStepMs: 4_000,
        avgPostMs: 10_000,
        stages: [{ stage: "decode", label: "Decodificando VAE", avgMs: 6_000 }],
      },
    });
    tracker.setGraph({
      "1": { class_type: "UNETLoader", inputs: {} },
      "2": { class_type: "SamplerCustomAdvanced", inputs: {} },
      "3": { class_type: "VAEDecode", inputs: {} },
    });

    const mLoad = tracker.enterNode("1", 2_000).metrics;
    assert.equal(mLoad.stage, "load_model");
    assert.equal(mLoad.stageLabel, "Carregando modelo");

    tracker.enterNode("2", 12_000);
    tracker.recordStep(1, 5, 19_000);
    tracker.recordStep(2, 5, 24_000);
    const mStep3 = tracker.recordStep(3, 5, 29_000);
    assert.equal(mStep3.avgStepMs, 5_000);
    assert.ok(typeof mStep3.etaMs === "number" && mStep3.etaMs > 10_000, `unexpected etaMs: ${mStep3.etaMs}`);

    tracker.enterNode("3", 39_000);
    const done = tracker.finish(47_000);
    assert.equal(done.totalDurationMs, 46_000);
    assert.equal(done.etaMs, 0);
    assert.equal(done.stages.length, 3);
    assert.equal(done.stages[0].durationMs, 10_000);
    assert.equal(done.stages[2].durationMs, 8_000);
  });

  it("builds historical estimates filtered by app and resolution bucket", () => {
    const jobs: JobRecord[] = [
      {
        id: "j1",
        batchId: "b1",
        appId: "krea2-create",
        appGroup: "image-gen",
        status: "succeeded",
        progress: 1,
        prompt: "a",
        seed: 1,
        params: { megapixels: 1.0 },
        loras: [],
        mediaRefs: [],
        outputIds: [],
        metrics: {
          avgStepMs: 1_200,
          totalDurationMs: 12_000,
          stages: [{ stage: "sample", label: "Gerando", startedAt: "2026-01-01T00:00:00Z", durationMs: 8_000 }],
        },
        createdAt: "2026-01-01T00:00:00Z",
        startedAt: "2026-01-01T00:00:00Z",
        finishedAt: "2026-01-01T00:00:12Z",
      },
      {
        id: "j2",
        batchId: "b2",
        appId: "krea2-create",
        appGroup: "image-gen",
        status: "succeeded",
        progress: 1,
        prompt: "b",
        seed: 2,
        params: { megapixels: 1.0 },
        loras: [],
        mediaRefs: [],
        outputIds: [],
        metrics: {
          avgStepMs: 1_600,
          totalDurationMs: 16_000,
          stages: [{ stage: "sample", label: "Gerando", startedAt: "2026-01-01T00:01:00Z", durationMs: 10_000 }],
        },
        createdAt: "2026-01-01T00:01:00Z",
        startedAt: "2026-01-01T00:01:00Z",
        finishedAt: "2026-01-01T00:01:16Z",
      },
    ];
    const est = buildAppMetricEstimate("krea2-create", jobs, { megapixels: 1.0 });
    assert.equal(est.sampleCount, 2);
    assert.equal(est.medianTotalMs, 14_000);
    assert.equal(est.avgStepMs, 1_400);
    assert.equal(est.stages[0].avgMs, 9_000);
  });

  it("persists LoRA favorites independently of local files and survives deletion", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cs-favs-"));
    try {
      const store = new StudioStore({
        dataDir: tmp,
        outputsDir: path.join(tmp, "out"),
        uploadsDir: path.join(tmp, "up"),
        defaultSettings: makeSettings(tmp),
      });
      const saved = store.upsertLoraFavorite({
        id: "civitai:999",
        source: "civitai",
        modelId: 999,
        versionId: 1234,
        label: "Warm Analog Film",
        baseModel: "Krea 2",
        baseFamily: "krea2",
        category: "style",
        creator: "analog_maker",
        description: "Nice grain",
        trainedWords: ["analog_film"],
        recommendedWeight: 0.9,
        previewUrl: "https://example.com/film.jpg",
        sourceUrl: "https://civitai.com/models/999",
        downloadUrl: "https://civitai.com/api/download/models/1234",
        fileName: "warm_analog.safetensors",
        fileSizeBytes: 150_000_000,
        createdAt: new Date().toISOString(),
      });
      assert.equal(saved.id, "civitai:999");
      assert.equal(store.listLoraFavorites().length, 1);
      assert.equal(store.getLoraFavorite("civitai:999")?.downloadUrl, "https://civitai.com/api/download/models/1234");
      assert.deepEqual(store.getLoraFavorite("civitai:999")?.trainedWords, ["analog_film"]);

      const deleted = store.deleteLoraFavorite("civitai:999");
      assert.equal(deleted?.id, "civitai:999");
      assert.equal(store.listLoraFavorites().length, 0);
      store.close();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
