import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export interface ImageDims {
  width: number;
  height: number;
}

export function extFromMime(mimeType: string, fallbackName = "ref.png"): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes("png")) return ".png";
  if (lower.includes("jpeg") || lower.includes("jpg")) return ".jpg";
  if (lower.includes("webp")) return ".webp";
  if (lower.includes("mp4")) return ".mp4";
  if (lower.includes("webm")) return ".webm";
  if (lower.includes("quicktime") || lower.includes("mov")) return ".mov";
  if (lower.includes("x-matroska") || lower.includes("mkv")) return ".mkv";
  if (lower.includes("wav")) return ".wav";
  if (lower.includes("flac")) return ".flac";
  if (lower.includes("mpeg") || lower.includes("mp3")) return ".mp3";
  if (lower.includes("ogg")) return ".ogg";
  if (lower.includes("opus")) return ".opus";
  if (lower.includes("aac")) return ".aac";
  if (lower.includes("m4a") || lower.includes("mp4a")) return ".m4a";
  const fromName = path.extname(fallbackName).toLowerCase();
  return [
    ".png", ".jpg", ".jpeg", ".webp",
    ".mp4", ".webm", ".mov", ".mkv",
    ".wav", ".flac", ".mp3", ".ogg", ".opus", ".aac", ".m4a",
  ].includes(fromName)
    ? fromName
    : ".png";
}

function readPngDimensions(bytes: Buffer): ImageDims | undefined {
  if (bytes.length < 24) return undefined;
  if (bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) {
    return undefined;
  }
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  return width > 0 && height > 0 ? { width, height } : undefined;
}

function readJpegDimensions(bytes: Buffer): ImageDims | undefined {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined;
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = bytes[offset + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) break;
    const len = bytes.readUInt16BE(offset + 2);
    if (len < 2 || offset + 2 + len > bytes.length) break;
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof && offset + 9 <= bytes.length) {
      const height = bytes.readUInt16BE(offset + 5);
      const width = bytes.readUInt16BE(offset + 7);
      return width > 0 && height > 0 ? { width, height } : undefined;
    }
    offset += 2 + len;
  }
  return undefined;
}

function readWebpDimensions(bytes: Buffer): ImageDims | undefined {
  if (bytes.length < 30) return undefined;
  if (bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WEBP") {
    return undefined;
  }
  const chunk = bytes.toString("ascii", 12, 16);
  if (chunk === "VP8X" && bytes.length >= 30) {
    const width = 1 + bytes.readUIntLE(24, 3);
    const height = 1 + bytes.readUIntLE(27, 3);
    return { width, height };
  }
  if (chunk === "VP8 " && bytes.length >= 30) {
    const width = bytes.readUInt16LE(26) & 0x3fff;
    const height = bytes.readUInt16LE(28) & 0x3fff;
    return width > 0 && height > 0 ? { width, height } : undefined;
  }
  if (chunk === "VP8L" && bytes.length >= 25) {
    const b0 = bytes[21];
    const b1 = bytes[22];
    const b2 = bytes[23];
    const b3 = bytes[24];
    const width = 1 + (((b1 & 0x3f) << 8) | b0);
    const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
    return width > 0 && height > 0 ? { width, height } : undefined;
  }
  return undefined;
}

export function readMp4Dimensions(bytes: Buffer): ImageDims | undefined {
  // Walk ISO BMFF boxes (moov -> trak -> tkhd) to read video display size (16.16 fixed point)
  const walk = (start: number, end: number): ImageDims | undefined => {
    let offset = start;
    while (offset + 8 <= end) {
      let size = bytes.readUInt32BE(offset);
      const type = bytes.toString("ascii", offset + 4, offset + 8);
      let headerSize = 8;
      if (size === 1) {
        if (offset + 16 > end) break;
        const hi = bytes.readUInt32BE(offset + 8);
        const lo = bytes.readUInt32BE(offset + 12);
        size = hi * 0x100000000 + lo;
        headerSize = 16;
      } else if (size === 0) {
        size = end - offset;
      }
      if (size < headerSize || offset + size > end) break;
      const boxStart = offset + headerSize;
      const boxEnd = offset + size;
      if (type === "moov" || type === "trak") {
        const found = walk(boxStart, boxEnd);
        if (found) return found;
      } else if (type === "tkhd" && boxEnd - boxStart >= 84) {
        const version = bytes[boxStart];
        const wOffset = version === 1 ? boxStart + 88 : boxStart + 76;
        if (wOffset + 8 <= boxEnd) {
          const width = Math.round(bytes.readUInt32BE(wOffset) / 65536);
          const height = Math.round(bytes.readUInt32BE(wOffset + 4) / 65536);
          if (width > 0 && height > 0) return { width, height };
        }
      }
      offset = boxEnd;
    }
    return undefined;
  };
  return walk(0, bytes.length);
}

