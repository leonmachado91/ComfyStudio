import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ComfyClient, ComfyHistoryEntry, ComfyHistoryOutputFile } from "./comfy-client.ts";
import { guessMime } from "./comfy-client.ts";
import { getLoadedServerExtension } from "./extensions/loader.ts";
import type { ExtensionPersistOutputInput, ExtensionRuntimeContext } from "./extensions/sdk.ts";
import { injectLoraChain, normalizeLoras, updateStackJsonStrength } from "./lora-inject.ts";
import { injectMaskInpaint } from "./mask-inject.ts";
import { ensureResizedVariant, readImageDimensions } from "./media.ts";
import { classifyProgressMessage, buildAppMetricEstimate, JobMetricsTracker } from "./metrics.ts";
import { classifyRefKind, orderImageRefsForModel, resolveMentions } from "./mentions.ts";
import {
  assemblePromptWithPresets,
  normalizePresetIds,
  planStyleRefInjection,
  toAppliedPromptPresets,
} from "./prompts.ts";
import type { AppRegistry } from "./registry.ts";
import type { StudioStore } from "./store.ts";
import type {
  AppliedPromptPreset,
  ComfyPromptGraph,
  JobRecord,
  LoadedApp,
  MediaRef,
  OutputArtifact,
  PromptPreset,
  RunnerEvent,
} from "./types.ts";

function randomSeed(): number {
  return crypto.randomInt(1, 2_147_483_647);
}

function normalizeMediaRefs(input: unknown): MediaRef[] {
  if (!Array.isArray(input)) return [];
  const out: MediaRef[] = [];
  for (const item of input) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === "string" ? rec.id.trim() : "";
    if (!id) continue;
    out.push({
      id,
      fileName: typeof rec.fileName === "string" ? rec.fileName : id,
      mimeType: typeof rec.mimeType === "string" ? rec.mimeType : "image/png",
      width: typeof rec.width === "number" ? rec.width : undefined,
      height: typeof rec.height === "number" ? rec.height : undefined,
      role:
        rec.role === "source" ||
        rec.role === "mask" ||
        rec.role === "guide" ||
        rec.role === "first_frame" ||
        rec.role === "last_frame" ||
        rec.role === "style_ref"
          ? rec.role
          : "reference",
      label: typeof rec.label === "string" ? rec.label : undefined,
      comfyFilename: typeof rec.comfyFilename === "string" ? rec.comfyFilename : undefined,
      comfySubfolder: typeof rec.comfySubfolder === "string" ? rec.comfySubfolder : undefined,
      url: typeof rec.url === "string" ? rec.url : `/api/uploads/${id}/file`,
    });
  }
  return out;
}

function buildMediaStateJson(mediaRefs: MediaRef[]): string {
  const withComfy = orderImageRefsForModel(mediaRefs).filter((ref) => Boolean(ref.comfyFilename));
  // Ensure first_frame always precedes last_frame when both keyframes are supplied
  const first = withComfy.filter((r) => r.role === "first_frame");
  const last = withComfy.filter((r) => r.role === "last_frame");
  const rest = withComfy.filter((r) => r.role !== "first_frame" && r.role !== "last_frame");
  const ordered = first.length > 0 || last.length > 0 ? [...first, ...last, ...rest] : withComfy;

  const images: Array<{ filename: string }> = [];
  const audios: Array<{ filename: string }> = [];
  const videos: Array<{ filename: string }> = [];

  for (const ref of ordered) {
    const sub = (ref.comfySubfolder ?? "").replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
    const filename = sub ? `${sub}/${ref.comfyFilename}` : String(ref.comfyFilename);
    const kind = classifyRefKind(ref);
    if (kind === "video") videos.push({ filename });
    else if (kind === "audio") audios.push({ filename });
    else images.push({ filename });
  }
  return JSON.stringify({ images, audios, videos });
}

function coerceBindingValue(raw: unknown, expectedType: string, mediaRefs: MediaRef[]): unknown {
  if (expectedType === "MEDIA_STATE") {
    return buildMediaStateJson(mediaRefs);
  }
  if (expectedType === "INT") {
    const n = Number(raw);
    return Number.isFinite(n) ? Math.round(n) : 0;
  }
  if (expectedType === "FLOAT") {
    const n = Number(raw);
    return Number.isFinite(n) ? n : 0;
  }
  if (expectedType === "BOOLEAN") {
    return Boolean(raw);
  }
  return typeof raw === "string" ? raw : String(raw ?? "");
}

function extractErrorMessage(entry: ComfyHistoryEntry): string {
  const messages = entry.status?.messages ?? [];
  for (const [kind, payload] of messages) {
    if (kind === "execution_error") {
      const nodeType = typeof payload.node_type === "string" ? payload.node_type : "nó";
      const exc = typeof payload.exception_message === "string" ? payload.exception_message : "";
      if (/out of memory|cuda.*memory/i.test(exc)) {
        return `VRAM OOM em ${nodeType}: reduza megapixels ou quantidade.`;
      }
      return `${nodeType}: ${exc || "erro durante execução"}`.slice(0, 280);
    }
  }
  return "Execução falhou no ComfyUI.";
}

function collectOutputFiles(entry: ComfyHistoryEntry, outputNodes: string[]): ComfyHistoryOutputFile[] {
  const out: ComfyHistoryOutputFile[] = [];
  const outputs = entry.outputs ?? {};
  for (const nodeId of outputNodes) {
    const nodeOut = outputs[nodeId];
    if (!nodeOut) continue;
    for (const key of ["images", "videos", "gifs", "audio"] as const) {
      const items = nodeOut[key];
      if (!Array.isArray(items)) continue;
      for (const item of items) {
        if (item?.filename) out.push(item);
      }
    }
  }
  return out;
}

