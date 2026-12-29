import type {
  AppMetricEstimate,
  ComfyPromptGraph,
  JobMetrics,
  JobRecord,
  JobStageMetric,
} from "./types.ts";

export interface ClassifiedStage {
  stage: string;
  label: string;
}

const NODE_STAGE_RULES: Array<{ test: RegExp; stage: string; label: string }> = [
  { test: /^(UNETLoader|DiffusionModelLoader|CheckpointLoader|TuringUtilsConvRotDiffusionModelLoader|LoraLoader|LeonLoraGallery)/i, stage: "load_model", label: "Carregando modelo" },
  { test: /^(CLIPLoader|DualCLIPLoader|TripleCLIPLoader)/i, stage: "load_clip", label: "Carregando encoder" },
  { test: /^(VAELoader)/i, stage: "load_vae", label: "Carregando VAE" },
  { test: /^(LoadImage|LoadVideo|LoadAudio|LoadAVLatent|MiniMaxH3EasyMediaLoader|VHS_Load)/i, stage: "load_media", label: "Carregando mídia" },
  { test: /^(CLIPTextEncode|TextEncode|MiniMaxH3ImageConditioning|ReferenceMultiLatent|GalleryTo)/i, stage: "encode", label: "Codificando prompt" },
  { test: /^(LeonH3StageCleanup|CleanGPU|Unload)/i, stage: "cleanup", label: "Liberando VRAM" },
  { test: /^(SamplerCustomAdvanced|KSampler|MiniMaxH3Easy|MiniMaxH3VideoSampler|MiniMaxH3Sampler|ReCaVSR|AudioDiffusion)/i, stage: "sample", label: "Gerando" },
  { test: /^(VAEDecode|FastH3VAEDecode|PieFastH3VAEDecode)/i, stage: "decode", label: "Decodificando VAE" },
  { test: /^(VideoDeflicker)/i, stage: "deflicker", label: "Deflicker de vídeo" },
  { test: /^(Ideogram46Snapback|Ideogram46OptionalSnapback|ImageCompositeMasked|SplitImageWithAlpha|ImageScale|ImagePad)/i, stage: "compose", label: "Compondo imagem" },
  { test: /^(SaveImage|SaveVideo|SaveAudio|VHS_VideoCombine|CreateVideo|PreviewImage)/i, stage: "save", label: "Salvando saída" },
  { test: /^(ModelAttentionBackend|Ideogram4Optimizations|QwenImage21Cache|SpectrumApply|LeonH3MemoryOptimization|BasicScheduler|ManualSigmas|Ideogram4Scheduler|RandomNoise|BasicGuider|CFGGuider|KSamplerSelect|SamplerLCM|Empty.*Latent)/i, stage: "prepare", label: "Preparando grafo" },
];

export function classifyComfyNode(classType: string, metaTitle?: string): ClassifiedStage {
  for (const rule of NODE_STAGE_RULES) {
    if (rule.test.test(classType)) {
      return { stage: rule.stage, label: rule.label };
    }
  }
  const cleanTitle = metaTitle?.trim();
  if (cleanTitle && cleanTitle.length <= 42) {
    return { stage: "other", label: cleanTitle };
  }
  const humanized = classType
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .trim();
  return { stage: "other", label: humanized.slice(0, 36) || "Processando" };
}

export function classifyProgressMessage(message: string): ClassifiedStage {
  const m = message.toLowerCase();
  if (m.includes("canvas") || m.includes("máscara") || m.includes("mascara")) {
    return { stage: "prepare", label: "Preparando canvas" };
  }
  if (m.includes("enviando") || m.includes("upload")) {
    return { stage: "upload", label: "Enviando para ComfyUI" };
  }
  if (m.includes("stitch") || m.includes("costur")) {
    return { stage: "compose", label: "Aplicando stitch" };
  }
  if (m.includes("salvando") || m.includes("persist")) {
    return { stage: "save", label: "Salvando saída" };
  }
  if (m.includes("decod")) {
    return { stage: "decode", label: "Decodificando VAE" };
  }
  if (m.includes("deflicker")) {
    return { stage: "deflicker", label: "Deflicker de vídeo" };
  }
  if (m.includes("retomando")) {
    return { stage: "sample", label: "Retomando geração" };
  }
  return { stage: "prepare", label: message.slice(0, 42) || "Processando" };
}

