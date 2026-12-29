import type { MediaRef, MentionFormat } from "./types.ts";

const MENTION_TOKEN_RE = /\[\[ref:([A-Za-z0-9._-]+)\]\]/g;

export const DEFAULT_MENTION_FORMAT: Required<MentionFormat> = {
  image: "image {n}",
  video: "video {n}",
  audio: "audio {n}",
};

export function orderImageRefsForModel(refs: MediaRef[]): MediaRef[] {
  const rank = (role: MediaRef["role"]): number => {
    if (role === "source") return 0;
    if (role === "style_ref") return 2;
    return 1;
  };
  return refs
    .filter((ref) => ref.role !== "mask")
    .sort((a, b) => rank(a.role) - rank(b.role));
}

export function classifyRefKind(ref: MediaRef): "image" | "video" | "audio" {
  const mime = (ref.mimeType ?? "").toLowerCase();
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "image";
}

export function resolveMentions(
  text: string,
  mediaRefs: MediaRef[],
  format?: MentionFormat,
): string {
  if (!text || !text.includes("[[ref:")) return text;

  const ordered = orderImageRefsForModel(mediaRefs);
  const counters = { image: 0, video: 0, audio: 0 };
  const byId = new Map<string, { kind: "image" | "video" | "audio"; index: number }>();

  for (const ref of ordered) {
    const kind = classifyRefKind(ref);
    counters[kind] += 1;
    byId.set(ref.id, { kind, index: counters[kind] });
  }

  const resolvedFormat: Required<MentionFormat> = {
    image: format?.image ?? DEFAULT_MENTION_FORMAT.image,
    video: format?.video ?? DEFAULT_MENTION_FORMAT.video,
    audio: format?.audio ?? DEFAULT_MENTION_FORMAT.audio,
  };

  return text.replace(MENTION_TOKEN_RE, (_match, refId: string) => {
    const info = byId.get(refId);
    if (!info) return "";
    return resolvedFormat[info.kind].replace("{n}", String(info.index));
  }).replace(/\s{2,}/g, " ").trim();
}
