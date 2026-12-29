import crypto from "node:crypto";
import fs from "node:fs";
import { guessMime } from "../comfy-client.ts";
import {
  assertAllowedUploadMime,
  readBinaryBody,
  readJsonBody,
  safeDecodeParam,
  sanitizeHeaderFileName,
  sendJson,
  sendSimpleFile,
} from "../http.ts";
import {
  extractRecipeParamsFromSnapshot,
  resolveModelFamily,
  resolveRecipeCoverPath,
  saveRecipeCoverBytes,
} from "../recipes.ts";
import type { LoraSelection } from "../types.ts";
import { resolveStoredMediaBytes, type RouteHandler } from "./context.ts";

function sanitizeRecipeLoras(raw: unknown): LoraSelection[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((l): l is { name: string; strength_model?: number; strength_clip?: number } =>
      Boolean(l && typeof l === "object" && typeof (l as { name?: unknown }).name === "string"),
    )
    .map((l) => ({
      name: l.name,
      strength_model:
        typeof l.strength_model === "number" && Number.isFinite(l.strength_model)
          ? l.strength_model
          : 1.0,
      ...(typeof l.strength_clip === "number" && Number.isFinite(l.strength_clip)
        ? { strength_clip: l.strength_clip }
        : {}),
    }));
}

