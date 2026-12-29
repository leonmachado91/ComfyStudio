import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { guessMime } from "../comfy-client.ts";
import { applySecurityHeaders, readJsonBody, safeDecodeParam, sendJson, sendSimpleFile } from "../http.ts";
import { fetchHfModelDetail, searchHfModels } from "../huggingface.ts";
import {
  checkLoraUpdates,
  deleteFavoritePreviewCopy,
  deleteLocalLora,
  fetchCivitaiModelDetail,
  identifyLocalLora,
  linkLocalLoraToHf,
  mergeLocalLoras,
  moveLocalLora,
  readLocalLoraPreview,
  saveFavoritePreviewCopy,
  searchCivitaiModels,
  updateLocalLoraSidecar,
  type LocalLoraUpdate,
} from "../loras.ts";
import type { LoraCategory, LoraFavorite } from "../types.ts";
import type { RouteHandler } from "./context.ts";

export const handleLorasRoutes: RouteHandler = async ({
  req,
  res,
  url,
  method,
  pathname,
  comfy,
  store,
  runner,
  downloads,
  favCacheDir,
}) => {
  if (method === "GET" && pathname === "/api/loras") {
    try {
      const includeTechnical = url.searchParams.get("includeTechnical") === "true";
      const loras = await mergeLocalLoras(comfy, store.getSettings().comfyLorasDir, {
        includeTechnical,
      });
      sendJson(res, 200, { loras });
    } catch (err) {
      sendJson(res, 502, {
        error: `Falha ao listar LoRAs no ComfyUI: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
    return true;
  }

  if (method === "PATCH" && pathname === "/api/loras/meta") {
    const body = (await readJsonBody(req)) as LocalLoraUpdate & { name?: string };
    if (!body.name) {
      sendJson(res, 400, { error: "name é obrigatório." });
      return true;
    }
    try {
      const metadata = updateLocalLoraSidecar(store.getSettings().comfyLorasDir, body.name, body);
      sendJson(res, 200, { ok: true, metadata });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  if (method === "POST" && pathname === "/api/loras/move") {
    const body = (await readJsonBody(req)) as {
      name?: string;
      baseFamily?: string;
      category?: LoraCategory;
    };
    if (!body.name || !body.baseFamily || !body.category) {
      sendJson(res, 400, { error: "name, baseFamily e category são obrigatórios." });
      return true;
    }
    try {
      const item = moveLocalLora(
        store.getSettings().comfyLorasDir,
        body.name,
        body.baseFamily,
        body.category,
      );
      sendJson(res, 200, { ok: true, item });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  if (method === "POST" && pathname === "/api/loras/identify") {
    const body = (await readJsonBody(req)) as { name?: string };
    if (!body.name) {
      sendJson(res, 400, { error: "name é obrigatório." });
      return true;
    }
    try {
      const s = store.getSettings();
      const result = await identifyLocalLora(
        s.comfyLorasDir,
        body.name,
        s.civitaiApiKey,
        fetch,
        { hfToken: s.hfToken ?? "" },
      );
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 502, {
        error: `Falha ao identificar LoRA: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
    return true;
  }

  if (method === "POST" && pathname === "/api/loras/link-hf") {
    const body = (await readJsonBody(req)) as { name?: string; input?: string };
    if (!body.name || !body.input) {
      sendJson(res, 400, { error: "name e input são obrigatórios." });
      return true;
    }
    try {
      const s = store.getSettings();
      const item = await linkLocalLoraToHf(s.comfyLorasDir, body.name, body.input, s.hfToken ?? "");
      sendJson(res, 200, { ok: true, item });
    } catch (err) {
      sendJson(res, 502, {
        error: `Falha ao vincular Hugging Face: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
    return true;
  }

  if (method === "POST" && pathname === "/api/loras/check-updates") {
    const body = (await readJsonBody(req)) as { name?: string; includeTechnical?: boolean };
    try {
      const s = store.getSettings();
      const result = await checkLoraUpdates(s.comfyLorasDir, {
        targetName: body.name,
        includeTechnical: body.includeTechnical,
        apiKey: s.civitaiApiKey,
        hfToken: s.hfToken ?? "",
      });
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 502, {
        error: `Falha ao verificar atualizações: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
    return true;
  }

  if (method === "DELETE" && pathname === "/api/loras") {
    const name = url.searchParams.get("name")?.trim() ?? "";
    if (!name) {
      sendJson(res, 400, { error: "name é obrigatório." });
      return true;
    }
    try {
      deleteLocalLora(store.getSettings().comfyLorasDir, name);
      sendJson(res, 200, { deleted: name });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  if (method === "GET" && pathname === "/api/civitai/models") {
    try {
      const baseModels = url.searchParams
        .getAll("baseModels")
        .concat(url.searchParams.getAll("baseModel"))
        .flatMap((v) => v.split(","))
        .map((v) => v.trim())
        .filter((v) => v && v !== "all");
      const types = url.searchParams
        .getAll("types")
        .flatMap((v) => v.split(","))
        .map((v) => v.trim())
        .filter(Boolean);
      const result = await searchCivitaiModels({
        query: url.searchParams.get("query") ?? undefined,
        tag: url.searchParams.get("tag") ?? undefined,
        baseModels: baseModels.length > 0 ? baseModels : undefined,
        types: types.length > 0 ? types : undefined,
        sort: url.searchParams.get("sort") ?? "Highest Rated",
        period: url.searchParams.get("period") ?? "AllTime",
        nsfw: url.searchParams.get("nsfw") === "true",
        limit: Number(url.searchParams.get("limit") ?? 24),
        cursor: url.searchParams.get("cursor") ?? undefined,
        page: Number(url.searchParams.get("page") ?? 1),
        apiKey: store.getSettings().civitaiApiKey,
      });
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 502, {
        error: `Falha ao consultar CivitAI: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
    return true;
  }

  const civitaiDetailMatch = pathname.match(/^\/api\/civitai\/models\/(\d+)$/);
  if (method === "GET" && civitaiDetailMatch) {
    try {
      const model = await fetchCivitaiModelDetail(
        Number(civitaiDetailMatch[1]),
        store.getSettings().civitaiApiKey,
      );
      sendJson(res, 200, { model });
    } catch (err) {
      sendJson(res, 502, {
        error: `Falha ao carregar detalhes do CivitAI: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
    return true;
  }

  if (method === "GET" && pathname === "/api/hf/models") {
    try {
      const result = await searchHfModels({
        query: url.searchParams.get("query") ?? undefined,
        baseModel: url.searchParams.get("baseModel") ?? undefined,
        sort: url.searchParams.get("sort") ?? "downloads",
        limit: Number(url.searchParams.get("limit") ?? 24),
        cursor: url.searchParams.get("cursor") ?? undefined,
        hfToken: store.getSettings().hfToken ?? "",
      });
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 502, {
        error: `Falha ao consultar Hugging Face: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
    return true;
  }

  if (method === "GET" && pathname === "/api/hf/repo") {
    const id = url.searchParams.get("id")?.trim() ?? "";
    if (!id) {
      sendJson(res, 400, { error: "id é obrigatório." });
      return true;
    }
    try {
      const model = await fetchHfModelDetail(id, store.getSettings().hfToken ?? "");
      sendJson(res, 200, { model });
    } catch (err) {
      sendJson(res, 502, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  if (method === "GET" && pathname === "/api/downloads") {
    sendJson(res, 200, { downloads: downloads.list() });
    return true;
  }

  if (method === "POST" && pathname === "/api/civitai/download") {
    const body = (await readJsonBody(req)) as {
      modelId?: number;
      versionId?: number;
      fileName?: string;
      downloadUrl?: string;
      subfolder?: string;
      baseFamily?: string;
      category?: LoraCategory;
      replaceRelativeName?: string;
      previewUrl?: string | null;
      metadata?: Record<string, unknown>;
    };
    if (!body.downloadUrl || !body.fileName) {
      sendJson(res, 400, { error: "downloadUrl e fileName são obrigatórios." });
      return true;
    }
    try {
      const s = store.getSettings();
      const task = downloads.startDownload({
        id: crypto.randomUUID(),
        lorasDir: s.comfyLorasDir,
        subfolder: body.subfolder,
        baseFamily: body.baseFamily,
        category: body.category,
        fileName: body.fileName,
        downloadUrl: body.downloadUrl,
        apiKey: s.civitaiApiKey,
        hfToken: s.hfToken ?? "",
        previewUrl: body.previewUrl,
        metadata: body.metadata,
        modelId: body.modelId,
        versionId: body.versionId,
        replaceRelativeName: body.replaceRelativeName,
      });
      sendJson(res, 202, { task });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  const dlCancelMatch = pathname.match(/^\/api\/downloads\/([^/]+)\/cancel$/);
  if (method === "POST" && dlCancelMatch) {
    const task = downloads.cancel(safeDecodeParam(dlCancelMatch[1], "downloadId"));
    if (!task) {
      sendJson(res, 404, { error: "Download não encontrado." });
      return true;
    }
    sendJson(res, 200, { task });
    return true;
  }

  if (method === "GET" && pathname === "/api/loras/favorites") {
    sendJson(res, 200, { favorites: store.listLoraFavorites() });
    return true;
  }

  if (method === "POST" && pathname === "/api/loras/favorites") {
    const body = (await readJsonBody(req)) as Partial<LoraFavorite> & {
      id?: string;
      label?: string;
    };
    const rawSource =
      body.source === "civitai" || body.source === "huggingface" ? body.source : "local";
    const canonicalId =
      body.id?.trim() ||
      (body.modelId
        ? `civitai:${body.modelId}`
        : body.hfRepo
          ? `hf:${body.hfRepo.toLowerCase()}`
          : body.localName
            ? `local:${body.localName.replaceAll("/", "\\").toLowerCase()}`
            : "");
    if (!canonicalId || !body.label?.trim()) {
      sendJson(res, 400, { error: "id/identificador e label são obrigatórios." });
      return true;
    }
    let cachedPreviewPath = body.cachedPreviewPath ?? null;
    if (body.localName && !cachedPreviewPath) {
      cachedPreviewPath = saveFavoritePreviewCopy(
        store.getSettings().comfyLorasDir,
        body.localName,
        favCacheDir,
        canonicalId,
      );
    }
    const safeRemotePreview =
      body.previewUrl && !body.previewUrl.startsWith("/api/loras/preview")
        ? body.previewUrl
        : null;
    const saved = store.upsertLoraFavorite({
      id: canonicalId,
      source: rawSource,
      modelId: typeof body.modelId === "number" ? body.modelId : null,
      versionId: typeof body.versionId === "number" ? body.versionId : null,
      hfRepo: body.hfRepo?.trim() || null,
      hfFilename: body.hfFilename?.trim() || null,
      localName: body.localName?.trim() || null,
      label: body.label.trim(),
      baseModel: body.baseModel?.trim() || null,
      baseFamily: body.baseFamily?.trim() || null,
      category: (body.category as LoraCategory | null) ?? null,
      creator: body.creator?.trim() || null,
      description: typeof body.description === "string" ? body.description.slice(0, 1200) : null,
      trainedWords: Array.isArray(body.trainedWords)
        ? body.trainedWords.filter((w): w is string => typeof w === "string")
        : [],
      recommendedWeight:
        typeof body.recommendedWeight === "number" && Number.isFinite(body.recommendedWeight)
          ? body.recommendedWeight
          : null,
      previewUrl: safeRemotePreview,
      cachedPreviewPath,
      sourceUrl: body.sourceUrl?.trim() || null,
      downloadUrl: body.downloadUrl?.trim() || null,
      fileName: body.fileName?.trim() || null,
      fileSizeBytes: typeof body.fileSizeBytes === "number" ? body.fileSizeBytes : null,
      notes: typeof body.notes === "string" ? body.notes : null,
      createdAt: new Date().toISOString(),
    });
    runner.notifyLoraFavoritesUpdated(store.listLoraFavorites());
    sendJson(res, 200, { favorite: saved });
    return true;
  }

  // Keep /api/loras/favorites/:id/preview active — emitted by store.ts and used by LorasPage/LoraDetailModal.
  const favPreviewMatch = pathname.match(/^\/api\/loras\/favorites\/([^/]+)\/preview$/);
  if ((method === "GET" || method === "HEAD") && favPreviewMatch) {
    const id = safeDecodeParam(favPreviewMatch[1], "favoriteId");
    const fav = store.getLoraFavorite(id);
    if (!fav?.cachedPreviewPath) {
      sendJson(res, 404, { error: "Preview favorito não encontrado." });
      return true;
    }
    const abs = path.resolve(favCacheDir, path.basename(fav.cachedPreviewPath));
    if (!abs.startsWith(path.resolve(favCacheDir) + path.sep) || !fs.existsSync(abs)) {
      sendJson(res, 404, { error: "Arquivo de preview ausente." });
      return true;
    }
    sendSimpleFile(method, res, abs, guessMime(abs), "public, max-age=86400");
    return true;
  }

  const favDeleteMatch = pathname.match(/^\/api\/loras\/favorites\/([^/]+)$/);
  if (method === "DELETE" && favDeleteMatch) {
    const id = safeDecodeParam(favDeleteMatch[1], "favoriteId");
    const removed = store.deleteLoraFavorite(id);
    if (!removed) {
      sendJson(res, 404, { error: "Favorito não encontrado." });
      return true;
    }
    deleteFavoritePreviewCopy(favCacheDir, removed.cachedPreviewPath);
    runner.notifyLoraFavoritesUpdated(store.listLoraFavorites());
    sendJson(res, 200, { deleted: id });
    return true;
  }

  if (method === "GET" && pathname === "/api/loras/preview") {
    const name = url.searchParams.get("name")?.trim() ?? "";
    if (!name || name.includes("..")) {
      sendJson(res, 400, { error: "Nome de LoRA inválido." });
      return true;
    }
    const preview =
      readLocalLoraPreview(store.getSettings().comfyLorasDir, name) ??
      (await comfy.fetchLoraPreview(name).catch(() => null));
    if (!preview) {
      sendJson(res, 404, { error: "Preview não encontrado." });
      return true;
    }
    res.writeHead(
      200,
      applySecurityHeaders({
        "Content-Type": preview.mimeType,
        "Content-Length": preview.bytes.length,
        "Cache-Control": "public, max-age=86400",
      }),
    );
    res.end(preview.bytes);
    return true;
  }

  return false;
};