function collectLatentRef(entry: ComfyHistoryEntry): string | undefined {
  const outputs = entry.outputs ?? {};
  for (const nodeOut of Object.values(outputs)) {
    const latents = nodeOut?.latents;
    if (!Array.isArray(latents) || latents.length === 0) continue;
    const item = latents[0];
    if (!item?.filename) continue;
    const sub = (item.subfolder ?? "").replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
    const rel = sub ? `${sub}/${item.filename}` : item.filename;
    return item.type === "output" ? `${rel} [output]` : rel;
  }
  return undefined;
}

export function buildExecutionGraph(
  app: LoadedApp,
  params: Record<string, unknown>,
  resolvedSeed: number,
  lorasInput: unknown,
  mediaRefs: MediaRef[] = [],
  options?: { useLoraGallery?: boolean },
): ComfyPromptGraph {
  const graph = structuredClone(app.graph);
  const values: Record<string, unknown> = {};
  for (const decl of app.manifest.params ?? []) {
    values[decl.key] = decl.default;
  }
  Object.assign(values, params);
  values.seed = resolvedSeed;

  // Apply declarative profile/mode preset overrides before explicit user bindings
  if (app.manifest.presets) {
    const selectedPreset = String(values[app.manifest.presets.param] ?? "");
    const overrides = app.manifest.presets.options[selectedPreset];
    if (Array.isArray(overrides)) {
      for (const ov of overrides) {
        const node = graph[ov.node];
        if (node) {
          node.inputs[ov.field] = ov.value;
        }
      }
    }
  }

  // Resolve selected speed profile (falls back to declared default)
  const speedProfiles = app.manifest.speed_profiles ?? [];
  const requestedSpeedId = typeof values.speed_profile === "string" ? values.speed_profile : "";
  const activeSpeedProfile =
    speedProfiles.find((p) => p.id === requestedSpeedId && p.available !== false) ??
    speedProfiles.find((p) => p.default && p.available !== false) ??
    null;

  for (const binding of app.manifest.bindings) {
    const node = graph[binding.node];
    if (!node) {
      throw new Error(`Binding node '${binding.node}' missing in ${app.manifest.id}`);
    }
    if (binding.expected_type === "MEDIA_STATE") {
      node.inputs[binding.field] = buildMediaStateJson(mediaRefs);
    } else if (binding.field === "stack_json" && Object.prototype.hasOwnProperty.call(values, binding.param)) {
      node.inputs.stack_json = updateStackJsonStrength(node.inputs.stack_json, undefined, Number(values[binding.param]));
    } else if (Object.prototype.hasOwnProperty.call(values, binding.param)) {
      const rawVal =
        binding.param === "prompt" && typeof values[binding.param] === "string"
          ? resolveMentions(String(values[binding.param]), mediaRefs, app.manifest.mention_format)
          : values[binding.param];
      node.inputs[binding.field] = coerceBindingValue(
        rawVal,
        binding.expected_type,
        mediaRefs,
      );
    }
  }

  // Apply speed profile overrides after default bindings, without clobbering explicit user params
  if (activeSpeedProfile?.overrides) {
    for (const ov of activeSpeedProfile.overrides) {
      const explicitlyBound = app.manifest.bindings.some(
        (b) =>
          b.node === ov.node &&
          b.field === ov.field &&
          Object.prototype.hasOwnProperty.call(params, b.param) &&
          params[b.param] !== undefined,
      );
      if (explicitlyBound) continue;
      const node = graph[ov.node];
      if (node) {
        node.inputs[ov.field] = ov.value;
      }
    }
  }

  // Explicit speed profile steps apply when user didn't pass a custom steps override
  if (
    activeSpeedProfile?.steps !== undefined &&
    params.steps === undefined
  ) {
    for (const binding of app.manifest.bindings) {
      if (binding.param === "steps") {
        const node = graph[binding.node];
        if (node) node.inputs[binding.field] = Math.round(activeSpeedProfile.steps);
      }
    }
  }

  // Standardized aspect-ratio lock onto ref 1 (overrides aspect binding when enabled + non-mask ref present)
  if (app.manifest.aspect_lock) {
    const rule = app.manifest.aspect_lock;
    const locked = Boolean(values[rule.param]);
    const hasImageRef = mediaRefs.some((r) => r.role !== "mask");
    if (locked && (!rule.requires_media_ref || hasImageRef)) {
      const node = graph[rule.node];
      if (node) {
        node.inputs[rule.field] = rule.value;
      }
    }
  }

  // For upscale video/image apps, inject the uploaded source path into LoadVideo.file / LoadImage.image
  if (app.manifest.modules.some((m) => m.kind === "upscale_video")) {
    const srcVideo =
      mediaRefs.find((r) => r.role === "source" && classifyRefKind(r) === "video" && Boolean(r.comfyFilename)) ??
      mediaRefs.find((r) => classifyRefKind(r) === "video" && Boolean(r.comfyFilename));
    const loadVideoNode = Object.values(graph).find((n) => n.class_type === "LoadVideo");
    if (loadVideoNode && srcVideo?.comfyFilename) {
      const sub = (srcVideo.comfySubfolder ?? "").replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
      loadVideoNode.inputs.file = sub ? `${sub}/${srcVideo.comfyFilename}` : srcVideo.comfyFilename;
    }
  }
  if (app.manifest.modules.some((m) => m.kind === "upscale_image")) {
    const srcImg =
      mediaRefs.find((r) => r.role === "source" && classifyRefKind(r) === "image" && Boolean(r.comfyFilename)) ??
      mediaRefs.find((r) => classifyRefKind(r) === "image" && Boolean(r.comfyFilename));
    const loadImgNode = Object.values(graph).find((n) => n.class_type === "LoadImage");
    if (loadImgNode && srcImg?.comfyFilename) {
      const sub = (srcImg.comfySubfolder ?? "").replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
      loadImgNode.inputs.image = sub ? `${sub}/${srcImg.comfyFilename}` : srcImg.comfyFilename;
    }
  }

  // For keyframe I2V apps, switch the declared role field to "last" only when last_frame is provided alone
  if (app.manifest.keyframe_role_target && app.manifest.modules.some((m) => m.kind === "keyframes")) {
    const hasFirst = mediaRefs.some((r) => r.role === "first_frame" && Boolean(r.comfyFilename));
    const hasLast = mediaRefs.some((r) => r.role === "last_frame" && Boolean(r.comfyFilename));
    const target = app.manifest.keyframe_role_target;
    const node = graph[target.node];
    if (node) {
      node.inputs[target.field] = !hasFirst && hasLast
        ? (target.last_value ?? "last")
        : (target.first_value ?? "first");
    }
  }

  // ComfyUI V3 DynamicCombo: SaveAudioAdvanced requires format.quality for mp3/opus and forbids it for flac
  for (const node of Object.values(graph)) {
    if (node.class_type !== "SaveAudioAdvanced") continue;
    const fmt = String(node.inputs.format ?? "flac").toLowerCase();
    if (fmt === "mp3") {
      const requested = typeof values.quality === "string" ? values.quality : undefined;
      const valid = ["V0", "128k", "320k"];
      node.inputs["format.quality"] = requested && valid.includes(requested) ? requested : "V0";
    } else if (fmt === "opus") {
      const requested = typeof values.quality === "string" ? values.quality : undefined;
      const valid = ["64k", "96k", "128k", "192k", "320k"];
      node.inputs["format.quality"] = requested && valid.includes(requested) ? requested : "128k";
    } else {
      delete node.inputs["format.quality"];
    }
  }

  const hasLoraGallery =
    Boolean(options?.useLoraGallery) ||
    app.manifest.lora_target?.backend === "leon_gallery" ||
    Object.values(graph).some((n) => n.class_type === "LeonLoraGallery");
  const profileLoras = activeSpeedProfile?.loras ?? [];
  const userLoras = normalizeLoras(lorasInput);
  const combinedLoras = [...profileLoras, ...userLoras];
  injectLoraChain(graph, app.manifest.lora_target, combinedLoras, {
    position: "prepend",
    useLoraGallery: app.manifest.lora_target?.backend === "native" ? false : hasLoraGallery,
  });

  const maskRef = mediaRefs.find((r) => r.role === "mask" && Boolean(r.comfyFilename));
  if (maskRef) {
    injectMaskInpaint(graph, app.manifest.mask_target, maskRef, {
      expand: Number(values.mask_expand ?? 8),
      blurRadius: Number(values.mask_blur ?? 12),
    });
  }

  return graph;
}