export const handleRecipesRoutes: RouteHandler = async ({
  req,
  res,
  url,
  method,
  pathname,
  config,
  store,
  registry,
  runner,
}) => {
  if (method === "GET" && pathname === "/api/recipes") {
    const appIdParam = url.searchParams.get("appId") ?? undefined;
    const familyParam = url.searchParams.get("family") ?? undefined;
    const q = url.searchParams.get("q") ?? undefined;
    const targetApp = appIdParam ? registry.get(appIdParam) : undefined;
    const modelFamily =
      familyParam ?? (targetApp ? resolveModelFamily(targetApp.manifest) : undefined);
    sendJson(res, 200, {
      recipes: store.listRecipes({ appId: appIdParam, modelFamily, q }),
    });
    return true;
  }

  if (method === "POST" && pathname === "/api/recipes") {
    const body = (await readJsonBody(req)) as {
      name?: string;
      description?: string;
      sourceAppId?: string;
      loras?: unknown;
      speedProfile?: string | null;
      params?: Record<string, unknown>;
      includedSections?: { aspect?: boolean; dimensions?: boolean; prompts?: boolean };
      promptPresetIds?: unknown;
      styleRefDisabledIds?: unknown;
      coverOutputId?: string | null;
      coverUploadId?: string | null;
      favorite?: boolean;
    };
    const name = String(body.name ?? "").trim();
    const sourceAppId = String(body.sourceAppId ?? "").trim();
    if (!name || !sourceAppId) {
      sendJson(res, 400, { error: "Nome e app de origem são obrigatórios." });
      return true;
    }
    const app = registry.get(sourceAppId);
    if (!app) {
      sendJson(res, 404, { error: `App '${sourceAppId}' não encontrado.` });
      return true;
    }
    const includedSections = {
      aspect: Boolean(body.includedSections?.aspect),
      dimensions: Boolean(body.includedSections?.dimensions),
      prompts: Boolean(body.includedSections?.prompts),
    };
    const params = extractRecipeParamsFromSnapshot(
      app.manifest,
      body.params && typeof body.params === "object" ? body.params : {},
      includedSections,
    );
    const promptPresetIds =
      includedSections.prompts && Array.isArray(body.promptPresetIds)
        ? body.promptPresetIds.map((x) => String(x).trim()).filter(Boolean)
        : [];
    const styleRefDisabledIds =
      includedSections.prompts && Array.isArray(body.styleRefDisabledIds)
        ? body.styleRefDisabledIds.map((x) => String(x).trim()).filter(Boolean)
        : [];
    const id = `recipe-${crypto.randomUUID().slice(0, 8)}`;
    let coverFileName: string | null = null;
    if (body.coverOutputId) {
      const out = store.getOutput(body.coverOutputId);
      if (out && out.kind === "image") {
        const abs = store.resolveOutputPath(out.relativePath);
        if (abs && fs.existsSync(abs)) {
          coverFileName = saveRecipeCoverBytes(
            config.recipeCoversDir,
            id,
            fs.readFileSync(abs),
            out.mimeType || guessMime(out.fileName),
            out.fileName,
          );
        }
      }
    } else if (body.coverUploadId) {
      const up = store.getUpload(body.coverUploadId);
      if (up && (up.mimeType ?? "").startsWith("image/")) {
        const abs = store.resolveUploadPath(up.relativePath);
        if (abs && fs.existsSync(abs)) {
          coverFileName = saveRecipeCoverBytes(
            config.recipeCoversDir,
            id,
            fs.readFileSync(abs),
            up.mimeType || guessMime(up.fileName),
            up.fileName,
          );
        }
      }
    }
    const saved = store.upsertRecipe({
      id,
      name: name.slice(0, 120),
      description: String(body.description ?? "").trim().slice(0, 400),
      sourceAppId: app.manifest.id,
      modelFamily: resolveModelFamily(app.manifest),
      appGroup: app.manifest.group,
      loras: sanitizeRecipeLoras(body.loras),
      speedProfile:
        typeof body.speedProfile === "string" && body.speedProfile.trim()
          ? body.speedProfile.trim()
          : null,
      params,
      includedSections,
      promptPresetIds,
      styleRefDisabledIds,
      coverFileName,
      favorite: Boolean(body.favorite),
    });
    runner.notifyRecipesUpdated();
    sendJson(res, 201, { recipe: saved });
    return true;
  }

  const recipeCoverMatch = pathname.match(/^\/api\/recipes\/([^/]+)\/cover$/);
  if (recipeCoverMatch && (method === "GET" || method === "HEAD")) {
    const id = safeDecodeParam(recipeCoverMatch[1], "recipeId");
    const recipe = store.getRecipe(id);
    if (!recipe?.coverFileName) {
      sendJson(res, 404, { error: "Capa da receita não encontrada." });
      return true;
    }
    const abs = resolveRecipeCoverPath(config.recipeCoversDir, recipe.coverFileName);
    if (!abs || !fs.existsSync(abs)) {
      sendJson(res, 404, { error: "Arquivo de capa ausente." });
      return true;
    }
    sendSimpleFile(method, res, abs, guessMime(abs), "public, max-age=86400");
    return true;
  }

  if (recipeCoverMatch && method === "POST") {
    const id = safeDecodeParam(recipeCoverMatch[1], "recipeId");
    const recipe = store.getRecipe(id);
    if (!recipe) {
      sendJson(res, 404, { error: "Receita não encontrada." });
      return true;
    }
    const MAX_COVER_BYTES = 16 * 1024 * 1024;
    const contentType = String(req.headers["content-type"] ?? "").toLowerCase();
    let bytes: Buffer;
    let mimeType = "image/png";
    let fallbackName = "cover.png";

    if (
      contentType.startsWith("image/") ||
      contentType.startsWith("text/") ||
      contentType === "application/octet-stream"
    ) {
      fallbackName = sanitizeHeaderFileName(req.headers["x-file-name"], fallbackName);
      mimeType = assertAllowedUploadMime(contentType, fallbackName, "image");
      bytes = await readBinaryBody(req, MAX_COVER_BYTES, "Capa excede 16 MB.");
    } else {
      const body = (await readJsonBody(req, MAX_COVER_BYTES)) as {
        outputId?: string;
        uploadId?: string;
        clear?: boolean;
      };
      if (body.clear) {
        const cleared = store.upsertRecipe({
          id: recipe.id,
          name: recipe.name,
          sourceAppId: recipe.sourceAppId,
          modelFamily: recipe.modelFamily,
          appGroup: recipe.appGroup,
          coverFileName: null,
          coverUrl: null,
        });
        runner.notifyRecipesUpdated();
        sendJson(res, 200, { recipe: cleared });
        return true;
      }
      const media = resolveStoredMediaBytes(store, {
        outputId: body.outputId,
        uploadId: body.uploadId,
      });
      if (!media) {
        sendJson(res, 400, { error: "Envie imagem, outputId, uploadId ou clear." });
        return true;
      }
      bytes = media.bytes;
      mimeType = media.mimeType;
      fallbackName = media.fileName;
    }
    if (bytes.length === 0) {
      sendJson(res, 400, { error: "Imagem vazia." });
      return true;
    }
    const savedFileName = saveRecipeCoverBytes(
      config.recipeCoversDir,
      recipe.id,
      bytes,
      mimeType,
      fallbackName,
    );
    const saved = store.upsertRecipe({
      id: recipe.id,
      name: recipe.name,
      sourceAppId: recipe.sourceAppId,
      modelFamily: recipe.modelFamily,
      appGroup: recipe.appGroup,
      coverFileName: savedFileName,
      coverUrl: null,
    });
    runner.notifyRecipesUpdated();
    sendJson(res, 200, { recipe: saved });
    return true;
  }

  const recipeMatch = pathname.match(/^\/api\/recipes\/([^/]+)$/);
  if (recipeMatch && method === "GET") {
    const recipe = store.getRecipe(safeDecodeParam(recipeMatch[1], "recipeId"));
    if (!recipe) {
      sendJson(res, 404, { error: "Receita não encontrada." });
      return true;
    }
    sendJson(res, 200, { recipe });
    return true;
  }

  if (recipeMatch && method === "PATCH") {
    const id = safeDecodeParam(recipeMatch[1], "recipeId");
    const existing = store.getRecipe(id);
    if (!existing) {
      sendJson(res, 404, { error: "Receita não encontrada." });
      return true;
    }
    const body = (await readJsonBody(req)) as {
      name?: string;
      description?: string;
      loras?: unknown;
      speedProfile?: string | null;
      params?: Record<string, unknown>;
      includedSections?: { aspect?: boolean; dimensions?: boolean; prompts?: boolean };
      promptPresetIds?: unknown;
      styleRefDisabledIds?: unknown;
      favorite?: boolean;
    };
    const app = registry.get(existing.sourceAppId);
    const nextIncluded = {
      aspect: body.includedSections?.aspect ?? existing.includedSections.aspect,
      dimensions: body.includedSections?.dimensions ?? existing.includedSections.dimensions,
      prompts: body.includedSections?.prompts ?? existing.includedSections.prompts,
    };
    const nextLoras = Array.isArray(body.loras) ? sanitizeRecipeLoras(body.loras) : existing.loras;
    const nextParams =
      body.params && typeof body.params === "object"
        ? app
          ? extractRecipeParamsFromSnapshot(app.manifest, body.params, nextIncluded)
          : body.params
        : existing.params;
    const nextName = body.name !== undefined ? String(body.name).trim() : existing.name;
    if (!nextName) {
      sendJson(res, 400, { error: "Nome da receita é obrigatório." });
      return true;
    }
    const saved = store.upsertRecipe({
      id,
      name: nextName.slice(0, 120),
      description:
        body.description !== undefined
          ? String(body.description).trim().slice(0, 400)
          : existing.description,
      sourceAppId: existing.sourceAppId,
      modelFamily: existing.modelFamily,
      appGroup: existing.appGroup,
      loras: nextLoras,
      speedProfile:
        body.speedProfile !== undefined
          ? typeof body.speedProfile === "string" && body.speedProfile.trim()
            ? body.speedProfile.trim()
            : null
          : existing.speedProfile,
      params: nextParams,
      includedSections: nextIncluded,
      promptPresetIds: Array.isArray(body.promptPresetIds)
        ? body.promptPresetIds.map((x) => String(x).trim()).filter(Boolean)
        : nextIncluded.prompts
          ? existing.promptPresetIds
          : [],
      styleRefDisabledIds: Array.isArray(body.styleRefDisabledIds)
        ? body.styleRefDisabledIds.map((x) => String(x).trim()).filter(Boolean)
        : nextIncluded.prompts
          ? existing.styleRefDisabledIds
          : [],
      favorite: typeof body.favorite === "boolean" ? body.favorite : existing.favorite,
    });
    runner.notifyRecipesUpdated();
    sendJson(res, 200, { recipe: saved });
    return true;
  }

  if (recipeMatch && method === "DELETE") {
    const id = safeDecodeParam(recipeMatch[1], "recipeId");
    const removed = store.deleteRecipe(id);
    if (!removed) {
      sendJson(res, 404, { error: "Receita não encontrada." });
      return true;
    }
    runner.notifyRecipesUpdated();
    sendJson(res, 200, { deleted: id });
    return true;
  }

  return false;
};
