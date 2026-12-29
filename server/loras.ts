import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ComfyClient } from "./comfy-client.ts";
import { guessMime } from "./comfy-client.ts";
import { discoverHfLoraBySha256, fetchHfModelDetail, parseHfUrlOrRepo, type HfModelDetail, type HfRepoFile } from "./huggingface.ts";
import type { LoraCatalogItem, LoraCategory, LoraSampleMedia } from "./types.ts";

export interface LocalLoraUpdate {
  label?: string;
  description?: string;
  trainedWords?: string[];
  baseModel?: string;
  baseFamily?: string;
  category?: LoraCategory;
  catalogHidden?: boolean;
  recommendedWeight?: number | null;
  notes?: string;
  civitaiUrl?: string | null;
  hfUrl?: string | null;
}

export interface CivitaiSearchParams {
  query?: string;
  tag?: string;
  baseModels?: string[];
  types?: string[];
  sort?: string;
  period?: string;
  nsfw?: boolean;
  limit?: number;
  cursor?: string;
  page?: number;
  apiKey?: string;
}

export interface CivitaiVersionSummary {
  id: number;
  name: string;
  baseModel: string;
  publishedAt?: string;
  descriptionHtml?: string;
  trainedWords: string[];
  fileSizeKB: number;
  fileName: string;
  downloadUrl: string;
  images: LoraSampleMedia[];
}

export interface CivitaiModelSummary {
  id: number;
  name: string;
  type: string;
  creator: string;
  description: string;
  descriptionHtml?: string;
  downloads: number;
  thumbsUpCount: number;
  commentCount: number;
  rating?: number;
  nsfw: boolean;
  tags: string[];
  baseModel: string;
  previewUrl: string | null;
  versions: CivitaiVersionSummary[];
}

export interface DownloadTask {
  id: string;
  modelId?: number;
  versionId?: number;
  fileName: string;
  targetPath: string;
  replaceRelativeName?: string;
  totalBytes: number;
  receivedBytes: number;
  progress: number;
  status: "downloading" | "succeeded" | "failed" | "cancelled";
  error?: string;
  startedAt: string;
  finishedAt?: string;
}

const CATEGORY_DIR_MAP: Record<LoraCategory, string> = {
  style: "styles",
  concept: "concepts",
  utility: "utility",
  motion: "motion",
  technical: "technical",
};

const DIR_CATEGORY_MAP: Record<string, LoraCategory> = {
  styles: "style",
  style: "style",
  concepts: "concept",
  concept: "concept",
  utility: "utility",
  utilities: "utility",
  motion: "motion",
  technical: "technical",
  tech: "technical",
};

const PREVIEW_EXTS = [
  ".preview.png",
  ".preview.jpg",
  ".preview.jpeg",
  ".preview.webp",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
];

function decodeEntities(text: string): string {
  return text
    .replaceAll("&nbsp;", " ")
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCodePoint(parseInt(h, 16)));
}

function stripHtml(html: string): string {
  return decodeEntities(html.replace(/<[^>]+>/g, " "))
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*{1,2}([^*]+)\*{1,2}/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeBaseFamily(raw: string | undefined | null): string {
  const x = (raw ?? "").toLowerCase().trim();
  if (!x) return "misc";
  if (x.includes("minimax") || /\bh3\b/.test(x) || x.includes("minimax-h3")) return "minimax-h3";
  if (x.includes("krea")) return "krea2";
  if (x.includes("ideogram")) return "ideogram-4.6";
  if (x.includes("qwen")) return "qwen-image-2.1";
  if (x.includes("flux.3") || x.includes("flux3") || x.includes("klein")) return "flux3";
  return x.replace(/[^a-z0-9.-]+/g, "-").replace(/^-+|-+$/g, "") || "misc";
}

function normalizeExactBase(raw: string | undefined | null): string {
  const x = (raw ?? "").toLowerCase().trim();
  if (!x) return "";
  if (x.includes("minimax") || /\bh3\b/.test(x)) {
    return x.includes("image") ? "minimax-h3-image" : "minimax-h3";
  }
  return normalizeBaseFamily(raw);
}

export function categoryFolderName(category: LoraCategory): string {
  return CATEGORY_DIR_MAP[category] ?? "styles";
}

export function inferCategoryFromPath(relPath: string): LoraCategory | undefined {
  const parts = relPath.replaceAll("\\", "/").toLowerCase().split("/");
  for (const part of parts) {
    if (DIR_CATEGORY_MAP[part]) return DIR_CATEGORY_MAP[part];
  }
  return undefined;
}

export function inferBaseFamilyFromPath(relPath: string): string | undefined {
  const parts = relPath.replaceAll("\\", "/").split("/").filter(Boolean);
  if (parts.length >= 2) return normalizeBaseFamily(parts[0]);
  return undefined;
}

export function resolveSafeLoraPath(lorasDir: string, relativeName: string): string | null {
  const normalized = relativeName.replaceAll("\\", "/").replace(/^\/+/, "");
  if (!normalized || normalized.includes("\0")) return null;
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p === ".." || p === ".")) return null;
  const base = path.resolve(lorasDir);
  const full = path.resolve(base, ...parts);
  if (!full.startsWith(base + path.sep)) return null;
  return full;
}

function sidecarPathsFor(fullLoraPath: string): { canonical: string; legacyJson: string } {
  return {
    canonical: fullLoraPath.replace(/\.[^.]+$/, ".metadata.json"),
    legacyJson: fullLoraPath.replace(/\.[^.]+$/, ".json"),
  };
}

export function readLocalLoraMetadataSidecar(fullLoraPath: string): Record<string, unknown> {
  const { canonical, legacyJson } = sidecarPathsFor(fullLoraPath);
  for (const candidate of [canonical, legacyJson]) {
    if (!fs.existsSync(candidate)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(candidate, "utf8")) as Record<string, unknown>;
      if (parsed && typeof parsed === "object") return parsed;
    } catch {
      // try fallback
    }
  }
  return {};
}

function writeCanonicalSidecar(fullLoraPath: string, payload: Record<string, unknown>): void {
  const { canonical } = sidecarPathsFor(fullLoraPath);
  fs.mkdirSync(path.dirname(canonical), { recursive: true });
  fs.writeFileSync(canonical, JSON.stringify(payload, null, 2), "utf8");
}

export function findLocalPreviewFile(fullLoraPath: string): string | null {
  const baseNoExt = fullLoraPath.replace(/\.[^.]+$/, "");
  for (const ext of PREVIEW_EXTS) {
    const cand = `${baseNoExt}${ext}`;
    if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand;
  }
  return null;
}

export function readLocalLoraPreview(
  lorasDir: string,
  relativeName: string,
): { bytes: Buffer; mimeType: string } | null {
  const full = resolveSafeLoraPath(lorasDir, relativeName);
  if (!full) return null;
  const previewPath = findLocalPreviewFile(full);
  if (!previewPath) return null;
  return {
    bytes: fs.readFileSync(previewPath),
    mimeType: guessMime(previewPath),
  };
}

export function saveFavoritePreviewCopy(
  lorasDir: string,
  relativeName: string,
  favCacheDir: string,
  favoriteId: string,
): string | null {
  const full = resolveSafeLoraPath(lorasDir, relativeName);
  if (!full) return null;
  const previewPath = findLocalPreviewFile(full);
  if (!previewPath) return null;
  fs.mkdirSync(favCacheDir, { recursive: true });
  const ext = path.extname(previewPath).toLowerCase() || ".jpg";
  const safeId = favoriteId.replace(/[^a-zA-Z0-9._-]+/g, "_");
  const fileName = `${safeId}${ext}`;
  fs.copyFileSync(previewPath, path.join(favCacheDir, fileName));
  return fileName;
}

export function deleteFavoritePreviewCopy(favCacheDir: string, cachedFileName: string | null | undefined): void {
  if (!cachedFileName) return;
  const base = path.resolve(favCacheDir);
  const full = path.resolve(base, path.basename(cachedFileName));
  if (full.startsWith(base + path.sep) && fs.existsSync(full)) {
    try {
      fs.unlinkSync(full);
    } catch {
      // ignore missing/locked preview file
    }
  }
}

