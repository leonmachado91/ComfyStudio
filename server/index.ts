import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { ComfyClient, guessMime } from "./comfy-client.ts";
import { loadConfig, type StudioConfig } from "./config.ts";
import {
  createExtensionRouter,
  getLoadedServerExtension,
  type CompiledExtensionRouter,
} from "./extensions/loader.ts";
import type { ExtensionRuntimeContext } from "./extensions/sdk.ts";
import { handleRouteError, parseRequestUrl, sendJson, sendStaticFile } from "./http.ts";
import { LoraDownloadManager } from "./loras.ts";
import { readImageDimensions } from "./media.ts";
import { AppRegistry } from "./registry.ts";
import { handleAppsRoutes } from "./routes/apps.ts";
import { createUploadPersister, type RouteContext, type RouteHandler } from "./routes/context.ts";
import { handleJobsAndOutputsRoutes } from "./routes/jobs-outputs.ts";
import { handleLorasRoutes } from "./routes/loras.ts";
import { handleMediaRoutes } from "./routes/media.ts";
import { handlePresetMakerRoutes } from "./routes/preset-maker.ts";
import { handlePromptsRoutes } from "./routes/prompts.ts";
import { handleRecipesRoutes } from "./routes/recipes.ts";
import { handleRefineAndSettingsRoutes } from "./routes/refine-settings.ts";
import { handleSystemRoutes } from "./routes/system.ts";
import { StudioRunner } from "./runner.ts";
import { StudioStore } from "./store.ts";
import type { AppConfigOverride, LoadedApp, StudioSettings } from "./types.ts";

function serializeApp(app: LoadedApp, override?: AppConfigOverride | null) {
  const defaultSys = app.manifest.refine_system_prompt ?? "";
  const defaultMm = app.manifest.refine_multimodal ?? false;
  const hasSysOverride = Boolean(
    override && typeof override.refineSystemPrompt === "string" && override.refineSystemPrompt.trim(),
  );
  const hasMmOverride = Boolean(
    override && override.refineMultimodal !== null && override.refineMultimodal !== undefined,
  );
  return {
    id: app.manifest.id,
    name: app.manifest.name,
    short_name: app.manifest.short_name ?? app.manifest.name,
    model_family: app.manifest.model_family ?? app.manifest.id,
    family_label: app.manifest.family_label ?? app.manifest.short_name ?? app.manifest.name,
    variant_label: app.manifest.variant_label ?? app.manifest.short_name ?? app.manifest.name,
    variant_order: app.manifest.variant_order ?? 0,
    description: app.manifest.description,
    group: app.manifest.group,
    zone: app.manifest.zone,
    output_kind: app.manifest.output_kind,
    supports_batch_native: app.manifest.supports_batch_native ?? false,
    refine_multimodal: hasMmOverride ? Boolean(override!.refineMultimodal) : defaultMm,
    default_refine_multimodal: defaultMm,
    refine_system_prompt: hasSysOverride ? String(override!.refineSystemPrompt) : defaultSys,
    default_refine_system_prompt: defaultSys,
    has_config_override: hasSysOverride || hasMmOverride,
    mention_format: app.manifest.mention_format ?? {
      image: "image {n}",
      video: "video {n}",
      audio: "audio {n}",
    },
    has_loras: Boolean(app.manifest.lora_target),
    has_media_refs: app.manifest.modules.some((m) => m.kind === "media_refs"),
    has_keyframes: app.manifest.modules.some((m) => m.kind === "keyframes"),
    has_upscale_video: app.manifest.modules.some((m) => m.kind === "upscale_video"),
    has_upscale_latent: app.manifest.modules.some((m) => m.kind === "upscale_latent"),
    has_upscale_image: app.manifest.modules.some((m) => m.kind === "upscale_image"),
    has_outpaint: app.manifest.modules.some((m) => m.kind === "outpaint_canvas"),
    has_aspect_lock: Boolean(app.manifest.aspect_lock),
    has_mask_inpaint: Boolean(app.manifest.mask_target),
    base_model_hint: app.manifest.lora_target?.base_model_hint ?? null,
    speed_profiles: (app.manifest.speed_profiles ?? []).map((p) => {
      const syncParams: Record<string, unknown> = {};
      if (p.steps !== undefined) syncParams.steps = p.steps;
      for (const ov of p.overrides ?? []) {
        for (const b of app.manifest.bindings) {
          if (b.node === ov.node && b.field === ov.field) {
            syncParams[b.param] = ov.value;
          }
        }
      }
      return {
        id: p.id,
        label: p.label,
        short_label: p.short_label,
        ...(p.default ? { default: true } : {}),
        ...(p.steps !== undefined ? { steps: p.steps } : {}),
        ...(Object.keys(syncParams).length > 0 ? { sync_params: syncParams } : {}),
        ...(p.loras && p.loras.length > 0 ? { loras: p.loras } : {}),
        available: p.available !== false,
        ...(p.missing_loras && p.missing_loras.length > 0 ? { missing_loras: p.missing_loras } : {}),
      };
    }),
    modules: app.manifest.modules,
    params: app.manifest.params ?? [],
    status: app.status,
    diagnostics: app.diagnostics,
    workflow_sha256: app.computedSha256,
    extension: {
      has_ui: Boolean(app.hasUiExt),
      has_server: Boolean(app.hasServerExt),
      layout: app.manifest.layout ?? "default",
      ...(app.manifest.ext_config ? { ext_config: app.manifest.ext_config } : {}),
    },
  };
}

