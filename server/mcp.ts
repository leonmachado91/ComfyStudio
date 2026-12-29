import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const STUDIO_URL = (process.env.COMFYSTUDIO_URL ?? "http://127.0.0.1:3100").replace(/\/+$/, "");

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const TOOLS = [
  {
    name: "status",
    description: "Check ComfyStudio health, ComfyUI Desktop connectivity, and app counts.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "list_apps",
    description: "List available ComfyStudio apps (image, edit, video, upscale, audio).",
    inputSchema: {
      type: "object",
      properties: {
        group: {
          type: "string",
          enum: ["image-gen", "image-edit", "image-upscale", "image-outpaint", "video", "upscale", "audio", "standalone"],
          description: "Optional group filter.",
        },
      },
    },
  },
  {
    name: "get_app",
    description: "Get full modules, params, defaults, options, and diagnostics for a ComfyStudio app.",
    inputSchema: {
      type: "object",
      properties: { app_id: { type: "string" } },
      required: ["app_id"],
    },
  },
  {
    name: "upload_media",
    description: "Upload a local image, video, or audio file to ComfyStudio and return a reusable MediaRef.",
    inputSchema: {
      type: "object",
      properties: {
        file_path: { type: "string", description: "Absolute local path to the media file." },
        mime_type: { type: "string", description: "Optional MIME type override." },
      },
      required: ["file_path"],
    },
  },
  {
    name: "generate",
    description: "Run a ComfyStudio app. Optionally wait for completion and copy the output file to save_to.",
    inputSchema: {
      type: "object",
      properties: {
        app_id: { type: "string" },
        params: { type: "object", description: "App parameter values (prompt, aspect_ratio, seconds, seed, media_refs, loras, format, etc.)." },
        wait: { type: "boolean", default: true },
        timeout_seconds: { type: "number", default: 300 },
        save_to: { type: "string", description: "Optional local file or directory path to copy generated outputs." },
      },
      required: ["app_id"],
    },
  },
  {
    name: "list_jobs",
    description: "List recent ComfyStudio jobs and their progress/status.",
    inputSchema: {
      type: "object",
      properties: { limit: { type: "number", default: 20 } },
    },
  },
  {
    name: "cancel_job",
    description: "Cancel a queued or running ComfyStudio job.",
    inputSchema: {
      type: "object",
      properties: { job_id: { type: "string" } },
      required: ["job_id"],
    },
  },
  {
    name: "list_outputs",
    description: "List generated ComfyStudio outputs (images, videos, audios).",
    inputSchema: {
      type: "object",
      properties: {
        group: { type: "string" },
        app_id: { type: "string" },
        kind: { type: "string", enum: ["image", "video", "audio"] },
        favorite: { type: "boolean" },
        limit: { type: "number", default: 20 },
      },
    },
  },
];

function guessMimeByExt(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".mp4") return "video/mp4";
  if (ext === ".webm") return "video/webm";
  if (ext === ".mov") return "video/quicktime";
  if (ext === ".wav") return "audio/wav";
  if (ext === ".flac") return "audio/flac";
  if (ext === ".mp3") return "audio/mpeg";
  if (ext === ".opus") return "audio/opus";
  if (ext === ".ogg") return "audio/ogg";
  return "application/octet-stream";
}

async function fetchJson<T>(urlPath: string, init?: RequestInit, timeoutMs = 30_000): Promise<T> {
  const res = await fetch(`${STUDIO_URL}${urlPath}`, {
    ...init,
    signal: init?.signal ?? AbortSignal.timeout(timeoutMs),
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new Error(`HTTP ${res.status}: non-JSON response: ${text.slice(0, 200)}`);
    }
  }
  if (!res.ok) {
    throw new Error((data as { error?: string }).error ?? `HTTP ${res.status}: ${text.slice(0, 200)}`);
  }
  return data as T;
}