function addManualFields(existing: unknown, additions: string[]): string[] {
  const set = new Set<string>(
    Array.isArray(existing) ? existing.filter((x): x is string => typeof x === "string") : [],
  );
  for (const item of additions) set.add(item);
  return Array.from(set);
}

export function updateLocalLoraSidecar(
  lorasDir: string,
  relativeName: string,
  patch: LocalLoraUpdate,
): Record<string, unknown> {
  const fullPath = resolveSafeLoraPath(lorasDir, relativeName);
  if (!fullPath) {
    throw new Error("Caminho de LoRA inválido.");
  }
  const current = readLocalLoraMetadataSidecar(fullPath);
  const next: Record<string, unknown> = { ...current };
  const touched: string[] = [];

  if (patch.label !== undefined) {
    next.model_name = patch.label.trim();
    touched.push("model_name");
  }
  if (patch.description !== undefined) {
    next.description = patch.description.trim();
    touched.push("description");
  }
  if (patch.trainedWords !== undefined) {
    next.trained_words = patch.trainedWords;
    touched.push("trained_words");
  }
  if (patch.baseModel !== undefined) {
    next.base_model = patch.baseModel.trim();
    touched.push("base_model");
  }
  if (patch.baseFamily !== undefined) {
    next.base_family = normalizeBaseFamily(patch.baseFamily);
    touched.push("base_family");
  }
  if (patch.category !== undefined) {
    next.category = patch.category;
    if (patch.catalogHidden === undefined) {
      next.catalog_hidden = patch.category === "technical";
    }
    touched.push("category");
  }
  if (patch.catalogHidden !== undefined) {
    next.catalog_hidden = Boolean(patch.catalogHidden);
    touched.push("catalog_hidden");
  }
  if (patch.recommendedWeight !== undefined) {
    next.recommended_weight =
      patch.recommendedWeight === null || !Number.isFinite(patch.recommendedWeight)
        ? null
        : Number(patch.recommendedWeight);
    touched.push("recommended_weight");
  }
  if (patch.notes !== undefined) {
    next.notes = patch.notes;
    touched.push("notes");
  }
  if (patch.civitaiUrl !== undefined) {
    const civit = { ...((next.civitai as Record<string, unknown> | undefined) ?? {}) };
    civit.url = patch.civitaiUrl?.trim() || null;
    next.civitai = civit;
    touched.push("civitai_url");
  }
  if (patch.hfUrl !== undefined) {
    const rawHf = patch.hfUrl?.trim() ?? "";
    const existingHf = (next.huggingface as Record<string, unknown> | undefined) ?? {};
    if (!rawHf) {
      delete next.huggingface;
    } else {
      const parsed = parseHfUrlOrRepo(rawHf);
      if (parsed) {
        next.huggingface = {
          ...existingHf,
          repo_id: parsed.repoId,
          filename: parsed.filename ?? existingHf.filename ?? null,
          revision: parsed.revision ?? existingHf.revision ?? "main",
          url: `https://huggingface.co/${parsed.repoId}`,
        };
        if (!next.civitai || !(next.civitai as Record<string, unknown>).modelId) {
          next.source = "huggingface";
        }
      }
    }
    touched.push("hf_url");
  }

  next.manual_fields = addManualFields(current.manual_fields, touched);
  if (!next.source) next.source = "manual";
  writeCanonicalSidecar(fullPath, next);
  return next;
}

export function deleteLocalLora(lorasDir: string, relativeName: string): void {
  const fullPath = resolveSafeLoraPath(lorasDir, relativeName);
  if (!fullPath) {
    throw new Error("Caminho de LoRA inválido.");
  }
  if (!fs.existsSync(fullPath)) {
    throw new Error("Arquivo LoRA não encontrado.");
  }
  fs.unlinkSync(fullPath);
  const baseNoExt = fullPath.replace(/\.[^.]+$/, "");
  for (const ext of [".metadata.json", ".json", ".civitai.info", ...PREVIEW_EXTS]) {
    const candidate = `${baseNoExt}${ext}`;
    if (fs.existsSync(candidate)) {
      fs.unlinkSync(candidate);
    }
  }
  const rgthree = `${fullPath}.rgthree-info.json`;
  if (fs.existsSync(rgthree)) fs.unlinkSync(rgthree);
}

