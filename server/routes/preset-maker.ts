import fs from "node:fs";
import { guessMime } from "../comfy-client.ts";
import { readJsonBody, safeDecodeParam, sendJson, sendSimpleFile } from "../http.ts";
import { ensureResizedVariant } from "../media.ts";
import {
  extractVideoKeyframes,
  resolveSafeKeyframePath,
  runPresetMakerChat,
  type PresetMakerChatImage,
} from "../preset-maker.ts";
import type { RouteHandler } from "./context.ts";

export const handlePresetMakerRoutes: RouteHandler = async ({
  req,
  res,
  method,
  pathname,
  config,
  store,
  persistUploadBytes,
}) => {
  if (method === "POST" && pathname === "/api/preset-maker/keyframes") {
    const body = (await readJsonBody(req)) as { uploadId?: string; count?: number };
    const uploadId = String(body.uploadId ?? "").trim();
    const upload = store.getUpload(uploadId);
    if (!upload) {
      sendJson(res, 404, { error: "Upload de vídeo não encontrado." });
      return true;
    }
    if (!(upload.mimeType ?? "").toLowerCase().startsWith("video/")) {
      sendJson(res, 400, { error: "O upload selecionado não é um vídeo." });
      return true;
    }
    const absPath = store.resolveUploadPath(upload.relativePath);
    if (!absPath || !fs.existsSync(absPath)) {
      sendJson(res, 404, { error: "Arquivo de vídeo ausente." });
      return true;
    }
    try {
      const keyframes = await extractVideoKeyframes({
        videoPath: absPath,
        uploadId: upload.id,
        cacheDir: config.uploadsCacheDir,
        count: typeof body.count === "number" ? body.count : 5,
      });
      sendJson(res, 200, { keyframes });
    } catch (err) {
      sendJson(res, 502, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  const kfMatch = pathname.match(/^\/api\/preset-maker\/keyframes\/([^/]+)\/([^/]+)$/);
  if (kfMatch && (method === "GET" || method === "HEAD")) {
    const abs = resolveSafeKeyframePath(
      config.uploadsCacheDir,
      safeDecodeParam(kfMatch[1], "uploadId"),
      safeDecodeParam(kfMatch[2], "fileName"),
    );
    if (!abs || !fs.existsSync(abs)) {
      sendJson(res, 404, { error: "Keyframe não encontrado." });
      return true;
    }
    sendSimpleFile(method, res, abs, "image/jpeg", "public, max-age=86400");
    return true;
  }

  if (method === "POST" && pathname === "/api/preset-maker/promote-frame") {
    const body = (await readJsonBody(req)) as { uploadId?: string; fileName?: string };
    const abs = resolveSafeKeyframePath(
      config.uploadsCacheDir,
      String(body.uploadId ?? ""),
      String(body.fileName ?? ""),
    );
    if (!abs || !fs.existsSync(abs)) {
      sendJson(res, 404, { error: "Keyframe não encontrado." });
      return true;
    }
    const stored = persistUploadBytes(fs.readFileSync(abs), "image/jpeg", "keyframe.jpg");
    sendJson(res, 201, { upload: stored });
    return true;
  }

  if (method === "POST" && pathname === "/api/preset-maker/chat") {
    const body = (await readJsonBody(req)) as {
      messages?: Array<{ role?: string; text?: string }>;
      uploadIds?: string[];
      keyframes?: Array<{ uploadId?: string; fileName?: string }>;
      currentDraft?: Record<string, unknown> | null;
    };
    const messages = Array.isArray(body.messages)
      ? body.messages
          .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.text === "string")
          .map((m) => ({ role: m.role as "user" | "assistant", text: m.text! }))
      : [];
    const images: PresetMakerChatImage[] = [];
    let imgIdx = 0;
    const uploadIds = Array.isArray(body.uploadIds) ? body.uploadIds.slice(0, 6) : [];
    for (const uid of uploadIds) {
      const up = store.getUpload(String(uid));
      if (!up || !(up.mimeType ?? "").toLowerCase().startsWith("image/")) continue;
      const abs = store.resolveUploadPath(up.relativePath);
      if (!abs || !fs.existsSync(abs)) continue;
      let targetPath = abs;
      let targetMime = up.mimeType || guessMime(up.fileName);
      try {
        const resized = await ensureResizedVariant({
          sourcePath: abs,
          cacheDir: config.uploadsCacheDir,
          uploadId: up.id,
          originalFileName: up.fileName,
          originalMimeType: targetMime,
          width: up.width,
          height: up.height,
          maxMp: 0.8,
          maxSide: 1024,
          pythonExe: config.pythonExe,
        });
        targetPath = resized.path;
        targetMime = resized.mimeType;
      } catch {
        // fallback to original image
      }
      const bytes = fs.readFileSync(targetPath);
      imgIdx += 1;
      images.push({
        label: `Reference Image ${imgIdx}`,
        dataUrl: `data:${targetMime};base64,${bytes.toString("base64")}`,
        uploadId: up.id,
      });
    }
    const keyframes = Array.isArray(body.keyframes) ? body.keyframes.slice(0, 6) : [];
    for (const kf of keyframes) {
      const abs = resolveSafeKeyframePath(
        config.uploadsCacheDir,
        String(kf.uploadId ?? ""),
        String(kf.fileName ?? ""),
      );
      if (!abs || !fs.existsSync(abs)) continue;
      const bytes = fs.readFileSync(abs);
      imgIdx += 1;
      images.push({
        label: `Video Keyframe ${imgIdx}`,
        dataUrl: `data:image/jpeg;base64,${bytes.toString("base64")}`,
      });
    }
    try {
      const result = await runPresetMakerChat({
        settings: store.getSettings(),
        messages,
        images,
        currentDraft: (body.currentDraft as never) ?? null,
      });
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 502, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  return false;
};