export function readImageDimensions(bytes: Buffer, mimeType?: string): ImageDims | undefined {
  const lower = (mimeType ?? "").toLowerCase();
  if (lower.includes("mp4") || lower.includes("quicktime")) return readMp4Dimensions(bytes);
  if (lower.includes("png")) return readPngDimensions(bytes);
  if (lower.includes("jpeg") || lower.includes("jpg")) return readJpegDimensions(bytes);
  if (lower.includes("webp")) return readWebpDimensions(bytes);
  return (
    readPngDimensions(bytes) ??
    readJpegDimensions(bytes) ??
    readWebpDimensions(bytes) ??
    readMp4Dimensions(bytes)
  );
}

export function computeTargetDimensions(
  width: number,
  height: number,
  options: { maxMp?: number; maxSide?: number; alignMultiple?: number },
): { width: number; height: number; needsResize: boolean } {
  const maxMp = options.maxMp ?? 0;
  const maxSide = options.maxSide ?? 0;
  const align = options.alignMultiple && options.alignMultiple > 1 ? Math.round(options.alignMultiple) : 0;
  const pixels = width * height;
  const maxPixels = maxMp > 0 ? maxMp * 1_000_000 : Infinity;

  let scale = 1;
  if (maxPixels < Infinity && pixels > maxPixels * 1.05) {
    scale = Math.min(scale, Math.sqrt(maxPixels / pixels));
  }
  if (maxSide > 0 && Math.max(width, height) > maxSide) {
    scale = Math.min(scale, maxSide / Math.max(width, height));
  }

  let nextW = width;
  let nextH = height;
  if (scale < 0.995) {
    nextW = Math.max(align || 64, Math.round(width * scale));
    nextH = Math.max(align || 64, Math.round(height * scale));
  }
  if (align > 0) {
    nextW = Math.max(align, Math.floor(nextW / align) * align);
    nextH = Math.max(align, Math.floor(nextH / align) * align);
  }
  const needsResize = nextW !== width || nextH !== height;
  return { width: nextW, height: nextH, needsResize };
}

export function toPythonPath(filePath: string, pythonExe: string): string {
  if (process.platform !== "win32" && pythonExe.toLowerCase().endsWith(".exe")) {
    const match = filePath.match(/^\/mnt\/([a-zA-Z])\/(.*)$/);
    if (match) {
      return `${match[1].toUpperCase()}:\\${match[2].replaceAll("/", "\\")}`;
    }
    if (filePath.startsWith("/")) {
      const distro = process.env.WSL_DISTRO_NAME || "Ubuntu";
      return `\\\\wsl.localhost\\${distro}${filePath.replaceAll("/", "\\")}`;
    }
  }
  return filePath;
}

const RESIZE_PY = `
import sys, os
from PIL import Image, ImageOps
src, dst, max_mp, max_side, align = sys.argv[1], sys.argv[2], float(sys.argv[3]), int(sys.argv[4]), int(sys.argv[5])
with Image.open(src) as im:
    im = ImageOps.exif_transpose(im)
    w, h = im.size
    scale = 1.0
    if max_mp > 0 and (w * h) > (max_mp * 1_000_000 * 1.05):
        scale = min(scale, ((max_mp * 1_000_000) / (w * h)) ** 0.5)
    if max_side > 0 and max(w, h) > max_side:
        scale = min(scale, max_side / max(w, h))
    nw, nh = w, h
    if scale < 0.995:
        nw, nh = max(align or 64, round(w * scale)), max(align or 64, round(h * scale))
    if align > 1:
        nw = max(align, (nw // align) * align)
        nh = max(align, (nh // align) * align)
    if (nw, nh) != (w, h):
        im = im.resize((nw, nh), Image.Resampling.LANCZOS)
    has_alpha = im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info)
    tmp = dst + ".tmp"
    if has_alpha:
        im.save(tmp, format="PNG", optimize=True)
    else:
        if im.mode != "RGB":
            im = im.convert("RGB")
        im.save(tmp, format="JPEG", quality=92, optimize=True)
    os.replace(tmp, dst)
    print(f"{im.size[0]}x{im.size[1]}")
`.trim();

export interface PreparedImage {
  path: string;
  fileName: string;
  mimeType: string;
  width?: number;
  height?: number;
  resized: boolean;
}