function sameCivitaiBase(a: string | undefined, b: string | undefined): boolean {
  const na = normalizeExactBase(a);
  const nb = normalizeExactBase(b);
  if (na && nb && na !== "misc" && nb !== "misc") return na === nb;
  return (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();
}

function pickLatestCompatibleVersion(
  versions: Array<Record<string, unknown>>,
  currentVersionId: number | null,
  currentBaseModel: string | undefined,
): {
  latest: Record<string, unknown> | null;
  updateAvailable: boolean;
} {
  if (versions.length === 0) return { latest: null, updateAvailable: false };
  const current = currentVersionId ? versions.find((v) => Number(v.id) === currentVersionId) : undefined;
  const refBase = (typeof current?.baseModel === "string" && current.baseModel) || currentBaseModel || "";
  const compatible = refBase
    ? versions.filter((v) => sameCivitaiBase(typeof v.baseModel === "string" ? v.baseModel : "", refBase))
    : versions;
  const pool = compatible.length > 0 ? compatible : versions;

  const sorted = [...pool].sort((a, b) => {
    const ta = Date.parse(String(a.publishedAt ?? a.createdAt ?? "")) || 0;
    const tb = Date.parse(String(b.publishedAt ?? b.createdAt ?? "")) || 0;
    return tb - ta;
  });
  const latest = sorted[0] ?? null;
  if (!latest || !currentVersionId) return { latest, updateAvailable: false };

  const latestId = Number(latest.id ?? 0);
  if (!latestId || latestId === currentVersionId) {
    return { latest, updateAvailable: false };
  }

  const latName = String(latest.name ?? "").toLowerCase();
  const curName = String(current?.name ?? "").toLowerCase();
  if (latName.includes("checkpoint") && !curName.includes("checkpoint")) {
    return { latest, updateAvailable: false };
  }
  if (latName.includes("face motion") && curName.includes("swap")) {
    return { latest, updateAvailable: false };
  }
  if (latName.includes("opinionated") && !curName.includes("opinionated")) {
    return { latest, updateAvailable: false };
  }

  // Require timestamps and at least 6h gap to avoid multi-LoRA collection siblings
  const curPub = Date.parse(String(current?.publishedAt ?? current?.createdAt ?? "")) || 0;
  const latPub = Date.parse(String(latest.publishedAt ?? latest.createdAt ?? "")) || 0;
  if (!curPub || !latPub || latPub - curPub <= 6 * 3600 * 1000) {
    return { latest, updateAvailable: false };
  }

  // Guard against epoch regression (e.g. Epoch 10 -> Epoch 5)
  const cm = curName.match(/epoch[_\s-]*(\d+)/i);
  const lm = latName.match(/epoch[_\s-]*(\d+)/i);
  if (cm && lm && Number(lm[1]) < Number(cm[1])) {
    return { latest, updateAvailable: false };
  }

  return { latest, updateAvailable: true };
}

function buildCatalogItemFromDisk(
  _lorasDir: string,
  relName: string,
  fullPath: string,
  comfyOverlay?: LoraCatalogItem,
): LoraCatalogItem {
  const sidecar = readLocalLoraMetadataSidecar(fullPath);
  const civit = (sidecar.civitai && typeof sidecar.civitai === "object" ? sidecar.civitai : {}) as Record<
    string,
    unknown
  >;
  const hf = (
    sidecar.huggingface && typeof sidecar.huggingface === "object" ? sidecar.huggingface : {}
  ) as Record<string, unknown>;
  const hfRepo = typeof hf.repo_id === "string" && hf.repo_id ? hf.repo_id : null;
  const hfFilename = typeof hf.filename === "string" && hf.filename ? hf.filename : null;
  const hfRevision = typeof hf.revision === "string" && hf.revision ? hf.revision : null;
  const hfLatestSha256 = typeof hf.latest_sha256 === "string" ? hf.latest_sha256 : null;
  const hfUpdateAvailable = Boolean(hf.update_available);
  const hfUrl =
    (typeof hf.url === "string" && hf.url) ||
    (hfRepo ? `https://huggingface.co/${hfRepo}` : null);
  const stat = fs.existsSync(fullPath) ? fs.statSync(fullPath) : null;
  const previewPath = findLocalPreviewFile(fullPath);
  const hasPreview = Boolean(previewPath) || Boolean(comfyOverlay?.hasPreview);

  const inferredCategory = inferCategoryFromPath(relName);
  const rawCategory = typeof sidecar.category === "string" ? (sidecar.category as LoraCategory) : undefined;
  const category: LoraCategory = rawCategory ?? inferredCategory ?? "style";
  const catalogHidden =
    typeof sidecar.catalog_hidden === "boolean" ? sidecar.catalog_hidden : category === "technical";

  const baseFamily =
    (typeof sidecar.base_family === "string" && sidecar.base_family) ||
    inferBaseFamilyFromPath(relName) ||
    normalizeBaseFamily(typeof sidecar.base_model === "string" ? sidecar.base_model : comfyOverlay?.baseModel);

  const rawTrained = sidecar.trained_words ?? sidecar.trainedWords ?? civit.trainedWords ?? comfyOverlay?.trainedWords;
  const trainedWords = Array.isArray(rawTrained)
    ? rawTrained.filter((x): x is string => typeof x === "string")
    : [];

  const sampleMediaRaw = Array.isArray(sidecar.sample_media)
    ? (sidecar.sample_media as Array<Record<string, unknown>>)
    : Array.isArray(civit.images)
      ? (civit.images as Array<Record<string, unknown>>)
      : [];
  const sampleMedia: LoraSampleMedia[] = sampleMediaRaw
    .filter((im) => typeof im?.url === "string" && im.url)
    .map((im) => ({
      url: String(im.url),
      width: typeof im.width === "number" ? im.width : undefined,
      height: typeof im.height === "number" ? im.height : undefined,
      type:
        im.type === "video" || /\.(mp4|webm)(\?|$)/i.test(String(im.url))
          ? ("video" as const)
          : ("image" as const),
      nsfw: Boolean(im.nsfw || (typeof im.nsfwLevel === "number" && im.nsfwLevel > 2)),
      meta: im.meta && typeof im.meta === "object" ? (im.meta as Record<string, unknown>) : null,
    }));

  const sampleUrls = Array.isArray(sidecar.sample_urls)
    ? sidecar.sample_urls.filter((x): x is string => typeof x === "string")
    : sampleMedia.filter((m) => m.type !== "video").map((m) => m.url);

  const modelId = typeof civit.modelId === "number" ? civit.modelId : comfyOverlay?.modelId ?? null;
  const versionId = typeof civit.id === "number" ? civit.id : comfyOverlay?.versionId ?? null;
  const latestVersionId = typeof civit.latestVersionId === "number" ? civit.latestVersionId : null;

  let updateAvailable = Boolean(civit.updateAvailable) || hfUpdateAvailable;
  if (
    Boolean(civit.updateAvailable) &&
    !hfUpdateAvailable &&
    typeof civit.publishedAt === "string" &&
    typeof civit.latestPublishedAt === "string"
  ) {
    const curT = Date.parse(civit.publishedAt) || 0;
    const latT = Date.parse(civit.latestPublishedAt) || 0;
    if (curT > 0 && latT > 0 && latT - curT <= 6 * 3600 * 1000) updateAvailable = false;
  }

  const descriptionHtml =
    (typeof sidecar.description_html === "string" && sidecar.description_html) ||
    (typeof sidecar.modelDescription === "string" && sidecar.modelDescription) ||
    "";
  const rawDesc =
    (typeof sidecar.description === "string" && sidecar.description ? stripHtml(sidecar.description) : "") ||
    (descriptionHtml ? stripHtml(descriptionHtml) : "") ||
    comfyOverlay?.description ||
    "";

  const fileName = path.basename(relName);
  const label =
    (typeof sidecar.model_name === "string" && sidecar.model_name.trim()) ||
    comfyOverlay?.label ||
    fileName.replace(/\.[^.]+$/, "");

  const sourceRaw = sidecar.source;
  const source: "civitai" | "huggingface" | "manual" =
    sourceRaw === "civitai" || sourceRaw === "huggingface" || sourceRaw === "manual"
      ? sourceRaw
      : modelId
        ? "civitai"
        : hfRepo
          ? "huggingface"
          : "manual";

  const relNormalized = relName.replaceAll("/", "\\");
  return {
    name: relNormalized,
    fileName,
    fileSizeBytes: stat?.size,
    hasPreview,
    label,
    baseModel:
      (typeof sidecar.base_model === "string" && sidecar.base_model) ||
      (typeof civit.baseModel === "string" && civit.baseModel) ||
      comfyOverlay?.baseModel,
    baseFamily,
    category,
    catalogHidden,
    source,
    modelType: typeof sidecar.model_type === "string" ? sidecar.model_type : undefined,
    description: rawDesc,
    descriptionHtml: descriptionHtml || undefined,
    trainedWords,
    recommendedWeight: typeof sidecar.recommended_weight === "number" ? sidecar.recommended_weight : null,
    notes: typeof sidecar.notes === "string" ? sidecar.notes : "",
    manualFields: Array.isArray(sidecar.manual_fields)
      ? sidecar.manual_fields.filter((x): x is string => typeof x === "string")
      : [],
    sha256: typeof sidecar.sha256 === "string" ? sidecar.sha256 : undefined,
    creator:
      (typeof civit.creator === "string" && civit.creator) ||
      (typeof hf.author === "string" && hf.author) ||
      undefined,
    downloads:
      typeof civit.downloads === "number"
        ? civit.downloads
        : typeof hf.downloads === "number"
          ? hf.downloads
          : undefined,
    thumbsUpCount:
      typeof civit.thumbsUpCount === "number"
        ? civit.thumbsUpCount
        : typeof hf.likes === "number"
          ? hf.likes
          : undefined,
    commentCount: typeof civit.commentCount === "number" ? civit.commentCount : undefined,
    rating: typeof civit.rating === "number" && civit.rating > 0 ? civit.rating : undefined,
    nsfw: typeof civit.nsfw === "boolean" ? civit.nsfw : undefined,
    tags: Array.isArray(civit.tags)
      ? civit.tags.filter((x): x is string => typeof x === "string")
      : Array.isArray(hf.tags)
        ? hf.tags.filter((x): x is string => typeof x === "string")
        : [],
    sampleUrls,
    sampleMedia,
    modelId,
    versionId,
    versionName:
      (typeof civit.name === "string" && civit.name) ||
      (hfRevision ? hfRevision.slice(0, 8) : null),
    versionPublishedAt: typeof civit.publishedAt === "string" ? civit.publishedAt : null,
    latestVersionId,
    latestVersionName:
      (typeof civit.latestVersionName === "string" && civit.latestVersionName) ||
      (hfLatestSha256 ? hfLatestSha256.slice(0, 8) : null),
    latestPublishedAt: typeof civit.latestPublishedAt === "string" ? civit.latestPublishedAt : null,
    latestDownloadUrl:
      (typeof civit.latestDownloadUrl === "string" && civit.latestDownloadUrl) ||
      (typeof hf.latest_download_url === "string" ? hf.latest_download_url : null),
    latestFileName:
      (typeof civit.latestFileName === "string" && civit.latestFileName) ||
      (typeof hf.filename === "string" ? path.basename(hf.filename) : null),
    updateAvailable,
    lastCheckedAt:
      (typeof civit.lastCheckedAt === "string" && civit.lastCheckedAt) ||
      (typeof hf.last_checked_at === "string" ? hf.last_checked_at : null),
    civitaiUrl:
      (typeof civit.url === "string" && civit.url) ||
      (modelId && versionId ? `https://civitai.com/models/${modelId}?modelVersionId=${versionId}` : null) ||
      comfyOverlay?.civitaiUrl ||
      null,
    hfRepo,
    hfFilename,
    hfRevision,
    hfUrl,
    hfLatestSha256,
    previewUrl: hasPreview
      ? `/api/loras/preview?name=${encodeURIComponent(relNormalized)}`
      : sampleUrls[0] ?? null,
  };
}

function walkSafetensors(dir: string, root: string, out: string[]): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSafetensors(full, root, out);
    } else if (entry.isFile() && /\.(safetensors|pt|ckpt)$/i.test(entry.name)) {
      out.push(path.relative(root, full).replaceAll("/", "\\"));
    }
  }
}