function redactSettings(settings: StudioSettings): StudioSettings {
  return {
    ...settings,
    civitaiApiKey: settings.civitaiApiKey ? "••••••••" : "",
    hfToken: settings.hfToken ? "••••••••" : "",
    refine: {
      ...settings.refine,
      openaiApiKey: settings.refine.openaiApiKey ? "••••••••" : "",
    },
  };
}

function collectNodeClasses(registry: AppRegistry): string[] {
  // Only expose apps that actually have a workflow using LeonLoraGallery when ComfyUI has it installed.
  const classes = new Set<string>(["LoraLoaderModelOnly", "LoraLoader"]);
  for (const app of registry.list()) {
    for (const node of Object.values(app.graph)) {
      if (node.class_type) classes.add(node.class_type);
    }
  }
  return Array.from(classes);
}

function guessStaticMime(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".html")) return "text/html; charset=utf-8";
  if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "text/javascript; charset=utf-8";
  if (lower.endsWith(".css")) return "text/css; charset=utf-8";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".json")) return "application/json; charset=utf-8";
  if (lower.endsWith(".webmanifest")) return "application/manifest+json; charset=utf-8";
  if (lower.endsWith(".woff2")) return "font/woff2";
  return guessMime(filePath);
}

function broadcastSse(sseClients: Set<http.ServerResponse>, eventName: string, payload: unknown): void {
  const chunk = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of sseClients) {
    if (client.destroyed || client.writableEnded) {
      sseClients.delete(client);
      continue;
    }
    try {
      client.write(chunk);
    } catch {
      sseClients.delete(client);
    }
  }
}

const ROUTE_HANDLERS: RouteHandler[] = [
  handleSystemRoutes,
  handleAppsRoutes,
  handleRecipesRoutes,
  handlePromptsRoutes,
  handleLorasRoutes,
  handleMediaRoutes,
  handlePresetMakerRoutes,
  handleRefineAndSettingsRoutes,
  handleJobsAndOutputsRoutes,
];

export interface StudioServerHandle {
  server: http.Server;
  config: StudioConfig;
  registry: AppRegistry;
  store: StudioStore;
  runner: StudioRunner;
  comfy: ComfyClient;
  revalidate: () => Promise<LoadedApp[]>;
  close: () => Promise<void>;
}

