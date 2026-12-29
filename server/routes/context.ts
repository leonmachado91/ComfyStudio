import crypto from "node:crypto";
import fs from "node:fs";
import type http from "node:http";
import path from "node:path";
import { guessMime, type ComfyClient } from "../comfy-client.ts";
import type { StudioConfig } from "../config.ts";
import type { CompiledExtensionRouter } from "../extensions/loader.ts";
import type { ExtensionRuntimeContext } from "../extensions/sdk.ts";
import { HttpError, sendJson } from "../http.ts";
import type { LoraDownloadManager } from "../loras.ts";
import { extFromMime, readImageDimensions } from "../media.ts";
import type { AppRegistry } from "../registry.ts";
import type { StudioRunner } from "../runner.ts";
import type { StoredUpload, StudioStore } from "../store.ts";
import type { LoadedApp, MediaRef, StudioSettings } from "../types.ts";

export interface RouteContext {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  pathname: string;
  method: string;
  config: StudioConfig;
  store: StudioStore;
  registry: AppRegistry;
  runner: StudioRunner;
  comfy: ComfyClient;
  downloads: LoraDownloadManager;
  sseClients: Set<http.ServerResponse>;
  extRouters: Map<string, CompiledExtensionRouter>;
  favCacheDir: string;
  initialExtReady: Promise<void>;
  revalidate: () => Promise<LoadedApp[]>;
  buildRuntimeContext: (app: LoadedApp) => ExtensionRuntimeContext;
  serializeApp: (
    app: LoadedApp,
    override?: import("../types.ts").AppConfigOverride | null,
  ) => Record<string, unknown>;
  redactSettings: (settings: StudioSettings) => StudioSettings;
  persistUploadBytes: (bytes: Buffer, mimeType: string, fallbackName: string) => StoredUpload;
}

export type RouteHandler = (ctx: RouteContext) => Promise<boolean> | boolean;

export function createUploadPersister(
  config: StudioConfig,
  store: StudioStore,
): (bytes: Buffer, mimeType: string, fallbackName: string) => StoredUpload {
  return (bytes: Buffer, mimeType: string, fallbackName: string): StoredUpload => {
    const id = crypto.randomUUID();
    const cleanMime = mimeType.split(";")[0].trim().toLowerCase();
    const ext = extFromMime(cleanMime, fallbackName);
    const safeName = `${id}${ext}`;
    fs.mkdirSync(config.uploadsDir, { recursive: true });
    fs.writeFileSync(path.join(config.uploadsDir, safeName), bytes);
    const resolvedMime =
      !cleanMime || cleanMime === "application/octet-stream" ? guessMime(safeName) : cleanMime;
    const dims =
      resolvedMime.startsWith("image/") || resolvedMime.startsWith("video/")
        ? readImageDimensions(bytes, resolvedMime)
        : undefined;
    return store.insertUpload({
      id,
      fileName: safeName,
      relativePath: safeName,
      mimeType: resolvedMime,
      sizeBytes: bytes.length,
      width: dims?.width,
      height: dims?.height,
      createdAt: new Date().toISOString(),
      url: `/api/uploads/${id}/file`,
    });
  };
}

export function resolveStoredMediaBytes(
  store: StudioStore,
  ref: { outputId?: string; uploadId?: string },
): { bytes: Buffer; mimeType: string; fileName: string } | null {
  if (ref.outputId) {
    const out = store.getOutput(ref.outputId);
    if (!out) throw new HttpError(404, "Saída da galeria não encontrada.");
    const abs = store.resolveOutputPath(out.relativePath);
    if (!abs || !fs.existsSync(abs)) {
      throw new HttpError(404, "Arquivo da saída ausente.");
    }
    return {
      bytes: fs.readFileSync(abs),
      mimeType: out.mimeType || guessMime(out.fileName),
      fileName: out.fileName,
    };
  }
  if (ref.uploadId) {
    const up = store.getUpload(ref.uploadId);
    if (!up) throw new HttpError(404, "Upload não encontrado.");
    const abs = store.resolveUploadPath(up.relativePath);
    if (!abs || !fs.existsSync(abs)) {
      throw new HttpError(404, "Arquivo de upload ausente.");
    }
    return {
      bytes: fs.readFileSync(abs),
      mimeType: up.mimeType || guessMime(up.fileName),
      fileName: up.fileName,
    };
  }
  return null;
}

export function normalizeMediaRefs(raw: unknown): MediaRef[] {
  return Array.isArray(raw) ? (raw as MediaRef[]) : [];
}

export function notFound(res: http.ServerResponse, error: string): true {
  sendJson(res, 404, { error });
  return true;
}