export function listLocalLoraCatalog(
  lorasDir: string,
  options: { includeTechnical?: boolean } = {},
): LoraCatalogItem[] {
  const files: string[] = [];
  walkSafetensors(lorasDir, lorasDir, files);
  const items = files
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }))
    .map((rel) => {
      const full = resolveSafeLoraPath(lorasDir, rel)!;
      return buildCatalogItemFromDisk(lorasDir, rel, full);
    });
  if (options.includeTechnical) return items;
  return items.filter((item) => !item.catalogHidden && item.category !== "technical");
}

export async function mergeLocalLoras(
  comfy: ComfyClient,
  lorasDir: string,
  options: { includeTechnical?: boolean } = {},
): Promise<LoraCatalogItem[]> {
  let comfyByName = new Map<string, LoraCatalogItem>();
  try {
    const comfyList = await comfy.listLoraCatalog();
    comfyByName = new Map(comfyList.map((i) => [i.name.replaceAll("/", "\\").toLowerCase(), i]));
  } catch {
    // ComfyUI offline — direct filesystem scan still works cleanly
  }

  const diskFiles: string[] = [];
  walkSafetensors(lorasDir, lorasDir, diskFiles);

  if (diskFiles.length > 0) {
    const items = diskFiles
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }))
      .map((rel) => {
        const full = resolveSafeLoraPath(lorasDir, rel)!;
        const overlay = comfyByName.get(rel.toLowerCase());
        return buildCatalogItemFromDisk(lorasDir, rel, full, overlay);
      });
    return options.includeTechnical
      ? items
      : items.filter((item) => !item.catalogHidden && item.category !== "technical");
  }

  const fallback = Array.from(comfyByName.values()).map((item) => ({
    ...item,
    category: inferCategoryFromPath(item.name) ?? ("style" as LoraCategory),
    baseFamily: inferBaseFamilyFromPath(item.name) ?? normalizeBaseFamily(item.baseModel),
    catalogHidden: inferCategoryFromPath(item.name) === "technical",
  }));
  return options.includeTechnical
    ? fallback
    : fallback.filter((item) => !item.catalogHidden && item.category !== "technical");
}

export function moveLocalLora(
  lorasDir: string,
  relativeName: string,
  baseFamily: string,
  category: LoraCategory,
): LoraCatalogItem {
  const srcFull = resolveSafeLoraPath(lorasDir, relativeName);
  if (!srcFull || !fs.existsSync(srcFull)) {
    throw new Error("Arquivo LoRA não encontrado.");
  }
  const safeFamily = normalizeBaseFamily(baseFamily);
  const catDir = categoryFolderName(category);
  const fileName = path.basename(srcFull);
  const targetRel = `${safeFamily}\\${catDir}\\${fileName}`;
  const dstFull = resolveSafeLoraPath(lorasDir, targetRel);
  if (!dstFull) throw new Error("Destino inválido para mover LoRA.");

  const currentMeta = readLocalLoraMetadataSidecar(srcFull);
  const previewSrc = findLocalPreviewFile(srcFull);

  if (path.resolve(srcFull) !== path.resolve(dstFull)) {
    if (fs.existsSync(dstFull)) {
      throw new Error(`Já existe um LoRA com esse nome em ${safeFamily}/${catDir}/.`);
    }
    fs.mkdirSync(path.dirname(dstFull), { recursive: true });
    fs.renameSync(srcFull, dstFull);

    if (previewSrc) {
      const extMatch = previewSrc.match(/(\.preview)?\.(png|jpg|jpeg|webp)$/i);
      const ext = extMatch ? `.preview.${extMatch[2].toLowerCase()}` : ".preview.jpg";
      const dstPreview = dstFull.replace(/\.[^.]+$/, ext);
      fs.renameSync(previewSrc, dstPreview);
    }

    const oldSidecars = sidecarPathsFor(srcFull);
    for (const p of [oldSidecars.canonical, oldSidecars.legacyJson, `${srcFull}.rgthree-info.json`]) {
      if (fs.existsSync(p)) fs.unlinkSync(p);
    }
  }

  const nextMeta: Record<string, unknown> = {
    ...currentMeta,
    base_family: safeFamily,
    category,
    catalog_hidden: category === "technical",
    manual_fields: addManualFields(currentMeta.manual_fields, ["category", "base_family"]),
  };
  writeCanonicalSidecar(dstFull, nextMeta);
  return buildCatalogItemFromDisk(lorasDir, targetRel, dstFull);
}

async function computeFileSha256(filePath: string): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex").toLowerCase()));
  });
}

function readSafetensorsHints(filePath: string): { extraQueries: string[]; candidateRepos: string[] } {
  const extraQueries: string[] = [];
  const candidateRepos: string[] = [];
  if (!/\.safetensors$/i.test(filePath)) return { extraQueries, candidateRepos };

  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, "r");
    const lenBuf = Buffer.alloc(8);
    if (fs.readSync(fd, lenBuf, 0, 8, 0) !== 8) return { extraQueries, candidateRepos };
    const hdrLen = Number(lenBuf.readBigUInt64LE(0));
    if (!Number.isFinite(hdrLen) || hdrLen <= 0 || hdrLen > 2 * 1024 * 1024) {
      return { extraQueries, candidateRepos };
    }
    const hdrBuf = Buffer.alloc(hdrLen);
    const read = fs.readSync(fd, hdrBuf, 0, hdrLen, 8);
    const parsed = JSON.parse(hdrBuf.subarray(0, read).toString("utf8")) as Record<string, unknown>;
    const meta = (parsed.__metadata__ && typeof parsed.__metadata__ === "object"
      ? parsed.__metadata__
      : {}) as Record<string, unknown>;

    for (const key of ["modelspec.title", "ss_output_name", "name"]) {
      const val = typeof meta[key] === "string" ? meta[key].trim() : "";
      if (!val || val.length < 4 || val.length > 80) continue;
      if (/^(?:epoch[_-]?\d+|training[_-]?\d+|pytorch_lora_weights|last|latest|lora)$/i.test(val)) continue;
      extraQueries.push(val);
    }

    // Only scan description/comment fields (never base_model/ss_sd_model_name which point to the base model)
    for (const key of ["modelspec.description", "ss_comment", "url", "repo_id"]) {
      const val = typeof meta[key] === "string" ? meta[key] : "";
      if (!val) continue;
      const matches = val.match(/https?:\/\/(?:www\.)?huggingface\.co\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+/gi);
      if (matches) candidateRepos.push(...matches);
    }
  } catch {
    // Best-effort hint reader
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close error
      }
    }
  }
  return { extraQueries, candidateRepos };
}

async function persistHfMatchToSidecar(
  lorasDir: string,
  relativeName: string,
  fullPath: string,
  localSha: string,
  detail: HfModelDetail,
  matchedFile: HfRepoFile | undefined,
  parsedHint: { revision?: string; filename?: string } | null,
  hfToken: string,
  fetchImpl: typeof fetch,
): Promise<LoraCatalogItem> {
  const current = readLocalLoraMetadataSidecar(fullPath);
  const manual = new Set(
    Array.isArray(current.manual_fields)
      ? current.manual_fields.filter((x): x is string => typeof x === "string")
      : [],
  );
  const remoteSha = matchedFile?.sha256 ?? null;
  const updateAvailable = Boolean(remoteSha && localSha && remoteSha !== localSha);
  const sampleUrls = detail.images.filter((i) => i.type === "image").map((i) => i.url);

  const next: Record<string, unknown> = {
    ...current,
    sha256: localSha,
    source: "huggingface",
    sample_urls: sampleUrls.length > 0 ? sampleUrls : current.sample_urls ?? [],
    sample_media: detail.images.length > 0 ? detail.images : current.sample_media ?? [],
    huggingface: {
      repo_id: detail.id,
      filename: matchedFile?.rfilename ?? parsedHint?.filename ?? null,
      revision: parsedHint?.revision ?? "main",
      latest_revision: detail.sha || null,
      latest_sha256: remoteSha,
      latest_download_url: matchedFile?.downloadUrl ?? null,
      url: `https://huggingface.co/${detail.id}`,
      author: detail.author,
      downloads: detail.downloads,
      likes: detail.likes,
      tags: detail.tags,
      gated: detail.gated,
      update_available: updateAvailable,
      last_checked_at: new Date().toISOString(),
    },
  };

  if (!manual.has("base_model") && detail.baseModel) {
    next.base_model = detail.baseModel;
  }
  if (!manual.has("trained_words") && detail.trainedWords.length > 0) {
    next.trained_words = detail.trainedWords;
  }
  if (!manual.has("description") && detail.readme) {
    next.description = detail.readme.slice(0, 1200);
  }
  if (!manual.has("model_name") && !current.model_name) {
    next.model_name = detail.id.split("/")[1] ?? detail.id;
  }

  writeCanonicalSidecar(fullPath, next);

  if (!findLocalPreviewFile(fullPath) && sampleUrls[0]) {
    const headers: Record<string, string> = {};
    if (hfToken.trim()) headers.Authorization = `Bearer ${hfToken.trim()}`;
    const imgRes = await fetchImpl(sampleUrls[0], { headers, signal: AbortSignal.timeout(12_000) }).catch(
      () => null,
    );
    if (imgRes?.ok) {
      const buf = Buffer.from(await imgRes.arrayBuffer());
      const ct = imgRes.headers.get("content-type") ?? "";
      const ext = ct.includes("png") ? ".preview.png" : ct.includes("webp") ? ".preview.webp" : ".preview.jpg";
      fs.writeFileSync(fullPath.replace(/\.[^.]+$/, ext), buf);
    }
  }

  return buildCatalogItemFromDisk(lorasDir, relativeName, fullPath);
}

