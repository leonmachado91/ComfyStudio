import fs from "node:fs";
import type http from "node:http";
import path from "node:path";

export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

const SECURITY_HEADERS: Record<string, string> = {
  // Do NOT set X-Frame-Options: DENY — the optional ComfyUI plugin embeds Studio in an <iframe>.
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

const ALLOWED_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/bmp",
]);

const ALLOWED_VIDEO_MIMES = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/x-matroska",
]);

const ALLOWED_AUDIO_MIMES = new Set([
  "audio/wav",
  "audio/x-wav",
  "audio/flac",
  "audio/mpeg",
  "audio/mp3",
  "audio/ogg",
  "audio/opus",
  "audio/aac",
  "audio/mp4",
  "audio/x-m4a",
]);

const ALLOWED_IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".bmp"]);
const ALLOWED_MEDIA_EXTS = new Set([
  ...ALLOWED_IMAGE_EXTS,
  ".mp4",
  ".webm",
  ".mov",
  ".mkv",
  ".wav",
  ".flac",
  ".mp3",
  ".ogg",
  ".opus",
  ".aac",
  ".m4a",
]);

const BLOCKED_ACTIVE_MIME_RE = /(svg|html|xml|javascript|ecmascript|css|pdf)/i;

export function applySecurityHeaders(headers: Record<string, string | number> = {}): Record<string, string | number> {
  return { ...SECURITY_HEADERS, ...headers };
}

export function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(
    status,
    applySecurityHeaders({
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": Buffer.byteLength(payload),
      "Cache-Control": "no-store",
    }),
  );
  res.end(payload);
}

export function parseRequestUrl(req: http.IncomingMessage): URL {
  const rawUrl = req.url ?? "/";
  const rawHost = typeof req.headers.host === "string" ? req.headers.host.trim() : "";
  if (rawHost) {
    try {
      return new URL(rawUrl, `http://${rawHost}`);
    } catch {
      // Malformed Host header must never crash the server process.
    }
  }
  try {
    return new URL(rawUrl, "http://127.0.0.1");
  } catch {
    throw new HttpError(400, "URL inválida.");
  }
}

export function safeDecodeParam(raw: string, label = "parâmetro"): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new HttpError(400, `Codificação inválida em ${label}.`);
  }
}

export function sanitizeHeaderFileName(raw: string | string[] | undefined, fallback: string): string {
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  const trimmed = raw.trim();
  try {
    return decodeURIComponent(trimmed);
  } catch {
    throw new HttpError(400, "Header X-File-Name inválido.");
  }
}

export function assertAllowedUploadMime(
  mimeType: string,
  fileName: string,
  scope: "image" | "media",
): string {
  const cleanMime = mimeType.split(";")[0].trim().toLowerCase();
  if (BLOCKED_ACTIVE_MIME_RE.test(cleanMime)) {
    throw new HttpError(415, `Tipo de arquivo não permitido (${cleanMime}).`);
  }
  if (cleanMime === "application/octet-stream" || !cleanMime) {
    const ext = path.extname(fileName).toLowerCase();
    const allowed = scope === "image" ? ALLOWED_IMAGE_EXTS : ALLOWED_MEDIA_EXTS;
    if (ext && !allowed.has(ext)) {
      throw new HttpError(415, `Extensão de arquivo não permitida (${ext}).`);
    }
    return "application/octet-stream";
  }
  if (ALLOWED_IMAGE_MIMES.has(cleanMime)) return cleanMime;
  if (scope === "media" && (ALLOWED_VIDEO_MIMES.has(cleanMime) || ALLOWED_AUDIO_MIMES.has(cleanMime))) {
    return cleanMime;
  }
  throw new HttpError(415, `Tipo de mídia não suportado (${cleanMime}).`);
}

export function mediaServingHeaders(
  mimeType: string,
  extra: Record<string, string | number> = {},
): Record<string, string | number> {
  const cleanMime = mimeType.split(";")[0].trim().toLowerCase();
  const isActiveOrUnsafe = !cleanMime || BLOCKED_ACTIVE_MIME_RE.test(cleanMime);
  const base = applySecurityHeaders({
    "Content-Type": isActiveOrUnsafe ? "application/octet-stream" : mimeType,
    ...(isActiveOrUnsafe
      ? {
          "Content-Disposition": "attachment",
          "Content-Security-Policy": "sandbox; default-src 'none'",
        }
      : {}),
    ...extra,
  });
  return base;
}