function median(values: number[]): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function mean(values: number[]): number | undefined {
  if (values.length === 0) return undefined;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

const POST_SAMPLE_STAGES = new Set(["decode", "deflicker", "compose", "save"]);

function bucketSize(params: Record<string, unknown>): string {
  const res = typeof params.resolution === "string" ? params.resolution : "";
  const mp = Number(params.megapixels ?? 0);
  const sec = Number(params.seconds ?? 0);
  const speed = typeof params.speed_profile === "string" ? params.speed_profile.trim() : "";
  const parts: string[] = [];
  if (res) parts.push(res);
  else if (Number.isFinite(mp) && mp > 0) parts.push(`${Math.round(mp * 2) / 2}mp`);
  if (Number.isFinite(sec) && sec > 0) parts.push(`${Math.round(sec)}s`);
  if (speed) parts.push(speed);
  return parts.join("|");
}

export function buildAppMetricEstimate(
  appId: string,
  jobs: JobRecord[],
  targetParams?: Record<string, unknown>,
): AppMetricEstimate {
  const completed = jobs.filter(
    (j) =>
      j.appId === appId &&
      j.status === "succeeded" &&
      j.startedAt &&
      j.finishedAt,
  );
  const targetBucket = targetParams ? bucketSize(targetParams) : "";
  const bucketMatches = targetBucket
    ? completed.filter((j) => bucketSize(j.params ?? {}) === targetBucket)
    : [];
  const pool = bucketMatches.length >= 2 ? bucketMatches : completed;

  const totals: number[] = [];
  const stepMeans: number[] = [];
  const postTotals: number[] = [];
  const stageBuckets = new Map<string, { label: string; values: number[] }>();

  for (const job of pool.slice(0, 30)) {
    const startMs = Date.parse(job.startedAt!);
    const endMs = Date.parse(job.finishedAt!);
    const total = job.metrics?.totalDurationMs ?? Math.max(0, endMs - startMs);
    if (total > 0 && total < 3 * 3600_000) totals.push(total);
    if (job.metrics?.avgStepMs && job.metrics.avgStepMs > 0) {
      stepMeans.push(job.metrics.avgStepMs);
    }
    let postSum = 0;
    for (const s of job.metrics?.stages ?? []) {
      if (s.durationMs <= 0) continue;
      if (POST_SAMPLE_STAGES.has(s.stage)) postSum += s.durationMs;
      const entry = stageBuckets.get(s.stage) ?? { label: s.label, values: [] };
      entry.values.push(s.durationMs);
      stageBuckets.set(s.stage, entry);
    }
    if (postSum > 0) postTotals.push(postSum);
  }

  const avgTotalMs = mean(totals);
  const medianTotalMs = median(totals);
  const avgStepMs = median(stepMeans);
  const avgPostMs = median(postTotals);

  const stages = Array.from(stageBuckets.entries()).map(([stage, info]) => ({
    stage,
    label: info.label,
    avgMs: Math.round(median(info.values) ?? mean(info.values) ?? 0),
  }));

  return {
    appId,
    sampleCount: pool.length,
    avgTotalMs: avgTotalMs ? Math.round(avgTotalMs) : undefined,
    medianTotalMs: medianTotalMs ? Math.round(medianTotalMs) : undefined,
    avgStepMs: avgStepMs ? Math.round(avgStepMs) : undefined,
    avgPostMs: avgPostMs ? Math.round(avgPostMs) : undefined,
    stages,
  };
}

export class JobMetricsTracker {
  private readonly startedMs: number;
  private readonly appGroup: string;
  private readonly estimate: AppMetricEstimate;
  private graph: ComfyPromptGraph | null = null;
  private stages: JobStageMetric[] = [];
  private activeStageIdx = -1;
  private lastStep = 0;
  private lastStepAtMs: number | null = null;
  private stepDurationsMs: number[] = [];
  private firstStepLatencyMs: number | undefined;
  private sampleStartMs: number | null = null;
  private lastTotalSteps = 0;

  constructor(options: {
    startedMs?: number;
    appGroup: string;
    estimate: AppMetricEstimate;
  }) {
    this.startedMs = options.startedMs ?? Date.now();
    this.appGroup = options.appGroup;
    this.estimate = options.estimate;
  }

  setGraph(graph: ComfyPromptGraph): void {
    this.graph = graph;
  }

  private defaultPostMs(): number {
    if (this.estimate.avgPostMs && this.estimate.avgPostMs > 0) {
      return this.estimate.avgPostMs;
    }
    return this.appGroup === "video" || this.appGroup === "upscale" ? 18_000 : 5_000;
  }

  private computeAvgStepMs(): number | undefined {
    const samples = this.stepDurationsMs;
    if (samples.length === 0) return undefined;
    // Skip step 1 warmup outlier when we already have >= 2 steps measured
    const useful = samples.length >= 2 ? samples.slice(1) : samples;
    // Use recent window of last 8 steps so ETA adapts smoothly
    const window = useful.slice(-8);
    const val = mean(window);
    return val ? Math.round(val) : undefined;
  }

  private computeEta(nowMs: number): { etaMs?: number; etaBasis?: "live" | "history" | "hybrid" } {
    const elapsedMs = Math.max(0, nowMs - this.startedMs);
    const activeStage = this.activeStageIdx >= 0 ? this.stages[this.activeStageIdx] : undefined;
    const avgStep = this.computeAvgStepMs();
    const postMs = this.defaultPostMs();

    // Once at least one step completed and we know totalSteps, compute live step ETA
    if (this.lastStep > 0 && this.lastTotalSteps > 0 && activeStage?.stage === "sample") {
      const stepMs = avgStep ?? this.estimate.avgStepMs;
      if (stepMs && stepMs > 0) {
        const remainingSteps = Math.max(0, this.lastTotalSteps - this.lastStep);
        const curStepElapsed = this.lastStepAtMs ? Math.max(0, nowMs - this.lastStepAtMs) : 0;
        const partialStepRem = remainingSteps > 0 ? Math.max(0, stepMs - curStepElapsed) : 0;
        const tailStepsRem = Math.max(0, remainingSteps - 1) * stepMs;
        return {
          etaMs: Math.round(partialStepRem + tailStepsRem + postMs),
          etaBasis: avgStep ? (this.estimate.avgPostMs ? "hybrid" : "live") : "history",
        };
      }
    }

    // In post-sampling stages, estimate remaining post duration
    if (activeStage && POST_SAMPLE_STAGES.has(activeStage.stage)) {
      const stageElapsed = Math.max(0, nowMs - Date.parse(activeStage.startedAt));
      const histStage = this.estimate.stages.find((s) => s.stage === activeStage.stage)?.avgMs;
      const fallback = histStage ?? (activeStage.stage === "save" ? 1_500 : 8_000);
      return {
        etaMs: Math.max(1_000, Math.round(fallback - stageElapsed)),
        etaBasis: histStage ? "history" : "live",
      };
    }

    // Before sampling completes, lean on historical median total time
    const histTotal = this.estimate.medianTotalMs ?? this.estimate.avgTotalMs;
    if (histTotal && histTotal > 0) {
      return {
        etaMs: Math.max(2_000, Math.round(histTotal - elapsedMs)),
        etaBasis: "history",
      };
    }
    return {};
  }

  enterStage(stage: string, label: string, nodeType?: string, nowMs = Date.now()): JobMetrics {
    const active = this.activeStageIdx >= 0 ? this.stages[this.activeStageIdx] : undefined;
    if (active && active.stage === stage) {
      active.label = label;
      if (nodeType) active.nodeType = nodeType;
      active.durationMs = Math.max(0, nowMs - Date.parse(active.startedAt));
      return this.snapshot(nowMs);
    }

    if (active && !active.finishedAt) {
      active.finishedAt = new Date(nowMs).toISOString();
      active.durationMs = Math.max(0, nowMs - Date.parse(active.startedAt));
    }

    if (stage === "sample" && this.sampleStartMs === null) {
      this.sampleStartMs = nowMs;
      this.lastStepAtMs = nowMs;
    }

    const entry: JobStageMetric = {
      stage,
      label,
      nodeType,
      startedAt: new Date(nowMs).toISOString(),
      durationMs: 0,
    };
    this.stages.push(entry);
    this.activeStageIdx = this.stages.length - 1;
    return this.snapshot(nowMs);
  }

  enterNode(nodeId: string, nowMs = Date.now()): { stage: ClassifiedStage; metrics: JobMetrics } {
    const node = this.graph?.[nodeId];
    const classType = node?.class_type ?? "";
    const metaTitle = typeof node?._meta?.title === "string" ? node._meta.title : undefined;
    const classified = classType
      ? classifyComfyNode(classType, metaTitle)
      : { stage: "other", label: `Nó ${nodeId}` };
    const metrics = this.enterStage(classified.stage, classified.label, classType || undefined, nowMs);
    return { stage: classified, metrics };
  }

  recordStep(value: number, max: number, nowMs = Date.now()): JobMetrics {
    const active = this.activeStageIdx >= 0 ? this.stages[this.activeStageIdx] : undefined;
    if (!active || active.stage !== "sample") {
      this.enterStage("sample", "Gerando", undefined, nowMs);
    }
    this.lastTotalSteps = Math.max(1, max);
    if (value > this.lastStep) {
      if (this.lastStep === 0 && this.sampleStartMs !== null) {
        const firstMs = Math.max(0, nowMs - this.sampleStartMs);
        this.firstStepLatencyMs = firstMs;
        if (firstMs > 0) this.stepDurationsMs.push(firstMs);
      } else if (this.lastStepAtMs !== null) {
        const stepDelta = value - this.lastStep;
        const perStep = Math.max(0, (nowMs - this.lastStepAtMs) / Math.max(1, stepDelta));
        for (let i = 0; i < stepDelta && this.stepDurationsMs.length < 120; i += 1) {
          this.stepDurationsMs.push(Math.round(perStep));
        }
      }
      this.lastStep = value;
      this.lastStepAtMs = nowMs;
    }
    return this.snapshot(nowMs);
  }

  finish(nowMs = Date.now()): JobMetrics {
    const active = this.activeStageIdx >= 0 ? this.stages[this.activeStageIdx] : undefined;
    if (active && !active.finishedAt) {
      active.finishedAt = new Date(nowMs).toISOString();
      active.durationMs = Math.max(0, nowMs - Date.parse(active.startedAt));
    }
    const snap = this.snapshot(nowMs);
    snap.totalDurationMs = Math.max(0, nowMs - this.startedMs);
    snap.etaMs = 0;
    return snap;
  }

  snapshot(nowMs = Date.now()): JobMetrics {
    const active = this.activeStageIdx >= 0 ? this.stages[this.activeStageIdx] : undefined;
    const { etaMs, etaBasis } = this.computeEta(nowMs);
    const avgStepMs = this.computeAvgStepMs();
    const lastStepMs =
      this.stepDurationsMs.length > 0
        ? this.stepDurationsMs[this.stepDurationsMs.length - 1]
        : undefined;

    return {
      stage: active?.stage,
      stageLabel: active?.label,
      stageStartedAt: active?.startedAt,
      stepStartedAt: this.lastStepAtMs ? new Date(this.lastStepAtMs).toISOString() : undefined,
      avgStepMs,
      lastStepMs,
      stepDurationsMs: this.stepDurationsMs.slice(-120),
      firstStepLatencyMs: this.firstStepLatencyMs,
      etaMs,
      etaBasis,
      historicalAvgMs: this.estimate.medianTotalMs ?? this.estimate.avgTotalMs,
      historicalAvgStepMs: this.estimate.avgStepMs,
      historicalPostMs: this.estimate.avgPostMs,
      historicalSampleCount: this.estimate.sampleCount,
      stages: this.stages.map((s, i) => ({
        ...s,
        durationMs:
          i === this.activeStageIdx && !s.finishedAt
            ? Math.max(0, nowMs - Date.parse(s.startedAt))
            : s.durationMs,
      })),
    };
  }
}
