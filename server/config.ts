import path from "node:path";
import { fileURLToPath } from "node:url";

const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(SERVER_DIR, "..");

export interface StudioConfig {
  port: number;
  host: string;
  comfyUrl: string;
  appsDir: string;
  dataDir: string;
  outputsDir: string;
  uploadsDir: string;
  uploadsCacheDir: string;
  promptPreviewsDir: string;
  recipeCoversDir: string;
  webDistDir: string;
  comfyModelsDir: string;
  comfyLorasDir: string;
  tailscaleUrl: string;
  pythonExe: string;
}

function defaultPythonExe(): string {
  return process.platform === "win32" ? "python" : "python3";
}

function parsePort(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`Invalid PORT value: ${raw}`);
  }
  return parsed;
}

function resolveModelsDir(overrides: Partial<StudioConfig>): string {
  if (overrides.comfyModelsDir !== undefined) return overrides.comfyModelsDir;
  if (process.env.COMFYUI_MODELS_DIR) return process.env.COMFYUI_MODELS_DIR;
  if (overrides.comfyLorasDir) return path.dirname(overrides.comfyLorasDir);
  if (process.env.COMFYUI_LORAS_DIR) return path.dirname(process.env.COMFYUI_LORAS_DIR);
  return "";
}

export function loadConfig(overrides: Partial<StudioConfig> = {}): StudioConfig {
  const dataDir =
    overrides.dataDir ?? process.env.COMFYSTUDIO_DATA_DIR ?? path.join(PROJECT_ROOT, "data");
  const uploadsDir = overrides.uploadsDir ?? path.join(dataDir, "uploads");
  const modelsDir = resolveModelsDir(overrides);
  const lorasDir =
    overrides.comfyLorasDir ??
    process.env.COMFYUI_LORAS_DIR ??
    (modelsDir ? path.join(modelsDir, "loras") : "");

  return {
    port: overrides.port ?? parsePort(process.env.COMFYSTUDIO_PORT ?? process.env.PORT, 3100),
    host: overrides.host ?? process.env.COMFYSTUDIO_HOST ?? "127.0.0.1",
    comfyUrl: (overrides.comfyUrl ?? process.env.COMFYUI_URL ?? "http://127.0.0.1:8188").replace(
      /\/+$/,
      "",
    ),
    appsDir:
      overrides.appsDir ?? process.env.COMFYSTUDIO_APPS_DIR ?? path.join(PROJECT_ROOT, "apps"),
    dataDir,
    outputsDir: overrides.outputsDir ?? path.join(dataDir, "outputs"),
    uploadsDir,
    uploadsCacheDir: overrides.uploadsCacheDir ?? path.join(uploadsDir, "cache"),
    promptPreviewsDir: overrides.promptPreviewsDir ?? path.join(dataDir, "prompt-previews"),
    recipeCoversDir: overrides.recipeCoversDir ?? path.join(dataDir, "recipe-covers"),
    webDistDir: overrides.webDistDir ?? path.join(PROJECT_ROOT, "web", "dist"),
    comfyModelsDir: modelsDir,
    comfyLorasDir: lorasDir,
    tailscaleUrl: overrides.tailscaleUrl ?? process.env.COMFYSTUDIO_TAILSCALE_URL ?? "",
    pythonExe: overrides.pythonExe ?? process.env.COMFYSTUDIO_PYTHON ?? defaultPythonExe(),
  };
}
