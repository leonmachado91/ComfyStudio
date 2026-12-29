import fs from "node:fs";
import type http from "node:http";
import type { ComfyClient, ComfyHistoryEntry, ComfyHistoryOutputFile } from "../comfy-client.ts";
import { setLoraGalleryFirstStrength } from "../lora-inject.ts";
import { readImageDimensions, type ImageDims } from "../media.ts";
import { executeOutpaintJob } from "../outpaint.ts";
import type { StudioStore } from "../store.ts";
import type {
  AppDiagnostic,
  AppManifest,
  ComfyObjectInfo,
  ComfyPromptGraph,
  JobRecord,
  LoadedApp,
  MediaRef,
  OutputArtifact,
  OutputKind,
} from "../types.ts";

export interface ExtensionValidationContext {
  app: LoadedApp;
  objectInfo?: ComfyObjectInfo;
  comfy?: ComfyClient;
  store?: StudioStore;
}

export interface ExtensionGraphContext {
  app: LoadedApp;
  job: JobRecord;
  graph: ComfyPromptGraph;
  params: Record<string, unknown>;
  seed: number;
  mediaRefs: MediaRef[];
  comfy: ComfyClient;
  store: StudioStore;
}

export interface ExtensionPersistOutputInput {
  bytes: Buffer;
  fileName?: string;
  ext?: string;
  mimeType?: string;
  kind?: OutputKind;
  width?: number;
  height?: number;
  durationMs?: number;
  params?: Record<string, unknown>;
  comfyFilename?: string;
  comfySubfolder?: string;
  comfyType?: string;
  latentRef?: string;
}

export interface ExtensionRuntimeContext {
  app: LoadedApp;
  comfy: ComfyClient;
  store: StudioStore;
  outputsDir: string;
  uploadsDir: string;
  uploadsCacheDir: string;
  pythonExe: string;
}

export interface ExtensionExecuteContext extends ExtensionRuntimeContext {
  job: JobRecord;
  mediaRefs: MediaRef[];
  signal: AbortSignal;
  buildGraph: (overrides?: {
    params?: Record<string, unknown>;
    seed?: number;
    mediaRefs?: MediaRef[];
  }) => ComfyPromptGraph;
  submitPrompt: (graph: ComfyPromptGraph) => Promise<{ prompt_id: string }>;
  waitForHistory: (promptId: string) => Promise<ComfyHistoryEntry | null>;
  fetchOutputFile: (file: ComfyHistoryOutputFile) => Promise<{ bytes: Buffer; mimeType: string }>;
  emitProgress: (progress: number, message?: string, step?: number, totalSteps?: number) => void;
  persistOutput: (input: ExtensionPersistOutputInput) => OutputArtifact;
}

export interface ExtensionExecuteResult {
  outputIds?: string[];
  message?: string;
}

export interface ExtensionHttpRequest {
  method: string;
  subpath: string;
  params: Record<string, string>;
  query: URLSearchParams;
  headers: http.IncomingHttpHeaders;
  rawReq: http.IncomingMessage;
  readJson: <T = unknown>(maxBytes?: number) => Promise<T>;
  readBuffer: (maxBytes?: number) => Promise<Buffer>;
}

export interface ExtensionHttpResponse {
  status: (code: number) => ExtensionHttpResponse;
  json: (status: number, body: unknown) => void;
  bytes: (status: number, contentType: string, data: Buffer, headers?: Record<string, string | number>) => void;
  rawRes: http.ServerResponse;
}

export type ExtensionRouteHandler = (
  req: ExtensionHttpRequest,
  res: ExtensionHttpResponse,
  ctx: ExtensionRuntimeContext,
) => Promise<void> | void;

export interface ExtensionRouter {
  get: (pattern: string, handler: ExtensionRouteHandler) => void;
  post: (pattern: string, handler: ExtensionRouteHandler) => void;
  put: (pattern: string, handler: ExtensionRouteHandler) => void;
  patch: (pattern: string, handler: ExtensionRouteHandler) => void;
  delete: (pattern: string, handler: ExtensionRouteHandler) => void;
  all: (pattern: string, handler: ExtensionRouteHandler) => void;
}

export interface AppServerExtension {
  validate?: (ctx: ExtensionValidationContext) => Promise<AppDiagnostic[]> | AppDiagnostic[];
  prepareGraph?: (ctx: ExtensionGraphContext) => Promise<ComfyPromptGraph> | ComfyPromptGraph;
  execute?: (ctx: ExtensionExecuteContext) => Promise<ExtensionExecuteResult>;
  onOutput?: (
    artifact: OutputArtifact,
    entry: ComfyHistoryEntry | null,
    ctx: ExtensionRuntimeContext,
  ) => Promise<OutputArtifact | void> | OutputArtifact | void;
  routes?: Record<string, ExtensionRouteHandler>;
  registerRoutes?: (router: ExtensionRouter, ctx: ExtensionRuntimeContext) => void;
}

export type { AppDiagnostic, AppManifest, ComfyPromptGraph, LoadedApp, MediaRef, OutputArtifact };

export { executeOutpaintJob, readImageDimensions, setLoraGalleryFirstStrength, type ImageDims };

export function floor32(n: number): number {
  return Math.max(256, Math.floor(n / 32) * 32);
}

export function round32(n: number): number {
  return Math.max(256, Math.round(n / 32) * 32);
}

export function resolveSourceDims(
  mediaRefs: Array<{ id?: string; width?: number; height?: number; mimeType?: string; role?: string }>,
  store: {
    getUpload: (id: string) => { relativePath: string; mimeType: string; width?: number; height?: number } | null;
    resolveUploadPath: (rel: string) => string | null;
  },
): ImageDims | null {
  const src = mediaRefs.find((r) => r.role === "source") ?? mediaRefs[0];
  if (!src) return null;
  if (src.width && src.height && src.width > 0 && src.height > 0) {
    return { width: src.width, height: src.height };
  }
  if (src.id) {
    const up = store.getUpload(src.id);
    if (up?.width && up?.height) return { width: up.width, height: up.height };
    if (up) {
      const abs = store.resolveUploadPath(up.relativePath);
      if (abs && fs.existsSync(abs)) {
        const dims = readImageDimensions(fs.readFileSync(abs), up.mimeType);
        if (dims) return dims;
      }
    }
  }
  return null;
}

export function defineServerExtension(ext: AppServerExtension): AppServerExtension {
  return ext;
}
