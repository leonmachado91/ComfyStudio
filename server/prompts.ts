import fs from "node:fs";
import path from "node:path";
import type {
  AppliedPromptPreset,
  AppManifest,
  LoadedApp,
  MediaRef,
  MentionFormat,
  OutputKind,
  PromptPreset,
} from "./types.ts";

const DEFAULT_IMG_FMT = "image {n}";
const DEFAULT_VID_FMT = "video {n}";
const DEFAULT_AUD_FMT = "audio {n}";

const ALLOWED_THUMB_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);

// Single-pass alternation prevents chaining .replace() calls that corrupt already-converted tags.
// Intentionally excludes <Subject N> so structural H3 labels stay verbatim.
const PRESET_MENTION_RE =
  /<Picture\s+(\d+)>|<Video\s+(\d+)>|<Audio\s+(\d+)>|<image\s*(\d+)>|\b(image|picture|video|audio)\s+(\d+)\b/gi;

export function adaptPromptPresetMentions(
  text: string,
  format?: MentionFormat,
): string {
  if (!text) return text;
  const imgFmt = format?.image ?? DEFAULT_IMG_FMT;
  const vidFmt = format?.video ?? DEFAULT_VID_FMT;
  const audFmt = format?.audio ?? DEFAULT_AUD_FMT;

  return text.replace(
    PRESET_MENTION_RE,
    (
      _full,
      picN?: string,
      vidN?: string,
      audN?: string,
      qwenImgN?: string,
      wordKind?: string,
      wordN?: string,
    ) => {
      if (picN) return imgFmt.replace("{n}", picN);
      if (vidN) return vidFmt.replace("{n}", vidN);
      if (audN) return audFmt.replace("{n}", audN);
      if (qwenImgN) return imgFmt.replace("{n}", qwenImgN);
      if (wordKind && wordN) {
        const k = wordKind.toLowerCase();
        if (k === "video") return vidFmt.replace("{n}", wordN);
        if (k === "audio") return audFmt.replace("{n}", wordN);
        return imgFmt.replace("{n}", wordN);
      }
      return _full;
    },
  );
}

const ATLAS_SUBJECT_RE = /\[Subject\]/gi;

export function resolveAtlasSubjectPlaceholder(text: string): string {
  if (!text) return text;
  return text.replace(ATLAS_SUBJECT_RE, (_match, offset: number, full: string) => {
    const before = full.slice(0, offset).trimEnd();
    const atSentenceStart =
      before.length === 0 || /[.!?:;]\s*$/.test(before) || /\n$/.test(full.slice(0, offset));
    return atSentenceStart ? "The subject" : "the subject";
  });
}

export function resolvePresetPromptText(
  preset: Pick<PromptPreset, "prompt" | "promptVideo">,
  outputKind?: OutputKind,
): string {
  const videoText = preset.promptVideo?.trim();
  if (outputKind === "video" && videoText) return videoText;
  return preset.prompt?.trim() ?? "";
}

export function assemblePromptWithPresets(
  userPrompt: string,
  presets: Array<Pick<PromptPreset, "prompt" | "promptVideo">>,
  mentionFormat?: MentionFormat,
  outputKind?: OutputKind,
): string {
  const parts: string[] = [];
  const trimmedUser = userPrompt.trim();
  if (trimmedUser) parts.push(trimmedUser);
  for (const preset of presets) {
    const raw = resolvePresetPromptText(preset, outputKind);
    if (!raw) continue;
    parts.push(resolveAtlasSubjectPlaceholder(adaptPromptPresetMentions(raw, mentionFormat)));
  }
  return parts.join("\n\n");
}

export function toAppliedPromptPresets(
  presets: PromptPreset[],
  attachedIds?: Set<string>,
): AppliedPromptPreset[] {
  return presets.map((p) => ({
    id: p.id,
    kind: p.kind,
    title: p.title,
    prompt: p.prompt,
    promptVideo: p.promptVideo ?? null,
    thumbnailUrl: p.thumbnailUrl ?? null,
    styleRefUploadId: p.styleRefUploadId ?? null,
    styleRefAttached: attachedIds ? attachedIds.has(p.id) : false,
  }));
}

export interface StyleRefInjectionResult {
  mediaRefs: MediaRef[];
  promptSuffixes: string[];
  attachedPresetIds: string[];
  warnings: string[];
}