export async function identifyLocalLora(
  lorasDir: string,
  relativeName: string,
  apiKey = "",
  fetchImpl: typeof fetch = fetch,
  options: { hfToken?: string } = {},
): Promise<{ matched: boolean; source?: "civitai" | "huggingface"; item: LoraCatalogItem }> {
  const fullPath = resolveSafeLoraPath(lorasDir, relativeName);
  if (!fullPath || !fs.existsSync(fullPath)) {
    throw new Error("Arquivo LoRA não encontrado.");
  }

  const current = readLocalLoraMetadataSidecar(fullPath);
  const manual = new Set(
    Array.isArray(current.manual_fields)
      ? current.manual_fields.filter((x): x is string => typeof x === "string")
      : [],
  );
  const sha256 =
    typeof current.sha256 === "string" && /^[a-f0-9]{64}$/i.test(current.sha256)
      ? current.sha256.toLowerCase()
      : await computeFileSha256(fullPath);

  const hfToken = options.hfToken?.trim() ?? "";
  const currentHf = (current.huggingface && typeof current.huggingface === "object"
    ? current.huggingface
    : {}) as Record<string, unknown>;
  const existingHfRepo = typeof currentHf.repo_id === "string" ? currentHf.repo_id.trim() : "";

  const headers: Record<string, string> = { Accept: "application/json" };
  if (apiKey.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`;

  // If already linked to a Hugging Face repo, verify/refresh it first
  if (existingHfRepo && current.source === "huggingface") {
    const detail = await fetchHfModelDetail(existingHfRepo, hfToken, fetchImpl).catch(() => null);
    if (detail) {
      const baseFileName = path.basename(fullPath).toLowerCase();
      const matchedFile =
        detail.files.find((f) => f.sha256 && f.sha256 === sha256) ||
        (typeof currentHf.filename === "string" && detail.files.find((f) => f.rfilename === currentHf.filename)) ||
        detail.files.find((f) => path.basename(f.rfilename).toLowerCase() === baseFileName) ||
        (detail.files.length === 1 ? detail.files[0] : undefined);
      if (matchedFile) {
        const item = await persistHfMatchToSidecar(
          lorasDir,
          relativeName,
          fullPath,
          sha256,
          detail,
          matchedFile,
          { filename: matchedFile.rfilename },
          hfToken,
          fetchImpl,
        );
        return { matched: true, source: "huggingface", item };
      }
    }
  }

  let civitaiError: Error | null = null;
  const hashRes = await fetchImpl(`https://civitai.com/api/v1/model-versions/by-hash/${sha256.toUpperCase()}`, {
    headers,
    signal: AbortSignal.timeout(15_000),
  }).catch((err) => {
    civitaiError = err instanceof Error ? err : new Error(String(err));
    return null;
  });

  if (hashRes && hashRes.status !== 404 && !hashRes.ok) {
    civitaiError = new Error(`CivitAI HTTP ${hashRes.status} ao identificar hash.`);
  }

  if (!hashRes || hashRes.status === 404 || !hashRes.ok) {
    const hints = readSafetensorsHints(fullPath);
    const parts = relativeName.replaceAll("\\", "/").split("/");
    const baseFamily =
      (typeof current.base_family === "string" && current.base_family) ||
      (parts.length >= 2 ? parts[0] : undefined);
    const hfHit = await discoverHfLoraBySha256(
      {
        fileName: path.basename(fullPath),
        sha256,
        label: typeof current.model_name === "string" ? current.model_name : undefined,
        baseFamily,
        extraQueries: hints.extraQueries,
        candidateRepos: [existingHfRepo, ...hints.candidateRepos].filter(Boolean),
        hfToken,
      },
      fetchImpl,
    ).catch(() => null);

    if (hfHit) {
      const item = await persistHfMatchToSidecar(
        lorasDir,
        relativeName,
        fullPath,
        sha256,
        hfHit.detail,
        hfHit.file,
        { filename: hfHit.file.rfilename },
        hfToken,
        fetchImpl,
      );
      return { matched: true, source: "huggingface", item };
    }

    if (civitaiError) {
      throw civitaiError;
    }

    const next = { ...current, sha256, source: current.source ?? "manual" };
    writeCanonicalSidecar(fullPath, next);
    return { matched: false, item: buildCatalogItemFromDisk(lorasDir, relativeName, fullPath) };
  }

  const ver = (await hashRes.json()) as Record<string, unknown>;
  const verModel = (ver.model ?? {}) as Record<string, unknown>;
  const modelId = Number(ver.modelId ?? verModel.id ?? 0) || null;
  const versionId = Number(ver.id ?? 0) || null;

  let modelFull: Record<string, unknown> | null = null;
  if (modelId) {
    const mRes = await fetchImpl(`https://civitai.com/api/v1/models/${modelId}`, {
      headers,
      signal: AbortSignal.timeout(15_000),
    });
    if (mRes.ok) {
      modelFull = (await mRes.json()) as Record<string, unknown>;
    }
  }

  const imgsRaw = Array.isArray(ver.images) ? (ver.images as Array<Record<string, unknown>>) : [];
  const imgs = imgsRaw
    .filter((im) => typeof im?.url === "string" && !/\.(mp4|webm)(\?|$)/i.test(String(im.url)))
    .slice(0, 6);
  const sampleUrls = imgs.map((im) => String(im.url));

  const next: Record<string, unknown> = { ...current, sha256, source: "civitai" };
  if (!manual.has("model_name") && typeof verModel.name === "string" && verModel.name) {
    next.model_name = verModel.name;
  }
  if (!manual.has("base_model") && typeof ver.baseModel === "string" && ver.baseModel) {
    next.base_model = ver.baseModel;
  }
  if (!manual.has("trained_words") && Array.isArray(ver.trainedWords)) {
    next.trained_words = ver.trainedWords.filter((w): w is string => typeof w === "string");
  }
  const rawDesc =
    (typeof modelFull?.description === "string" && modelFull.description) ||
    (typeof ver.description === "string" && ver.description) ||
    "";
  if (!manual.has("description") && rawDesc) {
    next.description = stripHtml(rawDesc);
  }

  const versions = Array.isArray(modelFull?.modelVersions)
    ? (modelFull!.modelVersions as Array<Record<string, unknown>>)
    : [];
  const { latest, updateAvailable } = pickLatestCompatibleVersion(
    versions,
    versionId,
    typeof ver.baseModel === "string" ? ver.baseModel : undefined,
  );
  const latestFiles = Array.isArray(latest?.files) ? (latest!.files as Array<Record<string, unknown>>) : [];
  const primaryLatestFile =
    latestFiles.find((f) => f.primary) ??
    latestFiles.find((f) => String(f.name ?? "").endsWith(".safetensors")) ??
    latestFiles[0];

  const creatorObj = (modelFull?.creator ?? {}) as Record<string, unknown>;
  const statsObj = (modelFull?.stats ?? {}) as Record<string, unknown>;

  next.sample_urls = sampleUrls;
  if (sampleUrls[0]) next.preview_url = sampleUrls[0];
  next.civitai = {
    ...((current.civitai as Record<string, unknown> | undefined) ?? {}),
    id: versionId,
    modelId,
    name: ver.name ?? "",
    baseModel: ver.baseModel ?? "",
    publishedAt: ver.publishedAt ?? ver.createdAt ?? null,
    url: modelId && versionId ? `https://civitai.com/models/${modelId}?modelVersionId=${versionId}` : null,
    creator: typeof creatorObj.username === "string" ? creatorObj.username : "",
    downloads: Number(statsObj.downloadCount ?? 0),
    rating: Number(statsObj.rating ?? 0),
    nsfw: Boolean(modelFull?.nsfw ?? verModel.nsfw),
    tags: Array.isArray(modelFull?.tags) ? modelFull!.tags.slice(0, 8) : [],
    images: imgs,
    latestVersionId: latest ? Number(latest.id ?? 0) || null : null,
    latestVersionName: typeof latest?.name === "string" ? latest.name : null,
    latestPublishedAt: latest?.publishedAt ?? latest?.createdAt ?? null,
    latestDownloadUrl:
      typeof primaryLatestFile?.downloadUrl === "string"
        ? primaryLatestFile.downloadUrl
        : typeof latest?.downloadUrl === "string"
          ? latest.downloadUrl
          : null,
    latestFileName: typeof primaryLatestFile?.name === "string" ? primaryLatestFile.name : null,
    updateAvailable,
    lastCheckedAt: new Date().toISOString(),
  };

  writeCanonicalSidecar(fullPath, next);

  if (!findLocalPreviewFile(fullPath) && sampleUrls[0]) {
    const imgRes = await fetchImpl(sampleUrls[0], { signal: AbortSignal.timeout(12_000) }).catch(() => null);
    if (imgRes?.ok) {
      const buf = Buffer.from(await imgRes.arrayBuffer());
      const ct = imgRes.headers.get("content-type") ?? "";
      const ext = ct.includes("png") ? ".preview.png" : ct.includes("webp") ? ".preview.webp" : ".preview.jpg";
      fs.writeFileSync(fullPath.replace(/\.[^.]+$/, ext), buf);
    }
  }

  return { matched: true, source: "civitai", item: buildCatalogItemFromDisk(lorasDir, relativeName, fullPath) };
}

