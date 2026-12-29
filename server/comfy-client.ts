import type { ComfyObjectInfo, ComfyPromptGraph, LoraCatalogItem } from "./types.ts";

export interface ComfySystemStats {
  system: {
    comfyui_version?: string;
    python_version?: string;
    ram_total?: number;
    ram_free?: number;
  };
  devices?: Array<{
    name?: string;
    type?: string;
    vram_total?: number;
    vram_free?: number;
  }>;
}

export interface ComfyHistoryOutputFile {
  filename: string;
  subfolder?: string;
  type?: string;
}

export interface ComfyHistoryEntry {
  status?: {
    status_str?: string;
    completed?: boolean;
    messages?: Array<[string, Record<string, unknown>]>;
  };
  outputs?: Record<
    string,
    {
      images?: ComfyHistoryOutputFile[];
      audio?: ComfyHistoryOutputFile[];
      gifs?: ComfyHistoryOutputFile[];
      videos?: ComfyHistoryOutputFile[];
      latents?: ComfyHistoryOutputFile[];
    }
  >;
}

export class ComfyClient {
  private baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  setBaseUrl(url: string): void {
    this.baseUrl = url.replace(/\/+$/, "");
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  getWsUrl(clientId: string): string {
    const parsed = new URL(this.baseUrl);
    parsed.protocol = parsed.protocol === "https:" ? "wss:" : "ws:";
    parsed.pathname = "/ws";
    parsed.search = `?clientId=${encodeURIComponent(clientId)}`;
    return parsed.toString();
  }

  async getSystemStats(timeoutMs = 5000): Promise<ComfySystemStats> {
    const res = await fetch(`${this.baseUrl}/system_stats`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`ComfyUI /system_stats HTTP ${res.status}`);
    }
    return (await res.json()) as ComfySystemStats;
  }