const STYLE_REF_GROUPS = new Set(["image-gen", "image-edit", "video"]);

export function appSupportsImageStyleRef(manifest: Pick<AppManifest, "group" | "modules">): {
  ok: boolean;
  max: number;
} {
  if (!STYLE_REF_GROUPS.has(manifest.group)) return { ok: false, max: 0 };
  const mod = manifest.modules.find((m) => m.kind === "media_refs");
  if (!mod) return { ok: false, max: 0 };
  const opts = (mod.options ?? {}) as {
    max?: unknown;
    accept?: unknown;
    allow_style_ref?: unknown;
  };
  if (opts.allow_style_ref === false) return { ok: false, max: 0 };
  if (typeof opts.accept === "string" && opts.accept.trim() && !opts.accept.includes("image/")) {
    return { ok: false, max: 0 };
  }
  const max =
    typeof opts.max === "number" && Number.isFinite(opts.max) ? Math.max(0, Math.floor(opts.max)) : 4;
  return { ok: max > 0, max };
}

function isImageRef(ref: MediaRef): boolean {
  if (ref.role === "mask") return false;
  const mime = (ref.mimeType ?? "").toLowerCase();
  return !mime.startsWith("video/") && !mime.startsWith("audio/");
}

export function planStyleRefInjection(args: {
  manifest: Pick<AppManifest, "group" | "modules" | "mention_format"> & { output_kind?: string };
  existingRefs: MediaRef[];
  presets: PromptPreset[];
  disabledIds?: Set<string>;
  forRefineOnly?: boolean;
  resolveUploadRef: (uploadId: string) => MediaRef | null;
}): StyleRefInjectionResult {
  // Keep user refs and any already-promoted style_ref entries ordered source -> normal -> style_ref.
  const rank = (role: MediaRef["role"]): number => {
    if (role === "source") return 0;
    if (role === "style_ref") return 2;
    return 1;
  };
  const outRefs: MediaRef[] = [...args.existingRefs].sort((a, b) => rank(a.role) - rank(b.role));
  const modelSupport = appSupportsImageStyleRef(args.manifest);
  const refineOnlySupport =
    Boolean(args.forRefineOnly) &&
    !modelSupport.ok &&
    STYLE_REF_GROUPS.has(args.manifest.group) &&
    args.manifest.output_kind !== "audio";
  const support = modelSupport.ok
    ? modelSupport
    : refineOnlySupport
      ? { ok: true, max: 6 }
      : { ok: false, max: 0 };
  const warnings: string[] = [];
  const promptSuffixes: string[] = [];
  const attachedPresetIds: string[] = [];
  const imgFmt = args.manifest.mention_format?.image ?? DEFAULT_IMG_FMT;
  const nonMaskCount = () => outRefs.filter((r) => r.role !== "mask").length;

  for (const preset of args.presets) {
    const uploadId = preset.styleRefUploadId;
    if (!uploadId) continue;
    if (preset.styleRefEnabled === false) continue;
    if (args.disabledIds?.has(preset.id)) continue;
    if (!support.ok) {
      warnings.push(`"${preset.title}": app não aceita referência de imagem; enviado apenas o texto.`);
      continue;
    }
    const resolved = args.resolveUploadRef(uploadId);
    if (!resolved) {
      warnings.push(`"${preset.title}": arquivo de referência de estilo ausente.`);
      continue;
    }
    const imageRefs = outRefs.filter(isImageRef);
    const existingIdx = imageRefs.findIndex((r) => r.id === resolved.id);
    let label: string;
    if (existingIdx >= 0) {
      const targetRef = imageRefs[existingIdx];
      if (targetRef.role === "style_ref" && !targetRef.label) {
        targetRef.label = `Estilo: ${preset.title}`;
      }
      label = imgFmt.replace("{n}", String(existingIdx + 1));
    } else {
      if (nonMaskCount() >= support.max) {
        warnings.push(`"${preset.title}": limite de ${support.max} referências atingido; enviado apenas o texto.`);
        continue;
      }
      const nextIndex = imageRefs.length + 1;
      outRefs.push({
        ...resolved,
        role: "style_ref",
        label: `Estilo: ${preset.title}`,
      });
      label = imgFmt.replace("{n}", String(nextIndex));
    }
    attachedPresetIds.push(preset.id);
    if (refineOnlySupport) {
      promptSuffixes.push(
        `Extract strictly the visual style of the attached "${preset.title}" style reference (palette, lighting, texture, rendering medium, and atmosphere only) and describe it in standalone text. Do not copy its subject, pose, or layout, and do not mention any reference number.`,
      );
    } else {
      promptSuffixes.push(
        `Use ${label} strictly as a visual style reference for "${preset.title}" (palette, lighting, texture, rendering medium, and atmosphere only). Do not copy the subject, pose, or layout from ${label}.`,
      );
    }
  }

  outRefs.sort((a, b) => rank(a.role) - rank(b.role));
  return { mediaRefs: outRefs, promptSuffixes, attachedPresetIds, warnings };
}