export async function linkLocalLoraToHf(
  lorasDir: string,
  relativeName: string,
  hfInput: string,
  hfToken = "",
  fetchImpl: typeof fetch = fetch,
): Promise<LoraCatalogItem> {
  const fullPath = resolveSafeLoraPath(lorasDir, relativeName);
  if (!fullPath || !fs.existsSync(fullPath)) {
    throw new Error("Arquivo LoRA não encontrado.");
  }
  const parsed = parseHfUrlOrRepo(hfInput);
  if (!parsed) {
    throw new Error("URL ou repositório Hugging Face inválido (use owner/repo).");
  }

  const current = readLocalLoraMetadataSidecar(fullPath);
  const localSha =
    typeof current.sha256 === "string" && /^[a-f0-9]{64}$/i.test(current.sha256)
      ? current.sha256.toLowerCase()
      : await computeFileSha256(fullPath);

  const detail = await fetchHfModelDetail(parsed.repoId, hfToken, fetchImpl);
  const baseFileName = path.basename(fullPath).toLowerCase();
  const matchedFile =
    (parsed.filename && detail.files.find((f) => f.rfilename === parsed.filename)) ||
    detail.files.find((f) => f.sha256 && f.sha256 === localSha) ||
    detail.files.find((f) => path.basename(f.rfilename).toLowerCase() === baseFileName) ||
    (detail.files.length === 1 ? detail.files[0] : undefined);

  return await persistHfMatchToSidecar(
    lorasDir,
    relativeName,
    fullPath,
    localSha,
    detail,
    matchedFile,
    parsed,
    hfToken,
    fetchImpl,
  );
}