  async getObjectInfo(nodeClasses?: string[], timeoutMs = 15000): Promise<ComfyObjectInfo> {
    if (nodeClasses && nodeClasses.length > 0) {
      const merged: ComfyObjectInfo = {};
      await Promise.all(
        Array.from(new Set(nodeClasses)).map(async (cls) => {
          const res = await fetch(`${this.baseUrl}/object_info/${encodeURIComponent(cls)}`, {
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (res.ok) {
            const payload = (await res.json()) as ComfyObjectInfo;
            Object.assign(merged, payload);
          }
        }),
      );
      return merged;
    }

    const res = await fetch(`${this.baseUrl}/object_info`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`ComfyUI /object_info HTTP ${res.status}`);
    }
    return (await res.json()) as ComfyObjectInfo;
  }

  async queuePrompt(prompt: ComfyPromptGraph, clientId: string): Promise<{ prompt_id: string }> {
    const res = await fetch(`${this.baseUrl}/prompt`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, client_id: clientId }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`ComfyUI /prompt HTTP ${res.status}: ${body.slice(0, 600)}`);
    }
    return (await res.json()) as { prompt_id: string };
  }

  async interrupt(): Promise<void> {
    await fetch(`${this.baseUrl}/interrupt`, {
      method: "POST",
      signal: AbortSignal.timeout(5000),
    });
  }

  async getHistory(promptId: string): Promise<ComfyHistoryEntry | null> {
    const res = await fetch(`${this.baseUrl}/history/${encodeURIComponent(promptId)}`, {
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Record<string, ComfyHistoryEntry>;
    return data[promptId] ?? null;
  }

  async fetchOutputFile(file: ComfyHistoryOutputFile): Promise<{ bytes: Buffer; mimeType: string }> {
    const qs = new URLSearchParams({
      filename: file.filename,
      subfolder: file.subfolder ?? "",
      type: file.type ?? "output",
    });
    const res = await fetch(`${this.baseUrl}/view?${qs.toString()}`, {
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) {
      throw new Error(`ComfyUI /view HTTP ${res.status} for ${file.filename}`);
    }
    const arrayBuffer = await res.arrayBuffer();
    return {
      bytes: Buffer.from(arrayBuffer),
      mimeType: res.headers.get("content-type") ?? guessMime(file.filename),
    };
  }

  async uploadImage(
    bytes: Buffer,
    filename: string,
    mimeType = "image/png",
    subfolder = "comfystudio",
  ): Promise<ComfyHistoryOutputFile> {
    const form = new FormData();
    const copy = new Uint8Array(bytes);
    form.append("image", new Blob([copy], { type: mimeType }), filename);
    form.append("subfolder", subfolder);
    form.append("overwrite", "true");
    const res = await fetch(`${this.baseUrl}/upload/image`, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
      throw new Error(`ComfyUI /upload/image HTTP ${res.status}`);
    }
    const json = (await res.json()) as { name: string; subfolder?: string; type?: string };
    return { filename: json.name, subfolder: json.subfolder ?? "", type: json.type ?? "input" };
  }

  async listLoras(): Promise<string[]> {
    const info = await this.getObjectInfo(["LoraLoaderModelOnly"]);
    const raw = info.LoraLoaderModelOnly?.input?.required?.lora_name;
    if (!Array.isArray(raw) || !Array.isArray(raw[0])) return [];
    return raw[0].filter((item): item is string => typeof item === "string");
  }

  async listLoraCatalog(): Promise<LoraCatalogItem[]> {
    try {
      const res = await fetch(`${this.baseUrl}/leon_gallery/loras`, {
        signal: AbortSignal.timeout(6000),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          loras?: Array<{
            name: string;
            has_preview?: boolean;
            metadata?: {
              model_name?: string;
              base_model?: string;
              description?: string;
              trained_words?: string[];
              model_id?: number | null;
              version_id?: number | null;
              url?: string | null;
            };
          }>;
        };
        if (Array.isArray(data.loras)) {
          return data.loras.map((entry) => {
            const meta = entry.metadata ?? {};
            const hasPreview = Boolean(entry.has_preview);
            return {
              name: entry.name,
              hasPreview,
              label: meta.model_name ?? undefined,
              baseModel: meta.base_model ?? undefined,
              description: meta.description ?? undefined,
              trainedWords: Array.isArray(meta.trained_words) ? meta.trained_words : [],
              modelId: meta.model_id ?? null,
              versionId: meta.version_id ?? null,
              civitaiUrl: meta.url ?? null,
              previewUrl: hasPreview
                ? `/api/loras/preview?name=${encodeURIComponent(entry.name)}`
                : null,
            };
          });
        }
      }
    } catch {
      // fall back to /object_info list
    }

    const names = await this.listLoras();
    return names.map((name) => ({ name, hasPreview: false, trainedWords: [], previewUrl: null }));
  }

  async fetchLoraPreview(name: string): Promise<{ bytes: Buffer; mimeType: string } | null> {
    const res = await fetch(
      `${this.baseUrl}/leon_gallery/preview?name=${encodeURIComponent(name)}`,
      { signal: AbortSignal.timeout(8000) },
    );
    if (!res.ok) return null;
    const arrayBuffer = await res.arrayBuffer();
    return {
      bytes: Buffer.from(arrayBuffer),
      mimeType: res.headers.get("content-type") ?? "image/jpeg",
    };
  }
}

export function guessMime(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".mp4")) return "video/mp4";
  if (lower.endsWith(".webm")) return "video/webm";
  if (lower.endsWith(".mov")) return "video/quicktime";
  if (lower.endsWith(".mkv")) return "video/x-matroska";
  if (lower.endsWith(".wav")) return "audio/wav";
  if (lower.endsWith(".flac")) return "audio/flac";
  if (lower.endsWith(".mp3")) return "audio/mpeg";
  if (lower.endsWith(".ogg")) return "audio/ogg";
  if (lower.endsWith(".opus")) return "audio/opus";
  if (lower.endsWith(".aac")) return "audio/aac";
  if (lower.endsWith(".m4a")) return "audio/mp4";
  return "application/octet-stream";
}