export interface GenerateRequest {
  appId: string;
  params?: Record<string, unknown>;
}

type Listener = (event: RunnerEvent) => void;

export class StudioRunner {
  private readonly comfy: ComfyClient;
  private readonly registry: AppRegistry;
  private readonly store: StudioStore;
  private readonly outputsDir: string;
  private readonly uploadsDir: string;
  private readonly uploadsCacheDir: string;
  private readonly pythonExe: string;
  private readonly clientId: string;
  private readonly listeners = new Set<Listener>();
  private readonly queue: string[] = [];
  private activeJobId: string | null = null;
  private activePromptId: string | null = null;
  private activeAbortControllers = new Map<string, AbortController>();
  private metricsTrackers = new Map<string, JobMetricsTracker>();
  private cancelledJobIds = new Set<string>();
  private processing = false;
  private ws: WebSocket | null = null;
  private wsClosing = false;
  private comfyOnline = false;
  private wsReconnectTimer: NodeJS.Timeout | null = null;
  private pollIntervalMs: number;

  constructor(options: {
    comfy: ComfyClient;
    registry: AppRegistry;
    store: StudioStore;
    outputsDir: string;
    uploadsDir?: string;
    uploadsCacheDir?: string;
    pythonExe?: string;
    pollIntervalMs?: number;
  }) {
    this.comfy = options.comfy;
    this.registry = options.registry;
    this.store = options.store;
    this.outputsDir = options.outputsDir;
    this.uploadsDir = options.uploadsDir ?? path.join(path.dirname(options.outputsDir), "uploads");
    this.uploadsCacheDir = options.uploadsCacheDir ?? path.join(path.dirname(options.outputsDir), "uploads", "cache");
    this.pythonExe = options.pythonExe ?? (process.platform === "win32" ? "python" : "python3");
    this.clientId = `comfystudio-${crypto.randomUUID()}`;
    this.pollIntervalMs = options.pollIntervalMs ?? 800;
  }

  start(): void {
    this.wsClosing = false;
    this.store.recoverInterruptedJobs();
    this.connectWebSocket();
    void this.reconcileOrphanJobs();
  }

