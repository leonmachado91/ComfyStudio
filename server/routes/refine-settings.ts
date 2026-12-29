import { readJsonBody, sendJson } from "../http.ts";
import {
  assemblePromptWithPresets,
  normalizePresetIds,
  planStyleRefInjection,
} from "../prompts.ts";
import { refinePrompt, testRefineConnection } from "../refine.ts";
import type { MediaRef, PromptPreset, StudioSettings } from "../types.ts";
import type { RouteHandler } from "./context.ts";

export const handleRefineAndSettingsRoutes: RouteHandler = async ({
  req,
  res,
  method,
  pathname,
  config,
  store,
  registry,
  comfy,
  runner,
  redactSettings,
}) => {
  if (method === "POST" && pathname === "/api/refine") {
    const body = (await readJsonBody(req)) as {
      appId?: string;
      prompt?: string;
      presetIds?: string[];
      styleRefDisabledIds?: string[];
      mediaRefs?: MediaRef[];
    };
    if (!body.appId) {
      sendJson(res, 400, { error: "appId é obrigatório." });
      return true;
    }
    const app = registry.get(body.appId);
    if (!app) {
      sendJson(res, 404, { error: "App não encontrado." });
      return true;
    }
    const rawPrompt = typeof body.prompt === "string" ? body.prompt : "";
    const presetIds = normalizePresetIds(body.presetIds);
    const disabledStyleRefIds = new Set(normalizePresetIds(body.styleRefDisabledIds));
    const presets: PromptPreset[] = [];
    for (const pid of presetIds) {
      const found = store.getPromptPreset(pid);
      if (found) presets.push(found);
    }
    const incomingRefs = Array.isArray(body.mediaRefs) ? body.mediaRefs : [];
    const appHasMediaRefs = app.manifest.modules.some((m) => m.kind === "media_refs");
    const mmOverride = store.getAppOverride(app.manifest.id)?.refineMultimodal;
    const refineMmEffective =
      mmOverride !== null && mmOverride !== undefined
        ? Boolean(mmOverride)
        : Boolean(app.manifest.refine_multimodal);
    const styleRefPlan =
      presets.length > 0
        ? planStyleRefInjection({
            manifest: app.manifest,
            existingRefs: incomingRefs,
            presets,
            disabledIds: disabledStyleRefIds,
            forRefineOnly: !appHasMediaRefs && refineMmEffective,
            resolveUploadRef: (uploadId) => {
              const up = store.getUpload(uploadId);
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
        : { mediaRefs: incomingRefs, promptSuffixes: [], attachedPresetIds: [], warnings: [] };
    const baseAssembledPrompt =
      presets.length > 0
        ? assemblePromptWithPresets(
            rawPrompt,
            presets,
            app.manifest.mention_format,
            app.manifest.output_kind,
          )
        : rawPrompt;
    const assembledPrompt =
      styleRefPlan.promptSuffixes.length > 0
        ? [baseAssembledPrompt.trim(), ...styleRefPlan.promptSuffixes].filter(Boolean).join("\n\n")
        : baseAssembledPrompt;
    if (!assembledPrompt.trim()) {
      sendJson(res, 400, { error: "Escreva uma ideia ou selecione um preset antes de refinar." });
      return true;
    }
    try {
      const result = await refinePrompt({
        prompt: assembledPrompt,
        app,
        settings: store.getSettings(),
        mediaRefs: styleRefPlan.mediaRefs,
        store,
        uploadsCacheDir: config.uploadsCacheDir,
        pythonExe: config.pythonExe,
      });
      sendJson(res, 200, {
        ...result,
        styleRefs: styleRefPlan.mediaRefs.filter((r) => r.role === "style_ref"),
        attachedStylePresetIds: styleRefPlan.attachedPresetIds,
        warnings: styleRefPlan.warnings,
      });
    } catch (err) {
      sendJson(res, 502, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  if (method === "POST" && pathname === "/api/settings/test-refine") {
    const body = (await readJsonBody(req)) as { refine?: StudioSettings["refine"] };
    const current = store.getSettings();
    const candidate: StudioSettings = {
      ...current,
      refine: body.refine
        ? {
            ...current.refine,
            ...body.refine,
            openaiApiKey:
              body.refine.openaiApiKey === "••••••••"
                ? current.refine.openaiApiKey
                : (body.refine.openaiApiKey ?? current.refine.openaiApiKey),
          }
        : current.refine,
    };
    try {
      const result = await testRefineConnection(candidate);
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 502, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  if (method === "GET" && pathname === "/api/settings") {
    sendJson(res, 200, { settings: redactSettings(store.getSettings()) });
    return true;
  }

  if (method === "PATCH" && pathname === "/api/settings") {
    const body = (await readJsonBody(req)) as Partial<StudioSettings>;
    const current = store.getSettings();
    const sanitizedPatch: Partial<StudioSettings> = { ...body };
    if (body.civitaiApiKey === "••••••••") sanitizedPatch.civitaiApiKey = current.civitaiApiKey;
    if (body.hfToken === "••••••••") sanitizedPatch.hfToken = current.hfToken;
    if (body.refine) {
      sanitizedPatch.refine = {
        ...current.refine,
        ...body.refine,
        openaiApiKey:
          body.refine.openaiApiKey === "••••••••"
            ? current.refine.openaiApiKey
            : (body.refine.openaiApiKey ?? current.refine.openaiApiKey),
      };
    }
    const saved = store.saveSettings(sanitizedPatch);
    if (saved.comfyUrl !== comfy.getBaseUrl()) {
      comfy.setBaseUrl(saved.comfyUrl);
      runner.reconnectWebSocket();
    }
    sendJson(res, 200, { settings: redactSettings(saved) });
    return true;
  }

  return false;
};
