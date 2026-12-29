import fs from "node:fs";
import {
  assertAllowedUploadMime,
  readBinaryBody,
  readJsonBody,
  safeDecodeParam,
  sanitizeHeaderFileName,
  sendFileWithRange,
  sendJson,
  sendSimpleFile,
} from "../http.ts";
import { ensureVideoPoster } from "../media.ts";
import type { RouteHandler } from "./context.ts";

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

export const handleMediaRoutes: RouteHandler = async ({
  req,
  res,
  url,
  method,
  pathname,
  config,
  store,
  persistUploadBytes,
}) => {
  if (method === "GET" && pathname === "/api/uploads") {
    const kind = url.searchParams.get("kind") ?? undefined;
    const limit = Number(url.searchParams.get("limit") ?? 120);
    const uploads = store
      .listUploads({ kind, limit: Number.isFinite(limit) ? limit : 120 })
      .filter((u) => {
        const abs = store.resolveUploadPath(u.relativePath);
        return Boolean(abs && fs.existsSync(abs));
      });
    sendJson(res, 200, { uploads });
    return true;
  }

  if (method === "POST" && pathname === "/api/uploads") {
    const contentType = String(req.headers["content-type"] ?? "").toLowerCase();
    let bytes: Buffer;
    let mimeType = "image/png";
    let fallbackName = "ref.png";

    if (contentType.startsWith("application/json")) {
      const body = (await readJsonBody(req, MAX_UPLOAD_BYTES)) as {
        dataUrl?: string;
        dataBase64?: string;
        fileName?: string;
        mimeType?: string;
      };
      let rawBase64 = body.dataBase64 ?? "";
      mimeType = body.mimeType ?? "image/png";
      fallbackName = body.fileName ?? "ref.png";
      if (body.dataUrl) {
        const match = body.dataUrl.match(/^data:([^;]+);base64,(.+)$/);
        if (!match) {
          sendJson(res, 400, { error: "dataUrl inválido." });
          return true;
        }
        mimeType = match[1];
        rawBase64 = match[2];
      }
      if (!rawBase64) {
        sendJson(res, 400, { error: "Conteúdo da imagem ausente." });
        return true;
      }
      mimeType = assertAllowedUploadMime(mimeType, fallbackName, "media");
      bytes = Buffer.from(rawBase64, "base64");
    } else {
      fallbackName = sanitizeHeaderFileName(
        req.headers["x-file-name"],
        url.searchParams.get("fileName") ?? fallbackName,
      );
      mimeType = assertAllowedUploadMime(contentType || "application/octet-stream", fallbackName, "media");
      bytes = await readBinaryBody(req, MAX_UPLOAD_BYTES, "Arquivo excede o limite de 100 MB.");
    }

    if (bytes.length === 0) {
      sendJson(res, 400, { error: "Arquivo vazio." });
      return true;
    }
    const stored = persistUploadBytes(bytes, mimeType, fallbackName);
    sendJson(res, 201, { upload: stored });
    return true;
  }

  const uploadPosterMatch = pathname.match(/^\/api\/uploads\/([^/]+)\/poster$/);
  if ((method === "GET" || method === "HEAD") && uploadPosterMatch) {
    const upload = store.getUpload(safeDecodeParam(uploadPosterMatch[1], "uploadId"));
    if (!upload) {
      sendJson(res, 404, { error: "Upload não encontrado." });
      return true;
    }
    const absPath = store.resolveUploadPath(upload.relativePath);
    if (!absPath || !fs.existsSync(absPath)) {
      sendJson(res, 404, { error: "Arquivo de upload ausente." });
      return true;
    }
    try {
      const posterPath = await ensureVideoPoster({
        sourcePath: absPath,
        cacheDir: config.uploadsCacheDir,
        key: `upload_${upload.id}`,
        pythonExe: config.pythonExe,
      });
      sendSimpleFile(method, res, posterPath, "image/jpeg", "public, max-age=86400");
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  const uploadMatch = pathname.match(/^\/api\/uploads\/([^/]+)\/file$/);
  if ((method === "GET" || method === "HEAD") && uploadMatch) {
    const upload = store.getUpload(safeDecodeParam(uploadMatch[1], "uploadId"));
    if (!upload) {
      sendJson(res, 404, { error: "Upload não encontrado." });
      return true;
    }
    const absPath = store.resolveUploadPath(upload.relativePath);
    if (!absPath || !fs.existsSync(absPath)) {
      sendJson(res, 404, { error: "Arquivo de upload ausente." });
      return true;
    }
    sendFileWithRange(
      req,
      res,
      absPath,
      upload.sizeBytes,
      upload.mimeType,
      "public, max-age=86400",
    );
    return true;
  }

  const uploadDeleteMatch = pathname.match(/^\/api\/uploads\/([^/]+)$/);
  if (method === "DELETE" && uploadDeleteMatch) {
    const id = safeDecodeParam(uploadDeleteMatch[1], "uploadId");
    if (!id || id.includes("..") || id.includes("/") || id.includes("\\")) {
      sendJson(res, 400, { error: "ID de upload inválido." });
      return true;
    }
    const usedBy = store.countPromptsUsingStyleRefUpload(id);
    if (usedBy > 0) {
      sendJson(res, 409, {
        error: `Este arquivo está sendo usado como referência de estilo em ${usedBy} prompt(s). Remova o vínculo antes de excluir.`,
      });
      return true;
    }
    const removed = store.deleteUpload(id);
    if (!removed) {
      sendJson(res, 404, { error: "Upload não encontrado." });
      return true;
    }
    sendJson(res, 200, { deleted: id });
    return true;
  }

  return false;
};