export async function readBinaryBody(
  req: http.IncomingMessage,
  maxBytes: number,
  tooLargeMessage = "Payload excede o limite permitido.",
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new HttpError(413, tooLargeMessage);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

export async function readJsonBody(
  req: http.IncomingMessage,
  maxBytes = 2 * 1024 * 1024,
): Promise<unknown> {
  const raw = await readBinaryBody(req, maxBytes);
  const text = raw.toString("utf8");
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "JSON inválido no corpo da requisição.");
  }
}

function pipeFileStream(
  res: http.ServerResponse,
  absPath: string,
  options?: { start: number; end: number },
): void {
  const stream = options ? fs.createReadStream(absPath, options) : fs.createReadStream(absPath);
  stream.on("error", () => {
    if (!res.headersSent) {
      sendJson(res, 404, { error: "Arquivo indisponível." });
    } else if (!res.destroyed) {
      res.destroy();
    }
  });
  res.on("close", () => {
    if (!stream.destroyed) stream.destroy();
  });
  stream.pipe(res);
}

export function sendFileWithRange(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  absPath: string,
  fileSize: number,
  mimeType: string,
  cacheControl: string,
): void {
  const method = req.method ?? "GET";
  const rangeHeader = req.headers.range;
  if (typeof rangeHeader === "string" && rangeHeader.startsWith("bytes=")) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match) {
      res.writeHead(416, applySecurityHeaders({ "Content-Range": `bytes */${fileSize}` }));
      res.end();
      return;
    }
    const rawStart = match[1];
    const rawEnd = match[2];
    let start: number;
    let end: number;
    if (rawStart === "" && rawEnd !== "") {
      const suffix = Number(rawEnd);
      if (!Number.isFinite(suffix) || suffix <= 0) {
        res.writeHead(416, applySecurityHeaders({ "Content-Range": `bytes */${fileSize}` }));
        res.end();
        return;
      }
      start = Math.max(0, fileSize - suffix);
      end = fileSize - 1;
    } else {
      start = rawStart === "" ? 0 : Number(rawStart);
      end = rawEnd === "" ? fileSize - 1 : Number(rawEnd);
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= fileSize || end < start) {
      res.writeHead(416, applySecurityHeaders({ "Content-Range": `bytes */${fileSize}` }));
      res.end();
      return;
    }
    end = Math.min(end, fileSize - 1);
    res.writeHead(
      206,
      mediaServingHeaders(mimeType, {
        "Content-Length": end - start + 1,
        "Content-Range": `bytes ${start}-${end}/${fileSize}`,
        "Accept-Ranges": "bytes",
        "Cache-Control": cacheControl,
      }),
    );
    if (method === "HEAD") {
      res.end();
      return;
    }
    pipeFileStream(res, absPath, { start, end });
    return;
  }

  res.writeHead(
    200,
    mediaServingHeaders(mimeType, {
      "Content-Length": fileSize,
      "Accept-Ranges": "bytes",
      "Cache-Control": cacheControl,
    }),
  );
  if (method === "HEAD") {
    res.end();
    return;
  }
  pipeFileStream(res, absPath);
}

export function sendSimpleFile(
  method: string,
  res: http.ServerResponse,
  absPath: string,
  mimeType: string,
  cacheControl: string,
  extraHeaders: Record<string, string | number> = {},
): void {
  const stat = fs.statSync(absPath);
  res.writeHead(
    200,
    mediaServingHeaders(mimeType, {
      "Content-Length": stat.size,
      "Cache-Control": cacheControl,
      ...extraHeaders,
    }),
  );
  if (method === "HEAD") {
    res.end();
    return;
  }
  pipeFileStream(res, absPath);
}

export function sendStaticFile(
  method: string,
  res: http.ServerResponse,
  absPath: string,
  mimeType: string,
  extraHeaders: Record<string, string | number> = {},
): void {
  const stat = fs.statSync(absPath);
  res.writeHead(
    200,
    applySecurityHeaders({
      "Content-Type": mimeType,
      "Content-Length": stat.size,
      ...extraHeaders,
    }),
  );
  if (method === "HEAD") {
    res.end();
    return;
  }
  pipeFileStream(res, absPath);
}

export function handleRouteError(res: http.ServerResponse, err: unknown): void {
  if (err instanceof HttpError) {
    sendJson(res, err.status, { error: err.message });
    return;
  }
  if (err instanceof URIError) {
    sendJson(res, 400, { error: "URL ou parâmetro com codificação inválida." });
    return;
  }
  if (err instanceof SyntaxError) {
    sendJson(res, 400, { error: "JSON inválido." });
    return;
  }
  const message = err instanceof Error ? err.message : String(err);
  sendJson(res, 500, { error: message });
}
