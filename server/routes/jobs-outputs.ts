import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { guessMime } from "../comfy-client.ts";
import {
  assertAllowedUploadMime,
  readBinaryBody,
  readJsonBody,
  safeDecodeParam,
  sendFileWithRange,
  sendJson,
  sendSimpleFile,
} from "../http.ts";
import { ensureVideoPoster, extFromMime, readImageDimensions } from "../media.ts";
import type { RouteHandler } from "./context.ts";

export const handleJobsAndOutputsRoutes: RouteHandler = async ({
  req,
  res,
  url,
  method,
  pathname,
  config,
  store,
  runner,
}) => {
  if (method === "POST" && pathname === "/api/generate") {
    const body = (await readJsonBody(req)) as { appId?: string; params?: Record<string, unknown> };
    if (!body.appId) {
      sendJson(res, 400, { error: "appId é obrigatório." });
      return true;
    }
    const jobs = runner.enqueue({ appId: body.appId, params: body.params });
    sendJson(res, 202, { jobs });
    return true;
  }

  if (method === "GET" && pathname === "/api/jobs") {
    const limit = Number(url.searchParams.get("limit") ?? 60);
    sendJson(res, 200, { jobs: store.listJobs(Number.isFinite(limit) ? limit : 60) });
    return true;
  }

  const cancelMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/cancel$/);
  if (method === "POST" && cancelMatch) {
    const job = await runner.cancel(safeDecodeParam(cancelMatch[1], "jobId"));
    if (!job) {
      sendJson(res, 404, { error: "Job não encontrado." });
      return true;
    }
    sendJson(res, 200, { job });
    return true;
  }

  const retryMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/retry$/);
  if (method === "POST" && retryMatch) {
    const jobs = runner.retry(safeDecodeParam(retryMatch[1], "jobId"));
    sendJson(res, 202, { jobs });
    return true;
  }

  const jobMatch = pathname.match(/^\/api\/jobs\/([^/]+)$/);
  if (method === "DELETE" && jobMatch) {
    const jobId = safeDecodeParam(jobMatch[1], "jobId");
    const existing = store.getJob(jobId);
    if (!existing) {
      sendJson(res, 404, { error: "Tentativa não encontrada." });
      return true;
    }
    if (existing.status === "queued" || existing.status === "running") {
      await runner.cancel(jobId);
    }
    store.deleteJob(jobId);
    runner.notifyJobRemoved(jobId);
    sendJson(res, 200, { deleted: jobId });
    return true;
  }

  if (method === "GET" && pathname === "/api/outputs") {
    const favoriteParam = url.searchParams.get("favorite");
    const outputs = store.listOutputs({
      group: url.searchParams.get("group") ?? undefined,
      appId: url.searchParams.get("appId") ?? undefined,
      kind: url.searchParams.get("kind") ?? undefined,
      favorite: favoriteParam === null ? undefined : favoriteParam === "true",
      limit: Number(url.searchParams.get("limit") ?? 120),
    });
    sendJson(res, 200, {
      outputs: outputs.map((o) => ({ ...o, url: `/api/outputs/${o.id}/file` })),
    });
    return true;
  }

  const outputPosterMatch = pathname.match(/^\/api\/outputs\/([^/]+)\/poster$/);
  if ((method === "GET" || method === "HEAD") && outputPosterMatch) {
    const output = store.getOutput(safeDecodeParam(outputPosterMatch[1], "outputId"));
    if (!output) {
      sendJson(res, 404, { error: "Arquivo não encontrado." });
      return true;
    }
    const absPath = store.resolveOutputPath(output.relativePath);
    if (!absPath || !fs.existsSync(absPath)) {
      sendJson(res, 404, { error: "Arquivo ausente em disco." });
      return true;
    }
    try {
      const posterPath = await ensureVideoPoster({
        sourcePath: absPath,
        cacheDir: config.uploadsCacheDir,
        key: `output_${output.id}`,
        pythonExe: config.pythonExe,
      });
      sendSimpleFile(method, res, posterPath, "image/jpeg", "public, max-age=86400");
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  const fileMatch = pathname.match(/^\/api\/outputs\/([^/]+)\/file$/);
  if ((method === "GET" || method === "HEAD") && fileMatch) {
    const output = store.getOutput(safeDecodeParam(fileMatch[1], "outputId"));
    if (!output) {
      sendJson(res, 404, { error: "Arquivo não encontrado." });
      return true;
    }
    const absPath = store.resolveOutputPath(output.relativePath);
    if (!absPath || !fs.existsSync(absPath)) {
      sendJson(res, 404, { error: "Arquivo ausente em disco." });
      return true;
    }
    sendFileWithRange(
      req,
      res,
      absPath,
      output.sizeBytes,
      output.mimeType || guessMime(output.fileName),
      "public, max-age=3600",
    );
    return true;
  }

  const frameMatch = pathname.match(/^\/api\/outputs\/([^/]+)\/frame$/);
  if (method === "POST" && frameMatch) {
    const sourceId = safeDecodeParam(frameMatch[1], "outputId");
    const source = store.getOutput(sourceId);
    if (!source) {
      sendJson(res, 404, { error: "Vídeo de origem não encontrado." });
      return true;
    }
    const rawContentType = String(req.headers["content-type"] ?? "image/png");
    const mimeType = assertAllowedUploadMime(rawContentType, "frame.png", "image");
    const bytes = await readBinaryBody(req, 32 * 1024 * 1024, "Frame muito grande (máx. 32 MB).");
    if (bytes.length === 0) {
      sendJson(res, 400, { error: "Frame vazio." });
      return true;
    }
    const ext = extFromMime(mimeType, "frame.png");
    const outputId = crypto.randomUUID();
    const rawLabel = safeDecodeParam(String(req.headers["x-frame-label"] ?? "atual"), "X-Frame-Label");
    const safeName = `${outputId}${ext}`;
    const relPath = path.join("frames", safeName);
    const absPath = path.join(config.outputsDir, relPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, bytes);
    const dims = readImageDimensions(bytes, mimeType);
    const artifact = {
      id: outputId,
      jobId: source.jobId,
      appId: source.appId,
      appGroup: "image-gen" as const,
      kind: "image" as const,
      fileName: safeName,
      relativePath: relPath.replaceAll("\\", "/"),
      mimeType: mimeType === "application/octet-stream" ? guessMime(safeName) : mimeType,
      sizeBytes: bytes.length,
      width: dims?.width,
      height: dims?.height,
      prompt: source.prompt ? `[Frame ${rawLabel}] ${source.prompt}` : `Frame ${rawLabel}`,
      seed: source.seed,
      params: {
        source_output_id: source.id,
        frame_label: rawLabel,
        aspect_ratio: source.params?.aspect_ratio,
      },
      loras: [],
      mediaRefs: [],
      favorite: false,
      createdAt: new Date().toISOString(),
    };
    store.insertOutput(artifact);
    runner.notifyOutputCreated(artifact);
    sendJson(res, 201, { output: { ...artifact, url: `/api/outputs/${artifact.id}/file` } });
    return true;
  }

  const outputMatch = pathname.match(/^\/api\/outputs\/([^/]+)$/);
  if (method === "PATCH" && outputMatch) {
    const body = (await readJsonBody(req)) as { favorite?: boolean };
    const updated = store.setOutputFavorite(
      safeDecodeParam(outputMatch[1], "outputId"),
      Boolean(body.favorite),
    );
    if (!updated) {
      sendJson(res, 404, { error: "Saída não encontrada." });
      return true;
    }
    runner.notifyOutputUpdated(updated);
    sendJson(res, 200, { output: { ...updated, url: `/api/outputs/${updated.id}/file` } });
    return true;
  }

  if (method === "DELETE" && outputMatch) {
    const deleted = store.deleteOutput(safeDecodeParam(outputMatch[1], "outputId"));
    if (!deleted) {
      sendJson(res, 404, { error: "Saída não encontrada." });
      return true;
    }
    runner.notifyOutputDeleted(deleted.id);
    sendJson(res, 200, { deleted: deleted.id });
    return true;
  }

  return false;
};