export async function ensureResizedVariant(options: {
  sourcePath: string;
  cacheDir: string;
  uploadId: string;
  originalFileName: string;
  originalMimeType: string;
  width?: number;
  height?: number;
  maxMp: number;
  maxSide?: number;
  alignMultiple?: number;
  pythonExe: string;
}): Promise<PreparedImage> {
  const maxMp = Number.isFinite(options.maxMp) && options.maxMp > 0 ? options.maxMp : 0;
  const align = options.alignMultiple && options.alignMultiple > 1 ? Math.round(options.alignMultiple) : 0;
  const maxSide = options.maxSide ?? (maxMp > 0 ? Math.max(1024, Math.round(Math.sqrt(maxMp * 1_000_000) * 1.5)) : 0);

  if (maxMp <= 0 && (!options.maxSide || options.maxSide <= 0) && align <= 0) {
    return {
      path: options.sourcePath,
      fileName: options.originalFileName,
      mimeType: options.originalMimeType,
      width: options.width,
      height: options.height,
      resized: false,
    };
  }

  if (options.width && options.height) {
    const plan = computeTargetDimensions(options.width, options.height, { maxMp, maxSide, alignMultiple: align });
    if (!plan.needsResize) {
      return {
        path: options.sourcePath,
        fileName: options.originalFileName,
        mimeType: options.originalMimeType,
        width: options.width,
        height: options.height,
        resized: false,
      };
    }
  }

  fs.mkdirSync(options.cacheDir, { recursive: true });
  const keepPng = options.originalMimeType.toLowerCase().includes("png");
  const outExt = keepPng ? ".png" : ".jpg";
  const alignTag = align > 0 ? `_a${align}` : "";
  const tag = `${maxMp > 0 ? `${maxMp.toFixed(2).replace(/\.?0+$/, "")}mp` : "orig"}_${maxSide}px${alignTag}`;
  const cacheName = `${options.uploadId}_${tag}${outExt}`;
  const cachePath = path.join(options.cacheDir, cacheName);

  if (fs.existsSync(cachePath)) {
    const bytes = fs.readFileSync(cachePath);
    const dims = readImageDimensions(bytes);
    return {
      path: cachePath,
      fileName: cacheName,
      mimeType: keepPng ? "image/png" : "image/jpeg",
      width: dims?.width,
      height: dims?.height,
      resized: true,
    };
  }

  const pySrc = toPythonPath(options.sourcePath, options.pythonExe);
  const pyDst = toPythonPath(cachePath, options.pythonExe);

  const dimsText = await new Promise<string>((resolve, reject) => {
    const child = spawn(
      options.pythonExe,
      ["-c", RESIZE_PY, pySrc, pyDst, String(maxMp), String(maxSide), String(align)],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => { stdout += String(d); });
    child.stderr.on("data", (d) => { stderr += String(d); });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0 && fs.existsSync(cachePath)) {
        resolve(stdout.trim());
      } else {
        reject(new Error(`Falha ao redimensionar referência (exit ${code}): ${stderr.slice(0, 240)}`));
      }
    });
  });

  const match = dimsText.match(/(\d+)x(\d+)/);
  const actualBytes = fs.readFileSync(cachePath);
  const isActuallyPng = actualBytes[0] === 0x89 && actualBytes[1] === 0x50;
  return {
    path: cachePath,
    fileName: cacheName,
    mimeType: isActuallyPng ? "image/png" : "image/jpeg",
    width: match ? Number(match[1]) : undefined,
    height: match ? Number(match[2]) : undefined,
    resized: true,
  };
}

const POSTER_PY = `
import sys, os, av
from PIL import Image
src, dst, max_side = sys.argv[1], sys.argv[2], int(sys.argv[3])
with av.open(src) as container:
    stream = container.streams.video[0]
    frame = None
    for idx, f in enumerate(container.decode(stream)):
        frame = f
        if idx >= 1:
            break
    if frame is None:
        raise RuntimeError("No video frame found")
    im = frame.to_image()
    if im.mode != "RGB":
        im = im.convert("RGB")
    w, h = im.size
    if max_side > 0 and max(w, h) > max_side:
        scale = max_side / max(w, h)
        im = im.resize((max(1, round(w * scale)), max(1, round(h * scale))), Image.Resampling.LANCZOS)
    tmp = dst + ".tmp"
    im.save(tmp, format="JPEG", quality=84, optimize=True)
    os.replace(tmp, dst)
`.trim();

const posterInflight = new Map<string, Promise<string>>();

export async function ensureVideoPoster(options: {
  sourcePath: string;
  cacheDir: string;
  key: string;
  pythonExe: string;
  maxSide?: number;
}): Promise<string> {
  const posterDir = path.join(options.cacheDir, "posters");
  fs.mkdirSync(posterDir, { recursive: true });
  const safeKey = options.key.replace(/[^a-zA-Z0-9_-]/g, "_");
  const posterPath = path.join(posterDir, `${safeKey}.jpg`);
  if (fs.existsSync(posterPath) && fs.statSync(posterPath).size > 0) {
    return posterPath;
  }
  const existing = posterInflight.get(posterPath);
  if (existing) return existing;

  const task = new Promise<string>((resolve, reject) => {
    const pySrc = toPythonPath(options.sourcePath, options.pythonExe);
    const pyDst = toPythonPath(posterPath, options.pythonExe);
    const child = spawn(
      options.pythonExe,
      ["-c", POSTER_PY, pySrc, pyDst, String(options.maxSide ?? 560)],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let stderr = "";
    child.stderr.on("data", (d) => { stderr += String(d); });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0 && fs.existsSync(posterPath)) {
        resolve(posterPath);
      } else {
        reject(new Error(`Falha ao gerar poster (exit ${code}): ${stderr.slice(0, 200)}`));
      }
    });
  }).finally(() => {
    posterInflight.delete(posterPath);
  });
  posterInflight.set(posterPath, task);
  return task;
}