export function createStudioServer(overrides: Partial<StudioConfig> = {}): StudioServerHandle {
  const config = loadConfig(overrides);
  const defaultSettings: StudioSettings = {
    comfyUrl: config.comfyUrl,
    comfyModelsDir: config.comfyModelsDir,
    comfyLorasDir: config.comfyLorasDir,
    tailscaleUrl: config.tailscaleUrl,
    refMaxMp: 1.0,
    refine: {
      provider: "local",
      localBaseUrl: "http://127.0.0.1:1234/v1",
      localModel: "",
      openaiBaseUrl: "",
      openaiModel: "",
      openaiApiKey: "",
    },
    civitaiApiKey: "",
    hfToken: "",
  };

  const store = new StudioStore({
    dataDir: config.dataDir,
    outputsDir: config.outputsDir,
    uploadsDir: config.uploadsDir,
    uploadsCacheDir: config.uploadsCacheDir,
    promptPreviewsDir: config.promptPreviewsDir,
    defaultSettings,
  });

  // Backfill dimensions for previously generated MP4 videos stored without width/height.
  for (const out of store.listOutputs({ kind: "video", limit: 500 })) {
    if (out.width && out.height) continue;
    const absPath = store.resolveOutputPath(out.relativePath);
    if (!absPath || !fs.existsSync(absPath)) continue;
    try {
      const dims = readImageDimensions(fs.readFileSync(absPath), out.mimeType);
      if (dims) store.updateOutputDimensions(out.id, dims.width, dims.height);
    } catch {
      // skip unreadable file
    }
  }

  const activeSettings = store.getSettings();
  const comfy = new ComfyClient(activeSettings.comfyUrl || config.comfyUrl);
  const registry = new AppRegistry(config.appsDir);
  registry.load();

  const runner = new StudioRunner({
    comfy,
    registry,
    store,
    outputsDir: config.outputsDir,
    uploadsDir: config.uploadsDir,
    uploadsCacheDir: config.uploadsCacheDir,
    pythonExe: config.pythonExe,
  });

  const extRouters = new Map<string, CompiledExtensionRouter>();
  const favCacheDir = path.join(config.dataDir, "lora-fav-previews");
  const persistUploadBytes = createUploadPersister(config, store);

  function buildRuntimeContext(app: LoadedApp): ExtensionRuntimeContext {
    return {
      app,
      comfy,
      store,
      outputsDir: config.outputsDir,
      uploadsDir: config.uploadsDir,
      uploadsCacheDir: config.uploadsCacheDir,
      pythonExe: config.pythonExe,
    };
  }

  function rebuildExtensionRouters(): void {
    extRouters.clear();
    for (const app of registry.list()) {
      const ext = getLoadedServerExtension(app);
      if (!ext) continue;
      const router = createExtensionRouter(ext);
      if (ext.registerRoutes) {
        try {
          ext.registerRoutes(router, buildRuntimeContext(app));
        } catch (err) {
          app.diagnostics = [
            ...app.diagnostics,
            {
              level: "error",
              code: "server_extension_error",
              message: `Erro em registerRoutes() de '${app.manifest.id}': ${err instanceof Error ? err.message : String(err)}`,
            },
          ];
          app.status = "broken";
          continue;
        }
      }
      extRouters.set(app.manifest.id, router);
    }
  }

  async function revalidate(): Promise<LoadedApp[]> {
    registry.load();
    let objectInfo: Awaited<ReturnType<typeof comfy.getObjectInfo>> | undefined;
    try {
      const classes = collectNodeClasses(registry);
      objectInfo = await comfy.getObjectInfo(classes, 15000);
      registry.load(objectInfo);
    } catch {
      // ComfyUI offline — continue loading extensions with static diagnostics.
    }
    const apps = await registry.loadExtensions({ objectInfo, comfy, store });
    rebuildExtensionRouters();
    return apps;
  }

  const initialExtReady = registry
    .loadExtensions({ comfy, store })
    .then(() => rebuildExtensionRouters())
    .catch(() => {});

  const sseClients = new Set<http.ServerResponse>();
  const downloads = new LoraDownloadManager();
  downloads.subscribe((task) => {
    broadcastSse(sseClients, "download.updated", {
      type: "download.updated",
      payload: task,
      at: new Date().toISOString(),
    });
  });
  runner.subscribe((event) => {
    broadcastSse(sseClients, event.type, event);
  });

  const server = http.createServer(async (req, res) => {
    try {
      const url = parseRequestUrl(req);
      const pathname = url.pathname;
      const method = req.method ?? "GET";

      const ctx: RouteContext = {
        req,
        res,
        url,
        pathname,
        method,
        config,
        store,
        registry,
        runner,
        comfy,
        downloads,
        sseClients,
        extRouters,
        favCacheDir,
        initialExtReady,
        revalidate,
        buildRuntimeContext,
        serializeApp,
        redactSettings,
        persistUploadBytes,
      };

      for (const handler of ROUTE_HANDLERS) {
        if (await handler(ctx)) return;
      }

      if (
        (method === "GET" || method === "HEAD") &&
        !pathname.startsWith("/api/") &&
        fs.existsSync(config.webDistDir)
      ) {
        const safeRel = path
          .normalize(pathname === "/" ? "index.html" : pathname.slice(1))
          .replace(/^(\.\.[/\\])+/, "");
        let target = path.resolve(config.webDistDir, safeRel);
        if (
          !target.startsWith(path.resolve(config.webDistDir) + path.sep) ||
          !fs.existsSync(target) ||
          fs.statSync(target).isDirectory()
        ) {
          target = path.join(config.webDistDir, "index.html");
        }
        if (fs.existsSync(target)) {
          const extraHeaders: Record<string, string | number> = {};
          if (safeRel === "sw.js") {
            extraHeaders["Cache-Control"] = "no-cache";
            extraHeaders["Service-Worker-Allowed"] = "/";
          } else if (safeRel === "manifest.webmanifest") {
            extraHeaders["Cache-Control"] = "no-cache";
          }
          sendStaticFile(method, res, target, guessStaticMime(target), extraHeaders);
          return;
        }
      }

      sendJson(res, 404, { error: "Rota não encontrada." });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  return {
    server,
    config,
    registry,
    store,
    runner,
    comfy,
    revalidate,
    close: async () => {
      runner.stop();
      for (const client of sseClients) {
        client.end();
      }
      sseClients.clear();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      store.close();
    },
  };
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));

if (isMain) {
  const handle = createStudioServer();
  handle.runner.start();
  await handle.revalidate();
  handle.server.listen(handle.config.port, handle.config.host, () => {
    const apps = handle.registry.list();
    console.log(
      `ComfyStudio listening on http://${handle.config.host}:${handle.config.port} (ComfyUI: ${handle.comfy.getBaseUrl()}, apps: ${apps.length})`,
    );
  });

  const shutdown = async () => {
    await handle.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