export async function checkLoraUpdates(
  lorasDir: string,
  options: { targetName?: string; apiKey?: string; hfToken?: string; includeTechnical?: boolean } = {},
  fetchImpl: typeof fetch = fetch,
): Promise<{ checked: number; updatesFound: number; items: LoraCatalogItem[] }> {
  const catalog = listLocalLoraCatalog(lorasDir, { includeTechnical: options.includeTechnical ?? true });
  const targets = options.targetName
    ? catalog.filter((i) => i.name.toLowerCase() === options.targetName!.replaceAll("/", "\\").toLowerCase())
    : catalog.filter((i) => Boolean(i.modelId || i.hfRepo));

  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.apiKey?.trim()) headers.Authorization = `Bearer ${options.apiKey.trim()}`;

  const byModel = new Map<number, LoraCatalogItem[]>();
  for (const item of targets) {
    if (!item.modelId) continue;
    const arr = byModel.get(item.modelId) ?? [];
    arr.push(item);
    byModel.set(item.modelId, arr);
  }

  let checked = 0;
  let updatesFound = 0;
  const updatedItems: LoraCatalogItem[] = [];

  for (const [modelId, group] of byModel.entries()) {
    const res = await fetchImpl(`https://civitai.com/api/v1/models/${modelId}`, {
      headers,
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    if (!res?.ok) continue;
    const modelFull = (await res.json()) as Record<string, unknown>;
    const versions = Array.isArray(modelFull.modelVersions)
      ? (modelFull.modelVersions as Array<Record<string, unknown>>)
      : [];
    const creatorObj = (modelFull.creator ?? {}) as Record<string, unknown>;
    const statsObj = (modelFull.stats ?? {}) as Record<string, unknown>;

    for (const item of group) {
      checked += 1;
      const fullPath = resolveSafeLoraPath(lorasDir, item.name);
      if (!fullPath) continue;
      const current = readLocalLoraMetadataSidecar(fullPath);
      const currentVer = item.versionId
        ? versions.find((v) => Number(v.id) === item.versionId)
        : undefined;
      const { latest, updateAvailable } = pickLatestCompatibleVersion(
        versions,
        item.versionId ?? null,
        item.baseModel,
      );
      const latestFiles = Array.isArray(latest?.files) ? (latest!.files as Array<Record<string, unknown>>) : [];
      const primaryLatestFile =
        latestFiles.find((f) => f.primary) ??
        latestFiles.find((f) => String(f.name ?? "").endsWith(".safetensors")) ??
        latestFiles[0];

      const civit = {
        ...((current.civitai as Record<string, unknown> | undefined) ?? {}),
        publishedAt:
          (currentVer?.publishedAt ?? currentVer?.createdAt) ??
          ((current.civitai as Record<string, unknown> | undefined)?.publishedAt ?? null),
        creator: typeof creatorObj.username === "string" ? creatorObj.username : item.creator ?? "",
        downloads: Number(statsObj.downloadCount ?? item.downloads ?? 0),
        rating: Number(statsObj.rating ?? item.rating ?? 0),
        tags: Array.isArray(modelFull.tags) ? modelFull.tags.slice(0, 8) : item.tags ?? [],
        latestVersionId: latest ? Number(latest.id ?? 0) || null : null,
        latestVersionName: typeof latest?.name === "string" ? latest.name : null,
        latestPublishedAt: latest?.publishedAt ?? latest?.createdAt ?? null,
        latestDownloadUrl:
          typeof primaryLatestFile?.downloadUrl === "string"
            ? primaryLatestFile.downloadUrl
            : typeof latest?.downloadUrl === "string"
              ? latest.downloadUrl
              : null,
        latestFileName: typeof primaryLatestFile?.name === "string" ? primaryLatestFile.name : null,
        updateAvailable,
        lastCheckedAt: new Date().toISOString(),
      };
      writeCanonicalSidecar(fullPath, { ...current, civitai: civit });
      if (updateAvailable) updatesFound += 1;
      updatedItems.push(buildCatalogItemFromDisk(lorasDir, item.name, fullPath));
    }
  }

  // Check Hugging Face linked LoRAs by LFS sha256
  const hfByRepo = new Map<string, LoraCatalogItem[]>();
  for (const item of targets) {
    if (!item.hfRepo) continue;
    const arr = hfByRepo.get(item.hfRepo) ?? [];
    arr.push(item);
    hfByRepo.set(item.hfRepo, arr);
  }
  for (const [repoId, group] of hfByRepo.entries()) {
    const detail = await fetchHfModelDetail(repoId, options.hfToken ?? "", fetchImpl).catch(() => null);
    if (!detail) continue;
    for (const item of group) {
      checked += 1;
      const fullPath = resolveSafeLoraPath(lorasDir, item.name);
      if (!fullPath) continue;
      const current = readLocalLoraMetadataSidecar(fullPath);
      const localSha = (item.sha256 ?? (typeof current.sha256 === "string" ? current.sha256 : "")).toLowerCase();
      const matched =
        (item.hfFilename && detail.files.find((f) => f.rfilename === item.hfFilename)) ||
        detail.files.find((f) => path.basename(f.rfilename).toLowerCase() === path.basename(item.name).toLowerCase()) ||
        (detail.files.length === 1 ? detail.files[0] : undefined);
      const remoteSha = matched?.sha256 ?? null;
      const hfUpdate = Boolean(remoteSha && localSha && remoteSha !== localSha);
      const hfMeta = {
        ...((current.huggingface as Record<string, unknown> | undefined) ?? {}),
        repo_id: detail.id,
        filename: matched?.rfilename ?? item.hfFilename ?? null,
        latest_revision: detail.sha || null,
        latest_sha256: remoteSha,
        latest_download_url: matched?.downloadUrl ?? null,
        downloads: detail.downloads,
        likes: detail.likes,
        tags: detail.tags,
        update_available: hfUpdate,
        last_checked_at: new Date().toISOString(),
      };
      writeCanonicalSidecar(fullPath, { ...current, huggingface: hfMeta });
      if (hfUpdate) updatesFound += 1;
      updatedItems.push(buildCatalogItemFromDisk(lorasDir, item.name, fullPath));
    }
  }

  return { checked, updatesFound, items: updatedItems };
}

function mapCivitaiModelRecord(
  m: Record<string, unknown>,
  options: { maxVersions?: number; maxImages?: number; maxDescChars?: number } = {},
): CivitaiModelSummary {
  const maxVersions = options.maxVersions ?? 8;
  const maxImages = options.maxImages ?? 8;
  const maxDescChars = options.maxDescChars ?? 800;

  const versionsRaw = (Array.isArray(m.modelVersions) ? m.modelVersions : []) as Array<
    Record<string, unknown>
  >;
  const versions: CivitaiVersionSummary[] = versionsRaw.slice(0, maxVersions).map((v) => {
    const files = (Array.isArray(v.files) ? v.files : []) as Array<Record<string, unknown>>;
    const primary =
      files.find((f) => f.primary) ??
      files.find((f) => String(f.name ?? "").endsWith(".safetensors")) ??
      files[0];
    const imgs = (Array.isArray(v.images) ? v.images : []) as Array<Record<string, unknown>>;
    return {
      id: Number(v.id ?? 0),
      name: String(v.name ?? ""),
      baseModel: String(v.baseModel ?? ""),
      publishedAt: typeof v.publishedAt === "string" ? v.publishedAt : undefined,
      descriptionHtml: typeof v.description === "string" ? v.description : undefined,
      trainedWords: Array.isArray(v.trainedWords)
        ? v.trainedWords.filter((w): w is string => typeof w === "string")
        : [],
      fileSizeKB: Number(primary?.sizeKB ?? 0),
      fileName: String(primary?.name ?? ""),
      downloadUrl: String(primary?.downloadUrl ?? v.downloadUrl ?? ""),
      images: imgs
        .filter((img) => typeof img.url === "string" && img.url)
        .slice(0, maxImages)
        .map((img) => ({
          url: String(img.url),
          width: typeof img.width === "number" ? img.width : undefined,
          height: typeof img.height === "number" ? img.height : undefined,
          type:
            img.type === "video" || /\.(mp4|webm)(\?|$)/i.test(String(img.url))
              ? ("video" as const)
              : ("image" as const),
          nsfw: Boolean(img.nsfwLevel && Number(img.nsfwLevel) > 2),
          meta: img.meta && typeof img.meta === "object" ? (img.meta as Record<string, unknown>) : null,
        })),
    };
  });

  const stats = (m.stats ?? {}) as Record<string, unknown>;
  const creator = (m.creator ?? {}) as Record<string, unknown>;
  const firstImg =
    versions
      .flatMap((v) => v.images)
      .find((im) => im.type !== "video")?.url ??
    versions.find((v) => v.images.length > 0)?.images[0]?.url ??
    null;
  const rawHtml = String(m.description ?? "");

  return {
    id: Number(m.id ?? 0),
    name: String(m.name ?? ""),
    type: String(m.type ?? "LORA"),
    creator: String(creator.username ?? ""),
    description: stripHtml(rawHtml).slice(0, maxDescChars),
    descriptionHtml: rawHtml || undefined,
    downloads: Number(stats.downloadCount ?? 0),
    thumbsUpCount: Number(stats.thumbsUpCount ?? 0),
    commentCount: Number(stats.commentCount ?? 0),
    rating: Number(stats.rating ?? 0) > 0 ? Number(stats.rating) : undefined,
    nsfw: Boolean(m.nsfw),
    tags: Array.isArray(m.tags) ? m.tags.slice(0, 12).map(String) : [],
    baseModel: versions[0]?.baseModel ?? "",
    previewUrl: firstImg,
    versions,
  };
}

export async function fetchCivitaiModelDetail(
  modelId: number,
  apiKey = "",
  fetchImpl: typeof fetch = fetch,
): Promise<CivitaiModelSummary> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (apiKey.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`;
  const res = await fetchImpl(`https://civitai.com/api/v1/models/${modelId}`, {
    headers,
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`CivitAI HTTP ${res.status} ao carregar modelo ${modelId}`);
  const raw = (await res.json()) as Record<string, unknown>;
  return mapCivitaiModelRecord(raw, { maxVersions: 30, maxImages: 20, maxDescChars: 6000 });
}