export function normalizePresetIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === "string" && item.trim()) {
      out.push(item.trim());
    } else if (item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string") {
      const id = (item as { id: string }).id.trim();
      if (id) out.push(id);
    }
  }
  return out;
}

export function inferAppPromptFamilies(manifest: Pick<AppManifest, "id" | "group" | "model_family" | "output_kind">): Set<string> {
  const fams = new Set<string>(["all"]);
  const tokens = `${manifest.model_family ?? ""} ${manifest.id}`
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
  if (manifest.output_kind === "image") fams.add("image");
  if (manifest.output_kind === "video") fams.add("video");
  if (manifest.output_kind === "audio") fams.add("audio");
  if (manifest.group === "image-upscale" || manifest.group === "upscale") fams.add("upscale");
  if (manifest.model_family) fams.add(manifest.model_family.toLowerCase());
  for (const tok of tokens) {
    fams.add(tok);
    const stem = tok.replace(/\d+$/, "");
    if (stem.length >= 3) fams.add(stem);
  }
  // Preserve multi-segment family prefixes (e.g. "p-image-oss" -> "p-image").
  const famParts = (manifest.model_family ?? manifest.id).toLowerCase().split("-");
  if (famParts.length >= 2) {
    fams.add(`${famParts[0]}-${famParts[1]}`);
  }
  return fams;
}

export function isPresetCompatibleWithApp(
  preset: Pick<PromptPreset, "families">,
  app: Pick<LoadedApp, "manifest"> | Pick<AppManifest, "id" | "group" | "model_family" | "output_kind">,
): boolean {
  const list = (preset.families ?? []).map((f) => f.toLowerCase().trim()).filter(Boolean);
  if (list.length === 0 || list.includes("all")) return true;
  const manifest = "manifest" in app ? app.manifest : app;
  const appFams = inferAppPromptFamilies(manifest);
  return list.some((f) => appFams.has(f));
}

export function sanitizeThumbExt(mimeType: string, fallbackName = ""): string {
  const m = mimeType.toLowerCase().split(";")[0].trim();
  if (m === "image/png") return ".png";
  if (m === "image/jpeg" || m === "image/jpg") return ".jpg";
  if (m === "image/webp") return ".webp";
  if (m === "image/gif") return ".gif";
  const ext = path.extname(fallbackName).toLowerCase();
  if (ALLOWED_THUMB_EXTS.has(ext)) return ext;
  return ".png";
}

export function resolvePromptThumbPath(previewsDir: string, fileName: string | null | undefined): string | null {
  if (!fileName) return null;
  const base = path.basename(fileName);
  if (!base || base !== fileName || base.includes("..")) return null;
  const root = path.resolve(previewsDir);
  const abs = path.resolve(root, base);
  if (!abs.startsWith(root + path.sep)) return null;
  return abs;
}

export function savePromptThumbBytes(
  previewsDir: string,
  presetId: string,
  bytes: Buffer,
  mimeType: string,
  fallbackName = "",
): string {
  fs.mkdirSync(previewsDir, { recursive: true });
  const safeId = presetId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const ext = sanitizeThumbExt(mimeType, fallbackName);
  const fileName = `${safeId}-${Date.now()}${ext}`;
  const abs = resolvePromptThumbPath(previewsDir, fileName);
  if (!abs) throw new Error("Caminho de thumbnail inválido.");
  fs.writeFileSync(abs, bytes);
  return fileName;
}

export function deletePromptThumbFile(previewsDir: string, fileName: string | null | undefined): void {
  const abs = resolvePromptThumbPath(previewsDir, fileName);
  if (abs && fs.existsSync(abs)) {
    try {
      fs.unlinkSync(abs);
    } catch {
      // ignore missing/locked file
    }
  }
}

export function isValidRemoteThumbUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}
