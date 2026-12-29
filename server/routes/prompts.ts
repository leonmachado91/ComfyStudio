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
import { isPromptPresetKind, type PromptCategoryGroup } from "../prompt-categories.ts";
import {
  isValidRemoteThumbUrl,
  resolvePromptThumbPath,
  savePromptThumbBytes,
} from "../prompts.ts";
import type { PromptPreset, PromptPresetKind } from "../types.ts";
import { resolveStoredMediaBytes, type RouteHandler } from "./context.ts";

export const handlePromptsRoutes: RouteHandler = async ({
  req,
  res,
  url,
  method,
  pathname,
  config,
  store,
  runner,
  persistUploadBytes,
}) => {
  if (method === "GET" && pathname === "/api/prompt-categories") {
    sendJson(res, 200, { categories: store.listPromptCategories() });
    return true;
  }

  if (method === "GET" && pathname === "/api/prompts") {
    const kindRaw = url.searchParams.get("kind");
    const groupRaw = url.searchParams.get("group");
    const kind: PromptPresetKind | undefined = isPromptPresetKind(kindRaw) ? kindRaw : undefined;
    const group: PromptCategoryGroup | undefined =
      groupRaw === "core" || groupRaw === "cinema" ? groupRaw : undefined;
    const family = url.searchParams.get("family")?.trim() || undefined;
    const q = url.searchParams.get("q")?.trim() || undefined;
    const hasThumb =
      url.searchParams.get("hasThumb") === "1" || url.searchParams.get("hasThumb") === "true";
    sendJson(res, 200, {
      prompts: store.listPromptPresets({ kind, group, family, q, hasThumb: hasThumb || undefined }),
    });
    return true;
  }

  if (method === "POST" && pathname === "/api/prompts") {
    const body = (await readJsonBody(req)) as Partial<PromptPreset>;
    const title = String(body.title ?? "").trim();
    const promptText = String(body.prompt ?? "").trim();
    const promptVideoText =
      typeof body.promptVideo === "string" ? body.promptVideo.trim() || null : null;
    if (!title || (!promptText && !promptVideoText)) {
      sendJson(res, 400, { error: "Título e texto do prompt são obrigatórios." });
      return true;
    }
    const kind: PromptPresetKind = isPromptPresetKind(body.kind) ? body.kind : "function";
    const slug = title
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40);
    const id =
      typeof body.id === "string" && /^[a-z0-9][a-z0-9_-]{0,80}$/i.test(body.id.trim())
        ? body.id.trim()
        : `${slug || "prompt"}-${crypto.randomUUID().slice(0, 6)}`;
    const rawUrl = typeof body.thumbnailUrl === "string" ? body.thumbnailUrl.trim() : "";
    const safeThumbUrl = rawUrl && isValidRemoteThumbUrl(rawUrl) ? rawUrl : null;
    const created = store.upsertPromptPreset({
      id,
      kind,
      title: title.slice(0, 120),
      description: String(body.description ?? "").trim().slice(0, 400),
      prompt: promptText || promptVideoText || "",
      promptVideo: promptVideoText,
      families:
        Array.isArray(body.families) && body.families.length > 0
          ? body.families.map((f) => String(f).trim().toLowerCase()).filter(Boolean)
          : ["all"],
      tags: Array.isArray(body.tags)
        ? body.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean)
        : [],
      thumbnailUrl: safeThumbUrl,
      thumbFileName: null,
      atlasMeta: body.atlasMeta ?? null,
      sortOrder: typeof body.sortOrder === "number" ? body.sortOrder : 0,
    });
    runner.notifyPromptsUpdated();
    sendJson(res, 201, { prompt: created });
    return true;
  }

  const promptThumbMatch = pathname.match(/^\/api\/prompts\/([^/]+)\/thumb$/);
  if (promptThumbMatch && (method === "GET" || method === "HEAD")) {
    const id = safeDecodeParam(promptThumbMatch[1], "promptId");
    const preset = store.getPromptPreset(id);
    if (!preset?.thumbFileName) {
      sendJson(res, 404, { error: "Thumbnail não encontrada." });
      return true;
    }
    const abs = resolvePromptThumbPath(config.promptPreviewsDir, preset.thumbFileName);
    if (!abs || !fs.existsSync(abs)) {
      sendJson(res, 404, { error: "Arquivo de thumbnail ausente." });
      return true;
    }
    sendSimpleFile(method, res, abs, guessMime(abs), "public, max-age=86400");
    return true;
  }

  if (promptThumbMatch && method === "POST") {
    const id = safeDecodeParam(promptThumbMatch[1], "promptId");
    const preset = store.getPromptPreset(id);
    if (!preset) {
      sendJson(res, 404, { error: "Prompt não encontrado." });
      return true;
    }
    const MAX_THUMB_BYTES = 16 * 1024 * 1024;
    const contentType = String(req.headers["content-type"] ?? "").toLowerCase();
    let bytes: Buffer;
    let mimeType = "image/png";
    let fallbackName = "thumb.png";

    if (
      contentType.startsWith("image/") ||
      contentType.startsWith("text/") ||
      contentType === "application/octet-stream"
    ) {
      fallbackName = sanitizeHeaderFileName(req.headers["x-file-name"], fallbackName);
      mimeType = assertAllowedUploadMime(contentType, fallbackName, "image");
      bytes = await readBinaryBody(req, MAX_THUMB_BYTES, "Thumbnail excede 16 MB.");
    } else {
      const body = (await readJsonBody(req, MAX_THUMB_BYTES)) as {
        outputId?: string;
        uploadId?: string;
        dataUrl?: string;
        url?: string;
        clear?: boolean;
      };
      if (body.clear) {
        const cleared = store.upsertPromptPreset({
          id: preset.id,
          kind: preset.kind,
          title: preset.title,
          prompt: preset.prompt,
          thumbnailUrl: null,
          thumbFileName: null,
        });
        runner.notifyPromptsUpdated();
        sendJson(res, 200, { prompt: cleared });
        return true;
      }
      const media = resolveStoredMediaBytes(store, {
        outputId: body.outputId,
        uploadId: body.uploadId,
      });
      if (media) {
        bytes = media.bytes;
        mimeType = media.mimeType;
        fallbackName = media.fileName;
      } else if (body.dataUrl) {
        const match = body.dataUrl.match(/^data:([^;]+);base64,(.+)$/);
        if (!match) {
          sendJson(res, 400, { error: "dataUrl de imagem inválido." });
          return true;
        }
        mimeType = assertAllowedUploadMime(match[1], fallbackName, "image");
        bytes = Buffer.from(match[2], "base64");
      } else if (body.url) {
        const trimmed = body.url.trim();
        if (!isValidRemoteThumbUrl(trimmed)) {
          sendJson(res, 400, { error: "URL de thumbnail inválida." });
          return true;
        }
        const saved = store.upsertPromptPreset({
          id: preset.id,
          kind: preset.kind,
          title: preset.title,
          prompt: preset.prompt,
          thumbnailUrl: trimmed,
          thumbFileName: null,
        });
        runner.notifyPromptsUpdated();
        sendJson(res, 200, { prompt: saved });
        return true;
      } else {
        sendJson(res, 400, { error: "Envie imagem, outputId, uploadId ou url." });
        return true;
      }
    }
    if (bytes.length === 0) {
      sendJson(res, 400, { error: "Imagem vazia." });
      return true;
    }
    const savedFileName = savePromptThumbBytes(
      config.promptPreviewsDir,
      preset.id,
      bytes,
      mimeType,
      fallbackName,
    );
    const saved = store.upsertPromptPreset({
      id: preset.id,
      kind: preset.kind,
      title: preset.title,
      prompt: preset.prompt,
      thumbnailUrl: null,
      thumbFileName: savedFileName,
    });
    runner.notifyPromptsUpdated();
    sendJson(res, 200, { prompt: saved });
    return true;
  }

  const promptStyleRefMatch = pathname.match(/^\/api\/prompts\/([^/]+)\/style-ref$/);
  if (promptStyleRefMatch && method === "POST") {
    const id = safeDecodeParam(promptStyleRefMatch[1], "promptId");
    const preset = store.getPromptPreset(id);
    if (!preset) {
      sendJson(res, 404, { error: "Prompt não encontrado." });
      return true;
    }
    const MAX_SREF_BYTES = 24 * 1024 * 1024;
    const contentType = String(req.headers["content-type"] ?? "").toLowerCase();
    if (
      contentType.startsWith("image/") ||
      contentType.startsWith("text/") ||
      contentType === "application/octet-stream"
    ) {
      const fallbackName = sanitizeHeaderFileName(req.headers["x-file-name"], "style-ref.png");
      const mimeType = assertAllowedUploadMime(contentType, fallbackName, "image");
      const bytes = await readBinaryBody(req, MAX_SREF_BYTES, "Imagem excede 24 MB.");
      if (bytes.length === 0) {
        sendJson(res, 400, { error: "Imagem vazia." });
        return true;
      }
      const stored = persistUploadBytes(bytes, mimeType, fallbackName);
      const saved = store.upsertPromptPreset({
        id: preset.id,
        kind: preset.kind,
        title: preset.title,
        prompt: preset.prompt,
        styleRefUploadId: stored.id,
        styleRefEnabled: true,
      });
      runner.notifyPromptsUpdated();
      sendJson(res, 200, { prompt: saved, upload: stored });
      return true;
    }
    const body = (await readJsonBody(req, MAX_SREF_BYTES)) as {
      outputId?: string;
      uploadId?: string;
      copyFromThumb?: boolean;
      clear?: boolean;
      enabled?: boolean;
    };
    if (body.clear) {
      const cleared = store.upsertPromptPreset({
        id: preset.id,
        kind: preset.kind,
        title: preset.title,
        prompt: preset.prompt,
        styleRefUploadId: null,
      });
      runner.notifyPromptsUpdated();
      sendJson(res, 200, { prompt: cleared });
      return true;
    }
    if (typeof body.enabled === "boolean" && !body.outputId && !body.uploadId && !body.copyFromThumb) {
      const toggled = store.upsertPromptPreset({
        id: preset.id,
        kind: preset.kind,
        title: preset.title,
        prompt: preset.prompt,
        styleRefEnabled: body.enabled,
      });
      runner.notifyPromptsUpdated();
      sendJson(res, 200, { prompt: toggled });
      return true;
    }
    let targetUploadId: string | null = null;
    if (body.uploadId) {
      const up = store.getUpload(body.uploadId);
      if (!up) {
        sendJson(res, 404, { error: "Upload não encontrado." });
        return true;
      }
      if (!(up.mimeType ?? "").toLowerCase().startsWith("image/")) {
        sendJson(res, 400, { error: "A referência de estilo precisa ser uma imagem." });
        return true;
      }
      targetUploadId = up.id;
    } else if (body.outputId) {
      const out = store.getOutput(body.outputId);
      if (!out) {
        sendJson(res, 404, { error: "Saída da galeria não encontrada." });
        return true;
      }
      if (out.kind !== "image") {
        sendJson(res, 400, { error: "A referência de estilo precisa ser uma imagem." });
        return true;
      }
      const abs = store.resolveOutputPath(out.relativePath);
      if (!abs || !fs.existsSync(abs)) {
        sendJson(res, 404, { error: "Arquivo da saída ausente." });
        return true;
      }
      targetUploadId = persistUploadBytes(
        fs.readFileSync(abs),
        out.mimeType || guessMime(out.fileName),
        out.fileName,
      ).id;
    } else if (body.copyFromThumb) {
      if (!preset.thumbFileName) {
        sendJson(res, 400, { error: "Este prompt não possui capa local para copiar." });
        return true;
      }
      const abs = resolvePromptThumbPath(config.promptPreviewsDir, preset.thumbFileName);
      if (!abs || !fs.existsSync(abs)) {
        sendJson(res, 404, { error: "Arquivo da capa ausente." });
        return true;
      }
      targetUploadId = persistUploadBytes(
        fs.readFileSync(abs),
        guessMime(abs),
        preset.thumbFileName,
      ).id;
    } else {
      sendJson(res, 400, { error: "Envie imagem, outputId, uploadId, copyFromThumb ou clear." });
      return true;
    }
    const saved = store.upsertPromptPreset({
      id: preset.id,
      kind: preset.kind,
      title: preset.title,
      prompt: preset.prompt,
      styleRefUploadId: targetUploadId,
      styleRefEnabled: typeof body.enabled === "boolean" ? body.enabled : true,
    });
    runner.notifyPromptsUpdated();
    sendJson(res, 200, { prompt: saved });
    return true;
  }

  const promptMatch = pathname.match(/^\/api\/prompts\/([^/]+)$/);
  if (promptMatch && method === "GET") {
    const preset = store.getPromptPreset(safeDecodeParam(promptMatch[1], "promptId"));
    if (!preset) {
      sendJson(res, 404, { error: "Prompt não encontrado." });
      return true;
    }
    sendJson(res, 200, { prompt: preset });
    return true;
  }

  if (promptMatch && method === "PATCH") {
    const id = safeDecodeParam(promptMatch[1], "promptId");
    const existing = store.getPromptPreset(id);
    if (!existing) {
      sendJson(res, 404, { error: "Prompt não encontrado." });
      return true;
    }
    const body = (await readJsonBody(req)) as Partial<PromptPreset>;
    const nextTitle = body.title !== undefined ? String(body.title).trim() : existing.title;
    const nextPrompt = body.prompt !== undefined ? String(body.prompt).trim() : existing.prompt;
    if (!nextTitle || !nextPrompt) {
      sendJson(res, 400, { error: "Título e texto do prompt são obrigatórios." });
      return true;
    }
    let nextThumbUrl = existing.thumbnailUrl;
    let nextThumbFile = existing.thumbFileName;
    if ("thumbnailUrl" in body) {
      const raw = typeof body.thumbnailUrl === "string" ? body.thumbnailUrl.trim() : "";
      if (!raw) {
        nextThumbUrl = null;
        nextThumbFile = null;
      } else if (isValidRemoteThumbUrl(raw)) {
        nextThumbUrl = raw;
        nextThumbFile = null;
      }
    }
    const nextPromptVideo =
      "promptVideo" in body
        ? typeof body.promptVideo === "string"
          ? body.promptVideo.trim() || null
          : null
        : existing.promptVideo;
    const nextAtlasMeta = "atlasMeta" in body ? (body.atlasMeta ?? null) : existing.atlasMeta;
    const saved = store.upsertPromptPreset({
      id,
      kind: isPromptPresetKind(body.kind) ? body.kind : existing.kind,
      title: nextTitle.slice(0, 120),
      description:
        body.description !== undefined
          ? String(body.description).trim().slice(0, 400)
          : existing.description,
      prompt: nextPrompt,
      promptVideo: nextPromptVideo,
      families: Array.isArray(body.families)
        ? body.families.map((f) => String(f).trim().toLowerCase()).filter(Boolean)
        : existing.families,
      tags: Array.isArray(body.tags)
        ? body.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean)
        : existing.tags,
      thumbnailUrl: nextThumbUrl,
      thumbFileName: nextThumbFile,
      styleRefUploadId:
        "styleRefUploadId" in body
          ? typeof body.styleRefUploadId === "string" && body.styleRefUploadId.trim()
            ? body.styleRefUploadId.trim()
            : null
          : existing.styleRefUploadId,
      styleRefEnabled:
        typeof body.styleRefEnabled === "boolean"
          ? body.styleRefEnabled
          : existing.styleRefEnabled,
      atlasMeta: nextAtlasMeta,
      sortOrder: typeof body.sortOrder === "number" ? body.sortOrder : existing.sortOrder,
    });
    runner.notifyPromptsUpdated();
    sendJson(res, 200, { prompt: saved });
    return true;
  }

  if (promptMatch && method === "DELETE") {
    const id = safeDecodeParam(promptMatch[1], "promptId");
    const removed = store.deletePromptPreset(id);
    if (!removed) {
      sendJson(res, 404, { error: "Prompt não encontrado." });
      return true;
    }
    runner.notifyPromptsUpdated();
    sendJson(res, 200, { deleted: id });
    return true;
  }

  return false;
};