export async function searchCivitaiModels(
  params: CivitaiSearchParams,
  fetchImpl: typeof fetch = fetch,
): Promise<{
  items: CivitaiModelSummary[];
  metadata: { nextCursor?: string; nextPage?: string; currentPage?: number; pageSize?: number };
}> {
  const qs = new URLSearchParams();
  const types = params.types && params.types.length > 0 ? params.types : ["LORA", "LoCon", "DoRA"];
  for (const t of types) {
    if (t.trim()) qs.append("types", t.trim());
  }
  qs.set("limit", String(Math.max(1, Math.min(params.limit ?? 24, 50))));
  if (params.cursor?.trim()) {
    qs.set("cursor", params.cursor.trim());
  } else if (params.page && params.page > 1) {
    qs.set("page", String(params.page));
  }
  if (params.query?.trim()) qs.set("query", params.query.trim());
  if (params.tag?.trim()) qs.set("tag", params.tag.trim());
  if (params.baseModels && params.baseModels.length > 0) {
    for (const bm of params.baseModels) {
      if (bm.trim() && bm !== "all") qs.append("baseModels", bm.trim());
    }
  }
  if (params.sort) qs.set("sort", params.sort);
  if (params.period) qs.set("period", params.period);
  qs.set("nsfw", params.nsfw ? "true" : "false");

  const headers: Record<string, string> = {};
  if (params.apiKey?.trim()) {
    headers.Authorization = `Bearer ${params.apiKey.trim()}`;
  }

  const res = await fetchImpl(`https://civitai.com/api/v1/models?${qs.toString()}`, {
    headers,
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    throw new Error(`CivitAI HTTP ${res.status}`);
  }

  const raw = (await res.json()) as {
    items?: Array<Record<string, unknown>>;
    metadata?: { nextCursor?: string; nextPage?: string; currentPage?: number; pageSize?: number };
  };

  const items = (raw.items ?? []).map((m) =>
    mapCivitaiModelRecord(m, { maxVersions: 8, maxImages: 8, maxDescChars: 800 }),
  );
  return { items, metadata: raw.metadata ?? {} };
}

export class LoraDownloadManager {
  private tasks = new Map<string, DownloadTask>();
  private controllers = new Map<string, AbortController>();
  private listeners = new Set<(task: DownloadTask) => void>();

  subscribe(listener: (task: DownloadTask) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(task: DownloadTask): void {
    for (const listener of this.listeners) {
      listener(task);
    }
  }

  list(): DownloadTask[] {
    return Array.from(this.tasks.values()).sort((a, b) =>
      b.startedAt.localeCompare(a.startedAt),
    );
  }

  cancel(id: string): DownloadTask | null {
    const ctrl = this.controllers.get(id);
    const task = this.tasks.get(id);
    if (!task) return null;
    if (ctrl) ctrl.abort();
    if (task.status === "downloading") {
      task.status = "cancelled";
      task.finishedAt = new Date().toISOString();
      this.emit({ ...task });
    }
    return task;
  }

  startDownload(options: {
    id: string;
    lorasDir: string;
    subfolder?: string;
    baseFamily?: string;
    category?: LoraCategory;
    fileName: string;
    downloadUrl: string;
    apiKey?: string;
    hfToken?: string;
    previewUrl?: string | null;
    metadata?: Record<string, unknown>;
    modelId?: number;
    versionId?: number;
    replaceRelativeName?: string;
    fetchImpl?: typeof fetch;
  }): DownloadTask {
    const safeFile = path.basename(options.fileName.trim() || `lora_${Date.now()}.safetensors`);
    let relFolder = options.subfolder?.trim() ?? "";
    if (!relFolder && (options.baseFamily || options.category)) {
      const fam = normalizeBaseFamily(options.baseFamily ?? String(options.metadata?.base_model ?? ""));
      const cat = categoryFolderName(options.category ?? "style");
      relFolder = `${fam}/${cat}`;
    }
    const rel = relFolder ? `${relFolder.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "")}/${safeFile}` : safeFile;
    const targetPath = resolveSafeLoraPath(options.lorasDir, rel);
    if (!targetPath) {
      throw new Error("Destino de download inválido.");
    }

    // Deduplicate concurrent downloads for the same target path or version
    for (const existing of this.tasks.values()) {
      if (existing.status === "downloading" && existing.targetPath === targetPath) {
        return existing;
      }
    }

    const task: DownloadTask = {
      id: options.id,
      modelId: options.modelId,
      versionId: options.versionId,
      fileName: safeFile,
      targetPath,
      replaceRelativeName: options.replaceRelativeName,
      totalBytes: 0,
      receivedBytes: 0,
      progress: 0,
      status: "downloading",
      startedAt: new Date().toISOString(),
    };
    this.tasks.set(task.id, task);
    const ctrl = new AbortController();
    this.controllers.set(task.id, ctrl);
    this.emit({ ...task });

    void this.runDownload(task, ctrl, options);
    return task;
  }

  private async runDownload(
    task: DownloadTask,
    ctrl: AbortController,
    options: {
      lorasDir: string;
      downloadUrl: string;
      apiKey?: string;
      hfToken?: string;
      previewUrl?: string | null;
      metadata?: Record<string, unknown>;
      replaceRelativeName?: string;
      fetchImpl?: typeof fetch;
    },
  ): Promise<void> {
    const doFetch = options.fetchImpl ?? fetch;
    const tmpPath = `${task.targetPath}.part`;
    const authHeaderForUrl = (urlStr: string): Record<string, string> => {
      try {
        const host = new URL(urlStr).hostname.toLowerCase();
        if ((host === "huggingface.co" || host.endsWith(".huggingface.co")) && options.hfToken?.trim()) {
          return { Authorization: `Bearer ${options.hfToken.trim()}` };
        }
        if ((host === "civitai.com" || host.endsWith(".civitai.com")) && options.apiKey?.trim()) {
          return { Authorization: `Bearer ${options.apiKey.trim()}` };
        }
      } catch {
        // invalid URL handled by fetch
      }
      return {};
    };
    const isHf = /(?:^|\.)huggingface\.co/i.test(options.downloadUrl);
    try {
      fs.mkdirSync(path.dirname(task.targetPath), { recursive: true });
      const headers = authHeaderForUrl(options.downloadUrl);
      const res = await doFetch(options.downloadUrl, {
        headers,
        redirect: "follow",
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        if (res.status === 401 || res.status === 403) {
          if (isHf) {
            throw new Error(
              `O Hugging Face exige acesso/token para este arquivo (HTTP ${res.status}). Configure seu Hugging Face Token em Configurações.`,
            );
          }
          throw new Error(
            "O CivitAI exige login para baixar este arquivo (HTTP " +
              res.status +
              "). Configure sua CivitAI API Key em Configurações.",
          );
        }
        throw new Error(`HTTP ${res.status} ao baixar LoRA.`);
      }

      const contentLen = Number(res.headers.get("content-length") ?? 0);
      task.totalBytes = Number.isFinite(contentLen) && contentLen > 0 ? contentLen : 0;

      const fileStream = fs.createWriteStream(tmpPath);
      const reader = res.body.getReader();
      let lastEmit = 0;

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            if (!fileStream.write(value)) {
              await new Promise<void>((resolve, reject) => {
                const onDrain = () => {
                  fileStream.off("error", onErr);
                  resolve();
                };
                const onErr = (err: Error) => {
                  fileStream.off("drain", onDrain);
                  reject(err);
                };
                fileStream.once("drain", onDrain);
                fileStream.once("error", onErr);
              });
            }
            task.receivedBytes += value.byteLength;
            if (task.totalBytes > 0) {
              task.progress = Math.min(0.99, task.receivedBytes / task.totalBytes);
            }
            const now = Date.now();
            if (now - lastEmit > 250) {
              lastEmit = now;
              this.emit({ ...task });
            }
          }
        }

        await new Promise<void>((resolve, reject) => {
          fileStream.end(() => resolve());
          fileStream.on("error", reject);
        });
      } catch (streamErr) {
        fileStream.destroy();
        await reader.cancel().catch(() => {});
        throw streamErr;
      }

      fs.renameSync(tmpPath, task.targetPath);

      const sha256 = await computeFileSha256(task.targetPath);
      if (options.metadata || task.modelId) {
        const prevMeta = options.replaceRelativeName
          ? (() => {
              const oldFull = resolveSafeLoraPath(options.lorasDir, options.replaceRelativeName);
              return oldFull ? readLocalLoraMetadataSidecar(oldFull) : {};
            })()
          : {};
        const mergedMeta: Record<string, unknown> = {
          ...prevMeta,
          ...(options.metadata ?? {}),
          file_name: path.basename(task.targetPath, path.extname(task.targetPath)),
          sha256,
          source:
            options.metadata?.source === "huggingface" || isHf
              ? "huggingface"
              : options.metadata?.source === "manual"
                ? "manual"
                : "civitai",
        };
        writeCanonicalSidecar(task.targetPath, mergedMeta);
      }

      if (options.previewUrl) {
        const imgRes = await doFetch(options.previewUrl, {
          headers: authHeaderForUrl(options.previewUrl),
          signal: AbortSignal.timeout(12_000),
        }).catch(() => null);
        if (imgRes?.ok) {
          const buf = Buffer.from(await imgRes.arrayBuffer());
          const ct = imgRes.headers.get("content-type") ?? "";
          const ext = ct.includes("png") ? ".preview.png" : ct.includes("webp") ? ".preview.webp" : ".preview.jpg";
          fs.writeFileSync(task.targetPath.replace(/\.[^.]+$/, ext), buf);
        }
      }

      // Remove old version file/sidecars only AFTER new file, metadata and preview are safely on disk
      if (options.replaceRelativeName) {
        const oldFull = resolveSafeLoraPath(options.lorasDir, options.replaceRelativeName);
        if (oldFull && path.resolve(oldFull) !== path.resolve(task.targetPath) && fs.existsSync(oldFull)) {
          deleteLocalLora(options.lorasDir, options.replaceRelativeName);
        }
      }

      task.status = "succeeded";
      task.progress = 1;
      task.finishedAt = new Date().toISOString();
      this.emit({ ...task });
    } catch (err) {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
      if (task.status !== "cancelled") {
        task.status = "failed";
        task.error = err instanceof Error ? err.message : String(err);
        task.finishedAt = new Date().toISOString();
        this.emit({ ...task });
      }
    } finally {
      this.controllers.delete(task.id);
    }
  }
}