async function callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
  if (name === "status") {
    return fetchJson("/api/health");
  }
  if (name === "list_apps") {
    const res = await fetchJson<{ apps: Array<Record<string, unknown>> }>("/api/apps");
    const group = typeof args.group === "string" ? args.group : null;
    const list = group ? res.apps.filter((a) => a.group === group) : res.apps;
    return {
      apps: list.map((a) => ({
        id: a.id,
        name: a.name,
        group: a.group,
        output_kind: a.output_kind,
        status: a.status,
        has_media_refs: a.has_media_refs,
        has_keyframes: a.has_keyframes,
        has_mask_inpaint: a.has_mask_inpaint,
        has_upscale_video: a.has_upscale_video,
        has_upscale_latent: a.has_upscale_latent,
        has_upscale_image: a.has_upscale_image,
        has_outpaint: a.has_outpaint,
        refine_multimodal: a.refine_multimodal,
        extension: a.extension,
      })),
    };
  }
  if (name === "get_app") {
    const appId = String(args.app_id ?? "").trim();
    if (!appId) throw new Error("app_id is required.");
    return fetchJson(`/api/apps/${encodeURIComponent(appId)}`);
  }
  if (name === "upload_media") {
    const filePath = String(args.file_path ?? "").trim();
    if (!filePath || !fs.existsSync(filePath)) {
      throw new Error(`File not found: ${filePath}`);
    }
    const bytes = fs.readFileSync(filePath);
    const mimeType =
      typeof args.mime_type === "string" && args.mime_type.trim()
        ? args.mime_type.trim()
        : guessMimeByExt(filePath);
    const res = await fetch(`${STUDIO_URL}/api/uploads`, {
      method: "POST",
      signal: AbortSignal.timeout(60_000),
      headers: {
        "Content-Type": mimeType,
        "X-File-Name": encodeURIComponent(path.basename(filePath)),
      },
      body: bytes,
    });
    const bodyText = await res.text();
    let data: Record<string, unknown> = {};
    if (bodyText) {
      try {
        data = JSON.parse(bodyText) as Record<string, unknown>;
      } catch {
        throw new Error(`HTTP ${res.status}: non-JSON response: ${bodyText.slice(0, 200)}`);
      }
    }
    if (!res.ok) throw new Error((data as { error?: string }).error ?? `HTTP ${res.status}`);
    return data;
  }
  if (name === "list_jobs") {
    const limit = Number(args.limit ?? 20) || 20;
    return fetchJson(`/api/jobs?limit=${limit}`);
  }
  if (name === "cancel_job") {
    const jobId = String(args.job_id ?? "").trim();
    if (!jobId) throw new Error("job_id is required.");
    return fetchJson(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, { method: "POST" });
  }
  if (name === "list_outputs") {
    const qs = new URLSearchParams();
    if (typeof args.group === "string") qs.set("group", args.group);
    if (typeof args.app_id === "string") qs.set("appId", args.app_id);
    if (typeof args.kind === "string") qs.set("kind", args.kind);
    if (typeof args.favorite === "boolean") qs.set("favorite", String(args.favorite));
    qs.set("limit", String(Number(args.limit ?? 20) || 20));
    return fetchJson(`/api/outputs?${qs.toString()}`);
  }
  if (name === "generate") {
    const appId = String(args.app_id ?? "").trim();
    if (!appId) throw new Error("app_id is required.");
    const params = (args.params && typeof args.params === "object" ? args.params : {}) as Record<string, unknown>;
    const shouldWait = args.wait !== false;
    const timeoutMs = Math.max(5, Number(args.timeout_seconds ?? 300) || 300) * 1000;
    const saveTo = typeof args.save_to === "string" && args.save_to.trim() ? args.save_to.trim() : null;

    const enq = await fetchJson<{ jobs: Array<{ id: string; status: string; outputIds: string[] }> }>("/api/generate", {
      method: "POST",
      body: JSON.stringify({ appId, params }),
    });
    if (!shouldWait) return enq;

    const targetIds = new Set(enq.jobs.map((j) => j.id));
    const deadline = Date.now() + timeoutMs;
    let latestJobs: Array<Record<string, unknown>> = [];
    let allDone = false;

    while (Date.now() < deadline) {
      const list = await fetchJson<{ jobs: Array<Record<string, unknown>> }>("/api/jobs?limit=120");
      latestJobs = list.jobs.filter((j) => targetIds.has(String(j.id)));
      allDone =
        latestJobs.length === targetIds.size &&
        latestJobs.every((j) => ["succeeded", "failed", "cancelled"].includes(String(j.status)));
      if (allDone) break;
      await new Promise((r) => setTimeout(r, 1200));
    }

    const outIds = latestJobs.flatMap((j) => (Array.isArray(j.outputIds) ? j.outputIds.map(String) : []));
    const outputs =
      outIds.length > 0
        ? (
            await fetchJson<{ outputs: Array<Record<string, unknown>> }>(
              `/api/outputs?appId=${encodeURIComponent(appId)}&limit=120`,
            )
          ).outputs.filter((o) => outIds.includes(String(o.id)))
        : [];
    const savedFiles: string[] = [];

    if (saveTo && outputs.length > 0) {
      const isDir = fs.existsSync(saveTo) && fs.statSync(saveTo).isDirectory();
      for (const out of outputs) {
        const fileRes = await fetch(`${STUDIO_URL}${String(out.url)}`, {
          signal: AbortSignal.timeout(60_000),
        });
        if (!fileRes.ok) continue;
        const buf = Buffer.from(await fileRes.arrayBuffer());
        const fileName = String(out.fileName ?? `${String(out.id)}.bin`);
        const destPath =
          outputs.length === 1 && !isDir ? saveTo : path.join(isDir ? saveTo : path.dirname(saveTo), fileName);
        fs.mkdirSync(path.dirname(destPath), { recursive: true });
        fs.writeFileSync(destPath, buf);
        savedFiles.push(destPath);
      }
    }

    return {
      jobs: latestJobs,
      outputs: outputs.map((o) => ({
        ...o,
        fullUrl: `${STUDIO_URL}${String(o.url)}`,
      })),
      ...(allDone ? {} : { timedOut: true }),
      ...(savedFiles.length > 0 ? { savedFiles } : {}),
    };
  }
  throw new Error(`Unknown tool: ${name}`);
}

