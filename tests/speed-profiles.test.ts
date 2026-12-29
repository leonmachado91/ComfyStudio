import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { PROJECT_ROOT } from "../server/config.ts";
import { buildAppMetricEstimate } from "../server/metrics.ts";
import { AppRegistry, validateAppAgainstGraphAndComfy } from "../server/registry.ts";
import { buildExecutionGraph } from "../server/runner.ts";
import type { ComfyObjectInfo, JobRecord } from "../server/types.ts";

const FIXTURES_APPS = path.join(PROJECT_ROOT, "tests", "fixtures", "apps");

describe("Speed profiles & native LoRA safety", () => {
  it("applies speed profile LoRA before user LoRAs using native LoraLoaderModelOnly by default @spec:AC-AGN-02 @spec:AC-AGN-03", () => {
    const registry = new AppRegistry(FIXTURES_APPS);
    registry.load();
    const app = registry.get("t2i-basic")!;

    const fast = buildExecutionGraph(
      app,
      { prompt: "neon sign", speed_profile: "fast" },
      123,
      [{ name: "demo/style.safetensors", strength_model: 0.6 }],
      [],
    );
    assert.equal(fast["4"].inputs.steps, 4);
    assert.equal(fast["9000"].class_type, "LoraLoaderModelOnly");
    assert.equal(fast["9000"].inputs.lora_name, "demo/fast_4step.safetensors");
    assert.equal(fast["9001"].class_type, "LoraLoaderModelOnly");
    assert.equal(fast["9001"].inputs.lora_name, "demo/style.safetensors");
    assert.deepEqual(fast["4"].inputs.model, ["9001", 0]);

    const base = buildExecutionGraph(app, { prompt: "neon sign", speed_profile: "base" }, 123, [], []);
    assert.equal(base["4"].inputs.steps, 20);
    assert.equal(base["9000"], undefined);
  });

  it("marks only the missing-LoRA profile unavailable without breaking the app @spec:AC-AGN-03", () => {
    const registry = new AppRegistry(FIXTURES_APPS);
    registry.load();
    const app = structuredClone(registry.get("t2i-basic")!);
    const fakeInfo: ComfyObjectInfo = {
      LoraLoaderModelOnly: {
        input: { required: { lora_name: [["demo/other.safetensors"]] } },
      },
    };
    const diags = validateAppAgainstGraphAndComfy(app.manifest, app.graph, app.computedSha256, fakeInfo);
    assert.equal(diags.some((d) => d.level === "error" && d.code === "speed_profile_lora_missing"), false);
    assert.equal(diags.some((d) => d.level === "warning" && d.code === "speed_profile_lora_missing"), true);
    assert.equal(app.manifest.speed_profiles!.find((p) => p.id === "fast")!.available, false);
    assert.equal(app.manifest.speed_profiles!.find((p) => p.id === "base")!.available, true);
  });

  it("buckets historical metric estimates by speed_profile", () => {
    const makeJob = (id: string, speed: string, totalMs: number): JobRecord => ({
      id,
      batchId: id,
      appId: "t2i-basic",
      appGroup: "image-gen",
      status: "succeeded",
      progress: 1,
      prompt: "p",
      seed: 1,
      params: { megapixels: 1, speed_profile: speed },
      loras: [],
      mediaRefs: [],
      outputIds: [],
      createdAt: "2026-12-27T10:00:00.000Z",
      startedAt: "2026-12-27T10:00:00.000Z",
      finishedAt: new Date(Date.parse("2026-12-27T10:00:00.000Z") + totalMs).toISOString(),
      metrics: { totalDurationMs: totalMs, stages: [] },
    });
    const jobs = [
      makeJob("1", "fast", 4000),
      makeJob("2", "fast", 5000),
      makeJob("3", "base", 22000),
      makeJob("4", "base", 24000),
    ];
    assert.equal(buildAppMetricEstimate("t2i-basic", jobs, { megapixels: 1, speed_profile: "fast" }).medianTotalMs, 4500);
    assert.equal(buildAppMetricEstimate("t2i-basic", jobs, { megapixels: 1, speed_profile: "base" }).medianTotalMs, 23000);
  });
});