  stop(): void {
    this.wsClosing = true;
    if (this.wsReconnectTimer) {
      clearTimeout(this.wsReconnectTimer);
      this.wsReconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  reconnectWebSocket(): void {
    if (this.wsReconnectTimer) {
      clearTimeout(this.wsReconnectTimer);
      this.wsReconnectTimer = null;
    }
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      old.close();
    }
    if (this.comfyOnline) {
      this.comfyOnline = false;
      this.emit("comfy.status", { online: false });
    }
    if (!this.wsClosing) {
      this.connectWebSocket();
    }
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(type: RunnerEvent["type"], payload: unknown): void {
    const event: RunnerEvent = { type, payload, at: new Date().toISOString() };
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  isComfyOnline(): boolean {
    return this.comfyOnline;
  }

  enqueue(req: GenerateRequest): JobRecord[] {
    const app = this.registry.get(req.appId);
    if (!app) {
      throw new Error(`App '${req.appId}' não encontrado.`);
    }
    if (app.status === "broken") {
      const reasons = app.diagnostics.filter((d) => d.level === "error").map((d) => d.message).join("; ");
      throw new Error(`App '${req.appId}' está com diagnóstico de erro: ${reasons}`);
    }

    const inputParams = req.params ?? {};
    const quantity = Math.max(1, Math.min(8, Math.round(Number(inputParams.quantity ?? 1) || 1)));
    const baseSeedRaw = Number(inputParams.seed ?? -1);
    const hasFixedSeed = Number.isFinite(baseSeedRaw) && baseSeedRaw >= 0;
    const promptText = typeof inputParams.prompt === "string" ? inputParams.prompt : "";
    const loras = normalizeLoras(inputParams.loras);
    const rawMediaRefs = normalizeMediaRefs(inputParams.media_refs);
    const presetIds = normalizePresetIds(inputParams.prompt_presets);
    const disabledStyleRefIds = new Set(normalizePresetIds(inputParams.style_ref_disabled_ids));
    const resolvedPresets: PromptPreset[] = [];
    for (const pid of presetIds) {
      const found = this.store.getPromptPreset(pid);
      if (found) resolvedPresets.push(found);
    }
    const styleRefPlan =
      resolvedPresets.length > 0
        ? planStyleRefInjection({
            manifest: app.manifest,
            existingRefs: rawMediaRefs,
            presets: resolvedPresets,
            disabledIds: disabledStyleRefIds,
            resolveUploadRef: (uploadId) => {
              const up = this.store.getUpload(uploadId);
              if (!up) return null;
              return {
                id: up.id,
                fileName: up.fileName,
                mimeType: up.mimeType,
                width: up.width,
                height: up.height,
                comfyFilename: up.comfyFilename,
                comfySubfolder: up.comfySubfolder,
                url: up.url,
              };
            },
          })
        : { mediaRefs: rawMediaRefs, promptSuffixes: [], attachedPresetIds: [], warnings: [] };
    const mediaRefs = styleRefPlan.mediaRefs;
    const baseAssembledRaw =
      resolvedPresets.length > 0
        ? assemblePromptWithPresets(
            promptText,
            resolvedPresets,
            app.manifest.mention_format,
            app.manifest.output_kind,
          )
        : promptText;
    const assembledRaw =
      styleRefPlan.promptSuffixes.length > 0
        ? [baseAssembledRaw.trim(), ...styleRefPlan.promptSuffixes].filter(Boolean).join("\n\n")
        : baseAssembledRaw;
    const resolvedPrompt = resolveMentions(assembledRaw, mediaRefs, app.manifest.mention_format);
    const attachedStyleSet = new Set(styleRefPlan.attachedPresetIds);
    const appliedPresets: AppliedPromptPreset[] | undefined =
      resolvedPresets.length > 0 ? toAppliedPromptPresets(resolvedPresets, attachedStyleSet) : undefined;
    const draftPromptRaw =
      typeof inputParams.draft_prompt === "string" ? inputParams.draft_prompt.trim() : "";
    const draftBase =
      draftPromptRaw || (resolvedPresets.length > 0 ? promptText.trim() : "");
    const draftPrompt =
      draftBase && draftBase !== resolvedPrompt.trim() && (resolvedPresets.length > 0 || draftBase !== promptText.trim())
        ? resolveMentions(draftBase, mediaRefs, app.manifest.mention_format)
        : undefined;
    const sanitizedParams: Record<string, unknown> = { ...inputParams, prompt: resolvedPrompt };
    delete sanitizedParams.prompt_presets;
    delete sanitizedParams.style_ref_disabled_ids;
    const batchId = crypto.randomUUID();
    const created: JobRecord[] = [];
    const warningMsg = styleRefPlan.warnings.length > 0 ? styleRefPlan.warnings.join(" ") : undefined;

    for (let idx = 0; idx < quantity; idx += 1) {
      const seed = hasFixedSeed ? Math.round(baseSeedRaw) + idx : randomSeed();
      const job: JobRecord = {
        id: crypto.randomUUID(),
        batchId,
        appId: app.manifest.id,
        appGroup: app.manifest.group,
        status: "queued",
        progress: 0,
        message: warningMsg,
        prompt: resolvedPrompt,
        draftPrompt,
        promptPresets: appliedPresets,
        seed,
        params: { ...sanitizedParams, seed, quantity: 1 },
        loras,
        mediaRefs,
        outputIds: [],
        createdAt: new Date(Date.now() + idx).toISOString(),
      };
      this.store.upsertJob(job);
      this.queue.push(job.id);
      this.emit("job.updated", job);
      created.push(job);
    }

    void this.drain();
    return created;
  }

  async cancel(jobId: string): Promise<JobRecord | null> {
    const job = this.store.getJob(jobId);
    if (!job) return null;

    if (job.status === "queued") {
      const idx = this.queue.indexOf(jobId);
      if (idx >= 0) this.queue.splice(idx, 1);
      job.status = "cancelled";
      job.message = "Cancelado na fila.";
      job.finishedAt = new Date().toISOString();
      this.store.upsertJob(job);
      this.emit("job.updated", job);
      return job;
    }

    if (job.status === "running" && this.activeJobId === jobId) {
      this.cancelledJobIds.add(jobId);
      this.activeAbortControllers.get(jobId)?.abort();
      await this.comfy.interrupt().catch(() => {});
      job.status = "cancelled";
      job.message = "Interrompido pelo usuário.";
      job.finishedAt = new Date().toISOString();
      this.store.upsertJob(job);
      this.emit("job.updated", job);
      return job;
    }

    return job;
  }

  retry(jobId: string): JobRecord[] {
    const job = this.store.getJob(jobId);
    if (!job) {
      throw new Error(`Job '${jobId}' não encontrado.`);
    }
    return this.enqueue({
      appId: job.appId,
      params: {
        ...job.params,
        prompt: job.prompt,
        draft_prompt: job.draftPrompt,
        prompt_presets: [],
        loras: job.loras,
        media_refs: job.mediaRefs,
        seed: job.seed,
        quantity: 1,
      },
    });
  }

  notifyPromptsUpdated(): void {
    this.emit("prompts.updated", { at: new Date().toISOString() });
  }

  notifyRecipesUpdated(): void {
    this.emit("recipes.updated", { at: new Date().toISOString() });
  }

  notifyAppsUpdated(appId?: string): void {
    this.emit("apps.updated", { appId: appId ?? null });
  }

  notifyOutputCreated(output: OutputArtifact): void {
    this.emit("output.created", output);
  }

  notifyOutputUpdated(output: OutputArtifact): void {
    this.emit("output.updated", output);
  }

  notifyOutputDeleted(outputId: string): void {
    this.emit("output.deleted", { id: outputId });
  }

  notifyJobRemoved(jobId: string): void {
    this.emit("job.removed", { id: jobId });
  }

  notifyLoraFavoritesUpdated(favorites: unknown): void {
    this.emit("lora.favorites.updated", { favorites });
  }

  private async drain(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      while (this.queue.length > 0) {
        const jobId = this.queue.shift()!;
        const job = this.store.getJob(jobId);
        if (!job || job.status !== "queued") continue;
        await this.executeJob(job);
      }
    } finally {
      this.processing = false;
      this.activeJobId = null;
      this.activePromptId = null;
    }
  }

  private async executeJob(job: JobRecord): Promise<void> {
    const app = this.registry.get(job.appId);
    if (!app) {
      job.status = "failed";
      job.error = `App '${job.appId}' não está mais carregado.`;
      job.finishedAt = new Date().toISOString();
      this.store.upsertJob(job);
      this.emit("job.updated", job);
      return;
    }

    this.activeJobId = job.id;
    const abortController = new AbortController();
    this.activeAbortControllers.set(job.id, abortController);
    const startedMs = Date.now();
    const estimate = buildAppMetricEstimate(app.manifest.id, this.store.listJobs(160), job.params);
    const tracker = new JobMetricsTracker({
      startedMs,
      appGroup: app.manifest.group,
      estimate,
    });
    this.metricsTrackers.set(job.id, tracker);

    job.status = "running";
    job.progress = 0.04;
    job.message = "Enviando para o ComfyUI…";
    job.startedAt = new Date(startedMs).toISOString();
    job.metrics = tracker.enterStage("upload", "Preparando envio", undefined, startedMs);
    this.store.upsertJob(job);
    this.emit("job.updated", job);

    const ext = getLoadedServerExtension(app);
    const runtimeCtx: ExtensionRuntimeContext = {
      app,
      comfy: this.comfy,
      store: this.store,
      outputsDir: this.outputsDir,
      uploadsDir: this.uploadsDir,
      uploadsCacheDir: this.uploadsCacheDir,
      pythonExe: this.pythonExe,
    };

    try {
      const appAcceptsMedia = app.manifest.modules.some(
        (m) =>
          m.kind === "media_refs" ||
          m.kind === "keyframes" ||
          m.kind === "upscale_video" ||
          m.kind === "upscale_image",
      );
      const appUsesLocalSource = app.manifest.modules.some((m) => m.kind === "outpaint_canvas");
      const baseMaxMp = Number(job.params.base_max_mp ?? 0);
      const refMaxMp = Number(job.params.ref_max_mp ?? this.store.getSettings().refMaxMp ?? 1.0);
      const resolvedRefs = appAcceptsMedia
        ? await this.ensureMediaRefsUploaded(job.mediaRefs ?? [], refMaxMp, baseMaxMp)
        : appUsesLocalSource
          ? (job.mediaRefs ?? [])
          : [];

      if (ext?.execute) {
        const persistedIds: string[] = [];
        const result = await ext.execute({
          ...runtimeCtx,
          job,
          mediaRefs: resolvedRefs,
          signal: abortController.signal,
          buildGraph: (overrides) => {
            const mergedParams = overrides?.params ?? job.params;
            const mergedSeed = overrides?.seed ?? job.seed;
            const mergedRefs = overrides?.mediaRefs ?? resolvedRefs;
            const useLoraGallery =
              app.manifest.lora_target?.backend === "leon_gallery" ||
              (app.manifest.lora_target?.backend !== "native" &&
                Object.values(app.graph).some((n) => n.class_type === "LeonLoraGallery"));
            return buildExecutionGraph(app, mergedParams, mergedSeed, job.loras, mergedRefs, {
              useLoraGallery,
            });
          },
          submitPrompt: async (graph) => {
            tracker.setGraph(graph);
            const submitted = await this.comfy.queuePrompt(graph, this.clientId);
            this.activePromptId = submitted.prompt_id;
            job.promptId = submitted.prompt_id;
            job.metrics = tracker.enterStage("queue", "Na fila do ComfyUI");
            this.store.upsertJob(job);
            this.emit("job.updated", job);
            return submitted;
          },
          waitForHistory: (promptId) => this.waitForHistory(job, promptId),
          fetchOutputFile: (file) => this.comfy.fetchOutputFile(file),
          emitProgress: (progress, message, step, totalSteps) => {
            job.progress = Math.max(0, Math.min(1, progress));
            if (message !== undefined) job.message = message;
            if (step !== undefined) job.step = step;
            if (totalSteps !== undefined) job.totalSteps = totalSteps;
            if (step !== undefined && totalSteps !== undefined && step > 0) {
              job.metrics = tracker.recordStep(step, totalSteps);
            } else if (message) {
              const cls = classifyProgressMessage(message);
              job.metrics = tracker.enterStage(cls.stage, cls.label);
            }
            this.store.upsertJob(job);
            this.emit("job.updated", job);
          },
          persistOutput: (input) => {
            const art = this.persistOutputSync(job, app, input);
            persistedIds.push(art.id);
            this.emit("output.created", art);
            return art;
          },
        });

        if (this.cancelledJobIds.delete(job.id) || this.store.getJob(job.id)?.status === "cancelled") {
          return;
        }

        const finalOutputIds = result?.outputIds?.length ? result.outputIds : persistedIds;
        job.status = "succeeded";
        job.error = undefined;
        job.progress = 1;
        job.message = result?.message ?? "Concluído";
        job.outputIds = finalOutputIds;
        job.metrics = tracker.finish();
        job.finishedAt = new Date().toISOString();
        this.store.upsertJob(job);
        this.emit("job.updated", job);
        return;
      }

      let graph = buildExecutionGraph(app, job.params, job.seed, job.loras, resolvedRefs);
      if (ext?.prepareGraph) {
        graph = await ext.prepareGraph({
          app,
          job,
          graph,
          params: job.params,
          seed: job.seed,
          mediaRefs: resolvedRefs,
          comfy: this.comfy,
          store: this.store,
        });
      }

      tracker.setGraph(graph);
      const { prompt_id } = await this.comfy.queuePrompt(graph, this.clientId);
      this.activePromptId = prompt_id;
      job.promptId = prompt_id;
      job.message = "Na fila do ComfyUI…";
      job.metrics = tracker.enterStage("queue", "Na fila do ComfyUI");
      this.store.upsertJob(job);
      this.emit("job.updated", job);

      const entry = await this.waitForHistory(job, prompt_id);
      if (this.cancelledJobIds.delete(job.id) || this.store.getJob(job.id)?.status === "cancelled") {
        return;
      }

      if (!entry) {
        throw new Error("Tempo esgotado aguardando resposta do ComfyUI.");
      }

      await this.finalizeJobFromHistory(job, app, entry);
    } catch (err) {
      if (this.cancelledJobIds.delete(job.id) || this.store.getJob(job.id)?.status === "cancelled") {
        return;
      }
      job.status = "failed";
      job.error = err instanceof Error ? err.message : String(err);
      job.message = undefined;
      job.metrics = tracker.finish();
      job.finishedAt = new Date().toISOString();
      this.store.upsertJob(job);
      this.emit("job.updated", job);
    } finally {
      this.activeAbortControllers.delete(job.id);
      this.metricsTrackers.delete(job.id);
    }
  }

  private persistOutputSync(
    job: JobRecord,
    app: LoadedApp,
    input: ExtensionPersistOutputInput,
  ): OutputArtifact {
    const outputId = crypto.randomUUID();
    const extName = (input.ext ?? (input.fileName ? path.extname(input.fileName) : "")) || ".png";
    const safeName = input.fileName
      ? path.basename(input.fileName).replace(/[^A-Za-z0-9._-]/g, "_")
      : `${outputId}${extName}`;
    const storedName = safeName.startsWith(outputId) ? safeName : `${outputId}-${safeName}`;
    const relPath = path.join(app.manifest.id, storedName);
    const absPath = path.join(this.outputsDir, relPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, input.bytes);

    const finishedMs = Date.now();
    const startedMs = job.startedAt ? Date.parse(job.startedAt) : finishedMs;
    const durationMs = input.durationMs ?? Math.max(0, finishedMs - startedMs);
    const mimeType = input.mimeType ?? guessMime(storedName);
    const dims =
      input.width && input.height
        ? { width: input.width, height: input.height }
        : readImageDimensions(input.bytes, mimeType);

    const artifact: OutputArtifact = {
      id: outputId,
      jobId: job.id,
      appId: app.manifest.id,
      appGroup: app.manifest.group,
      kind: input.kind ?? app.manifest.output_kind,
      fileName: storedName,
      relativePath: relPath.replaceAll("\\", "/"),
      mimeType,
      sizeBytes: input.bytes.length,
      width: dims?.width,
      height: dims?.height,
      durationMs,
      metrics: this.metricsTrackers.get(job.id)?.snapshot() ?? job.metrics,
      prompt: job.prompt,
      draftPrompt: job.draftPrompt,
      promptPresets: job.promptPresets,
      seed: job.seed,
      params: input.params ?? job.params,
      loras: job.loras,
      mediaRefs: job.mediaRefs ?? [],
      favorite: false,
      createdAt: new Date().toISOString(),
      comfyFilename: input.comfyFilename,
      comfySubfolder: input.comfySubfolder,
      comfyType: input.comfyType,
      latentRef: input.latentRef,
    };
    this.store.insertOutput(artifact);
    return artifact;
  }

  private async finalizeJobFromHistory(
    job: JobRecord,
    app: LoadedApp,
    entry: ComfyHistoryEntry,
  ): Promise<void> {
    const statusStr = entry.status?.status_str;
    if (statusStr === "error") {
      throw new Error(extractErrorMessage(entry));
    }

    const files = collectOutputFiles(entry, app.manifest.output_nodes);
    if (files.length === 0) {
      throw new Error("ComfyUI concluiu sem retornar arquivos nos nós de saída configurados.");
    }

    const latentRef = collectLatentRef(entry);
    const ext = getLoadedServerExtension(app);
    const runtimeCtx: ExtensionRuntimeContext = {
      app,
      comfy: this.comfy,
      store: this.store,
      outputsDir: this.outputsDir,
      uploadsDir: this.uploadsDir,
      uploadsCacheDir: this.uploadsCacheDir,
      pythonExe: this.pythonExe,
    };
    const tracker = this.metricsTrackers.get(job.id);
    const finalizedMetrics = tracker?.finish() ?? job.metrics;
    const outputIds: string[] = [];
    for (const file of files) {
      const fetched = await this.comfy.fetchOutputFile(file);
      const outputId = crypto.randomUUID();
      const fileExt = path.extname(file.filename) || ".png";
      const safeName = `${outputId}${fileExt}`;
      const relPath = path.join(app.manifest.id, safeName);
      const absPath = path.join(this.outputsDir, relPath);
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, fetched.bytes);

      const finishedMs = Date.now();
      const startedMs = job.startedAt ? Date.parse(job.startedAt) : finishedMs;
      const durationMs = Math.max(0, finishedMs - startedMs);
      const dims = readImageDimensions(fetched.bytes, fetched.mimeType);
      let artifact: OutputArtifact = {
        id: outputId,
        jobId: job.id,
        appId: app.manifest.id,
        appGroup: app.manifest.group,
        kind: app.manifest.output_kind,
        fileName: safeName,
        relativePath: relPath.replaceAll("\\", "/"),
        mimeType: fetched.mimeType || guessMime(file.filename),
        sizeBytes: fetched.bytes.length,
        width: dims?.width,
        height: dims?.height,
        durationMs,
        metrics: finalizedMetrics,
        prompt: job.prompt,
        draftPrompt: job.draftPrompt,
        promptPresets: job.promptPresets,
        seed: job.seed,
        params: job.params,
        loras: job.loras,
        mediaRefs: job.mediaRefs ?? [],
        favorite: false,
        createdAt: new Date().toISOString(),
        comfyFilename: file.filename,
        comfySubfolder: file.subfolder,
        comfyType: file.type,
        latentRef,
      };
      if (ext?.onOutput) {
        const transformed = await ext.onOutput(artifact, entry, runtimeCtx);
        if (transformed) artifact = transformed;
      }
      this.store.insertOutput(artifact);
      outputIds.push(artifact.id);
      this.emit("output.created", artifact);
    }

    job.status = "succeeded";
    job.error = undefined;
    job.progress = 1;
    job.message = "Concluído";
    job.outputIds = outputIds;
    job.metrics = finalizedMetrics;
    job.finishedAt = new Date().toISOString();
    this.store.upsertJob(job);
    this.emit("job.updated", job);
  }

  private async reconcileOrphanJobs(): Promise<void> {
    const candidates = this.store.listReconcilableJobs();
    for (const job of candidates) {
      if (!job.promptId || job.id === this.activeJobId) continue;
      const app = this.registry.get(job.appId);
      if (!app) continue;
      try {
        const existing = await this.comfy.getHistory(job.promptId).catch(() => null);
        if (existing?.status?.completed || existing?.status?.status_str === "error") {
          await this.finalizeJobFromHistory(job, app, existing);
          continue;
        }
        // Still running or queued inside ComfyUI — keep waiting if ComfyUI knows about it
        const queueRes = await fetch(`${this.comfy.getBaseUrl()}/queue`, {
          signal: AbortSignal.timeout(4000),
        }).then((r) => (r.ok ? r.json() : null)).catch(() => null) as {
          queue_running?: unknown[][];
          queue_pending?: unknown[][];
        } | null;
        const activeIds = new Set<string>();
        for (const item of [...(queueRes?.queue_running ?? []), ...(queueRes?.queue_pending ?? [])]) {
          if (Array.isArray(item) && typeof item[1] === "string") activeIds.add(item[1]);
        }
        if (activeIds.has(job.promptId)) {
          job.status = "running";
          job.error = undefined;
          job.message = "Retomando acompanhamento…";
          this.store.upsertJob(job);
          this.emit("job.updated", job);
          const waited = await this.waitForHistory(job, job.promptId);
          if (waited) await this.finalizeJobFromHistory(job, app, waited);
          continue;
        }
        if (job.status === "running" || job.status === "queued") {
          job.status = "failed";
          job.error = "Execução não encontrada no ComfyUI após reinício.";
          job.finishedAt = new Date().toISOString();
          this.store.upsertJob(job);
          this.emit("job.updated", job);
        }
      } catch (err) {
        job.status = "failed";
        job.error = err instanceof Error ? err.message : String(err);
        job.finishedAt = new Date().toISOString();
        this.store.upsertJob(job);
        this.emit("job.updated", job);
      }
    }
  }

  private async ensureMediaRefsUploaded(
    refs: MediaRef[],
    refMaxMp: number,
    baseMaxMp = 0,
  ): Promise<MediaRef[]> {
    const out: MediaRef[] = [];
    const safeRefMp = Number.isFinite(refMaxMp) && refMaxMp >= 0 ? refMaxMp : 1.0;
    const safeBaseMp = Number.isFinite(baseMaxMp) && baseMaxMp >= 0 ? baseMaxMp : 0;

    for (const ref of refs) {
      const refKind = classifyRefKind(ref);
      const isNonImage = refKind === "video" || refKind === "audio";
      const isMask = ref.role === "mask";
      const isSource =
        ref.role === "source" || ref.role === "first_frame" || ref.role === "last_frame";
      const effectiveMp = isMask || isNonImage ? 0 : isSource ? safeBaseMp : safeRefMp;
      const alignMultiple = isSource && !isNonImage ? 32 : 0;
      const rolePrefix = isMask ? "mask" : isNonImage ? refKind : isSource ? "src" : "ref";
      const mpLabel = effectiveMp > 0 ? `${effectiveMp.toFixed(2).replace(/\.?0+$/, "")}mp` : "orig";
      const cacheKey = isMask ? "mask_raw" : isNonImage ? `${refKind}_raw` : `${rolePrefix}_${mpLabel}${alignMultiple ? `_a${alignMultiple}` : ""}`;

      if (ref.comfyFilename && (isMask || isNonImage)) {
        out.push(ref);
        continue;
      }
      const upload = this.store.getUpload(ref.id);
      if (!upload) {
        if (ref.comfyFilename) out.push(ref);
        continue;
      }
      if (upload.comfyFilename && upload.comfyCacheKey === cacheKey) {
        out.push({ ...ref, comfyFilename: upload.comfyFilename, comfySubfolder: upload.comfySubfolder });
        continue;
      }
      const absPath = this.store.resolveUploadPath(upload.relativePath);
      if (!absPath || !fs.existsSync(absPath)) continue;

      if (isMask || isNonImage) {
        const bytes = fs.readFileSync(absPath);
        const uploaded = await this.comfy.uploadImage(
          bytes,
          upload.fileName,
          upload.mimeType,
          "comfystudio",
        );
        this.store.updateUploadComfyRef(upload.id, uploaded.filename, uploaded.subfolder ?? "", cacheKey);
        out.push({
          ...ref,
          comfyFilename: uploaded.filename,
          comfySubfolder: uploaded.subfolder ?? "",
        });
        continue;
      }

      const prepared = await ensureResizedVariant({
        sourcePath: absPath,
        cacheDir: this.uploadsCacheDir,
        uploadId: upload.id,
        originalFileName: upload.fileName,
        originalMimeType: upload.mimeType,
        width: upload.width,
        height: upload.height,
        maxMp: effectiveMp,
        alignMultiple: alignMultiple || undefined,
        pythonExe: this.pythonExe,
      });

      const bytes = fs.readFileSync(prepared.path);
      const uploaded = await this.comfy.uploadImage(
        bytes,
        prepared.fileName,
        prepared.mimeType,
        "comfystudio",
      );
      this.store.updateUploadComfyRef(upload.id, uploaded.filename, uploaded.subfolder ?? "", cacheKey);
      out.push({
        ...ref,
        comfyFilename: uploaded.filename,
        comfySubfolder: uploaded.subfolder ?? "",
      });
    }
    return out;
  }

  private async waitForHistory(job: JobRecord, promptId: string): Promise<ComfyHistoryEntry | null> {
    const deadline = Date.now() + 15 * 60_000;
    while (Date.now() < deadline) {
      if (this.cancelledJobIds.has(job.id)) return null;
      const entry = await this.comfy.getHistory(promptId).catch(() => null);
      if (entry?.status?.completed || entry?.status?.status_str === "error") {
        return entry;
      }
      await new Promise((resolve) => setTimeout(resolve, this.pollIntervalMs));
    }
    return null;
  }

  private connectWebSocket(): void {
    if (this.wsClosing) return;
    if (typeof WebSocket !== "function") return;

    try {
      const ws = new WebSocket(this.comfy.getWsUrl(this.clientId));
      this.ws = ws;

      ws.addEventListener("open", () => {
        this.comfyOnline = true;
        this.emit("comfy.status", { online: true });
      });

      ws.addEventListener("message", (event) => {
        if (typeof event.data !== "string") return;
        this.handleWsMessage(event.data);
      });

      ws.addEventListener("close", () => {
        this.ws = null;
        if (this.comfyOnline) {
          this.comfyOnline = false;
          this.emit("comfy.status", { online: false });
        }
        if (!this.wsClosing) {
          this.wsReconnectTimer = setTimeout(() => this.connectWebSocket(), 2500);
        }
      });

      ws.addEventListener("error", () => {
        // close listener handles status & reconnect
      });
    } catch {
      if (!this.wsClosing) {
        this.wsReconnectTimer = setTimeout(() => this.connectWebSocket(), 2500);
      }
    }
  }

  private handleWsMessage(raw: string): void {
    let msg: { type?: string; data?: Record<string, unknown> };
    try {
      msg = JSON.parse(raw) as { type?: string; data?: Record<string, unknown> };
    } catch {
      return;
    }
    if (!this.activeJobId || !msg.data) return;
    const promptId = typeof msg.data.prompt_id === "string" ? msg.data.prompt_id : undefined;
    if (promptId && this.activePromptId && promptId !== this.activePromptId) return;

    const job = this.store.getJob(this.activeJobId);
    if (!job || job.status !== "running") return;
    const tracker = this.metricsTrackers.get(job.id);

    if (msg.type === "progress") {
      const value = Number(msg.data.value ?? 0);
      const max = Math.max(1, Number(msg.data.max ?? 1));
      job.step = value;
      job.totalSteps = max;
      job.progress = Math.max(0.05, Math.min(0.96, value / max));
      job.message = tracker?.snapshot().stageLabel ? `${tracker.snapshot().stageLabel} · ${value}/${max}` : `Passo ${value}/${max}`;
      if (tracker) job.metrics = tracker.recordStep(value, max);
      this.store.upsertJob(job);
      this.emit("job.updated", job);
    } else if (msg.type === "executing" && typeof msg.data.node === "string") {
      if (tracker) {
        const { stage, metrics } = tracker.enterNode(msg.data.node);
        job.metrics = metrics;
        job.message = stage.label;
      } else {
        job.message = `Executando nó #${msg.data.node}`;
      }
      this.store.upsertJob(job);
      this.emit("job.updated", job);
    } else if (msg.type === "execution_interrupted") {
      this.cancelledJobIds.add(job.id);
      job.status = "cancelled";
      job.message = "Interrompido.";
      if (tracker) job.metrics = tracker.finish();
      job.finishedAt = new Date().toISOString();
      this.store.upsertJob(job);
      this.emit("job.updated", job);
    }
  }
}