function send(msg: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  void (async () => {
    let req: JsonRpcRequest;
    try {
      req = JSON.parse(trimmed) as JsonRpcRequest;
    } catch {
      send({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      });
      return;
    }
    if (req.method === "notifications/initialized" || req.id === undefined) return;
    try {
      if (req.method === "initialize") {
        send({
          jsonrpc: "2.0",
          id: req.id,
          result: {
            protocolVersion: "2024-11-05",
            capabilities: { tools: {} },
            serverInfo: { name: "comfystudio", version: "0.1.0" },
          },
        });
        return;
      }
      if (req.method === "ping") {
        send({ jsonrpc: "2.0", id: req.id, result: {} });
        return;
      }
      if (req.method === "tools/list") {
        send({ jsonrpc: "2.0", id: req.id, result: { tools: TOOLS } });
        return;
      }
      if (req.method === "tools/call") {
        const toolName = String(req.params?.name ?? "");
        const toolArgs = (req.params?.arguments ?? {}) as Record<string, unknown>;
        const data = await callTool(toolName, toolArgs);
        send({
          jsonrpc: "2.0",
          id: req.id,
          result: {
            content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
          },
        });
        return;
      }
      send({
        jsonrpc: "2.0",
        id: req.id,
        error: { code: -32601, message: `Method not found: ${req.method}` },
      });
    } catch (err) {
      send({
        jsonrpc: "2.0",
        id: req.id,
        result: {
          isError: true,
          content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
        },
      });
    }
  })();
});
