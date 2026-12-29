export interface HfRepoFile {
  rfilename: string;
  sizeBytes?: number;
  sha256?: string;
  downloadUrl: string;
}

export interface HfSampleMedia {
  url: string;
  type: "image" | "video";
}

export interface HfModelSummary {
  id: string;
  author: string;
  downloads: number;
  likes: number;
  gated: boolean;
  lastModified: string;
  tags: string[];
  baseModel: string;
  safetensorsCount: number;
  previewUrl: string | null;
}

export interface HfModelDetail extends HfModelSummary {
  sha: string;
  trainedWords: string[];
  readme: string;
  files: HfRepoFile[];
  images: HfSampleMedia[];
}

export interface HfSearchParams {
  query?: string;
  baseModel?: string;
  sort?: string;
  limit?: number;
  cursor?: string;
  hfToken?: string;
}

export interface HfDiscoverByShaParams {
  fileName: string;
  sha256: string;
  label?: string;
  baseFamily?: string;
  extraQueries?: string[];
  candidateRepos?: string[];
  hfToken?: string;
  maxCandidates?: number;
}

const GENERIC_QUERY_TERMS = new Set([
  "lora",
  "loras",
  "pytorch",
  "weights",
  "weight",
  "model",
  "checkpoint",
  "adapter",
  "safetensors",
  "comfyui",
  "comfy",
  "bf16",
  "fp16",
  "fp32",
  "fp8",
  "int8",
  "convrot",
  "pruned",
  "resized",
  "diff",
  "avg",
  "rank",
  "epoch",
  "step",
  "style",
  "styles",
  "v1",
  "v2",
  "v3",
  "i2v",
  "t2v",
  "fl2v",
  "flf2v",
  "ref2va",
  "dev",
  "turbo",
  "edit",
]);

const NOISE_TOKEN_RE =
  /^(?:comfyui|comfy|bf16|fp16|fp32|fp8|int8|convrot|pruned|resized|safetensors|lora|loras|epoch\d*|step\d*|rank\d*|avg|r\d+|v\d+(?:\.\d+)*|480p|512p|720p|768p|1080p|2k|4k|1200|1000|1400|2000|\d+)$/i;

function familySearchKeywords(baseFamily?: string): string[] {
  const f = (baseFamily ?? "").toLowerCase();
  if (f.includes("ideogram")) return ["ideogram"];
  if (f.includes("krea")) return ["krea2", "krea"];
  if (f.includes("minimax") || f.includes("h3")) return ["minimax", "h3"];
  if (f.includes("qwen")) return ["qwen"];
  if (f.includes("flux")) return ["flux"];
  return [];
}

/** Builds compact, high-recall Hugging Face search queries from a local LoRA filename/label. */
export function buildHfSearchQueries(params: {
  fileName: string;
  label?: string;
  baseFamily?: string;
  extraQueries?: string[];
}): string[] {
  const stem = params.fileName.replace(/\.(safetensors|pt|ckpt|bin)$/i, "").trim();
  const candidates: string[] = [];
  const seen = new Set<string>();

  const push = (raw: string) => {
    const cleaned = raw.replace(/\s+/g, " ").trim();
    if (!cleaned || cleaned.length < 4) return;
    const lower = cleaned.toLowerCase();
    if (seen.has(lower)) return;
    const words = lower.split(/[^a-z0-9]+/).filter(Boolean);
    if (words.length === 0) return;
    if (words.every((w) => GENERIC_QUERY_TERMS.has(w))) return;
    if (lower.includes("pytorch lora weights") || lower.startsWith("training_")) return;
    seen.add(lower);
    candidates.push(cleaned);
  };

  // Extra hints (e.g. safetensors modelspec.title / ss_output_name)
  for (const extra of params.extraQueries ?? []) {
    push(extra.replace(/[_]+/g, " "));
  }
  if (params.label && params.label.toLowerCase() !== stem.toLowerCase()) {
    push(params.label);
  }

  const rawTokens = stem.split(/[_\-\s]+/).filter(Boolean);
  const coreTokens = rawTokens.filter((t) => !NOISE_TOKEN_RE.test(t));
  const hasDistinctiveStem = coreTokens.some((t) => !GENERIC_QUERY_TERMS.has(t.toLowerCase()));
  if (!hasDistinctiveStem) {
    return candidates.slice(0, 6);
  }

  // Keep raw hyphenated stem when short & distinctive (e.g. "16bit-pixel")
  if (stem.length <= 28 && !stem.toLowerCase().includes("pytorch_lora_weights")) {
    push(stem);
  }

  // Spaced core query (strips bf16, comfyui, rank64, v1, etc.)
  if (coreTokens.length >= 2) {
    push(coreTokens.slice(0, 6).join(" "));
  }

  // Strip embedded family digits like "ideogram46" -> "ideogram" + remaining words
  const famWords = familySearchKeywords(params.baseFamily);
  if (coreTokens.length >= 2) {
    const stripped = coreTokens.filter(
      (t) =>
        !/^(?:ideogram|krea|minimax|qwen|flux)\d*(?:\.\d+)*$/i.test(t) &&
        !/^h3$/i.test(t) &&
        !GENERIC_QUERY_TERMS.has(t.toLowerCase()),
    );
    if (stripped.length >= 2) {
      if (famWords.length > 0) {
        push(`${famWords[0]} ${stripped.slice(0, 4).join(" ")}`);
      }
      push(stripped.slice(0, 4).join(" "));
      if (stripped.length >= 3) {
        push(stripped.slice(0, 3).join(" "));
      }
    } else if (coreTokens.length === 1 && famWords.length > 0) {
      push(`${famWords.join(" ")} ${coreTokens[0]}`);
    }
  } else if (coreTokens.length === 1 && famWords.length > 0) {
    push(`${famWords.join(" ")} ${coreTokens[0]}`);
  }

  // Underscore prefix for long technical HF repos (e.g. "minimax_h3_dmd_ref2va")
  const underParts = stem.split("_").filter(Boolean);
  if (underParts.length >= 4) {
    push(underParts.slice(0, 4).join("_"));
  }

  // Distinctive single token (e.g. "VBVR", "orbit360")
  const longestDistinct = [...rawTokens]
    .filter((t) => t.length >= 5 && !NOISE_TOKEN_RE.test(t) && !GENERIC_QUERY_TERMS.has(t.toLowerCase()))
    .filter((t) => !/^(?:ideogram|krea|minimax|qwen|flux)\d*(?:\.\d+)*$/i.test(t))
    .sort((a, b) => b.length - a.length)[0];
  if (longestDistinct && candidates.length < 5) {
    push(longestDistinct);
  }

  // Ensure short distinctive stem with family prefix (e.g. "minimax h3 16bit pixel")
  if (coreTokens.length <= 2 && famWords.length > 0 && coreTokens.length > 0) {
    push(`${famWords.join(" ")} ${coreTokens.join(" ")}`);
  }

  return candidates.slice(0, 6);
}

export async function discoverHfLoraBySha256(
  params: HfDiscoverByShaParams,
  fetchImpl: typeof fetch = fetch,
): Promise<{ detail: HfModelDetail; file: HfRepoFile } | null> {
  const targetSha = (params.sha256 ?? "").trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(targetSha)) return null;

  const hfToken = params.hfToken?.trim() ?? "";
  const headers: Record<string, string> = { Accept: "application/json" };
  if (hfToken) headers.Authorization = `Bearer ${hfToken}`;

  const maxCandidates = Math.max(4, Math.min(params.maxCandidates ?? 18, 30));
  const checkRepoMatch = async (repoId: string): Promise<{ detail: HfModelDetail; file: HfRepoFile } | null> => {
    const metaRes = await fetchImpl(`https://huggingface.co/api/models/${repoId}?blobs=true`, {
      headers,
      signal: AbortSignal.timeout(8_000),
    }).catch(() => null);
    if (!metaRes?.ok) return null;
    const m = (await metaRes.json()) as Record<string, unknown>;
    const siblings = Array.isArray(m.siblings)
      ? (m.siblings as Array<{ rfilename?: string; size?: number; lfs?: { sha256?: string; size?: number } }>)
      : [];
    const matchedSibling = siblings.find(
      (s) =>
        typeof s.rfilename === "string" &&
        /\.(safetensors|pt|ckpt)$/i.test(s.rfilename) &&
        typeof s.lfs?.sha256 === "string" &&
        s.lfs.sha256.toLowerCase() === targetSha,
    );
    if (!matchedSibling?.rfilename) return null;
    const detail = await fetchHfModelDetail(repoId, hfToken, fetchImpl);
    const file =
      detail.files.find((f) => f.sha256 === targetSha) ??
      detail.files.find((f) => f.rfilename === matchedSibling.rfilename);
    if (!file) return null;
    return { detail, file };
  };

  const tested = new Set<string>();

  // First check any explicit candidate repos (e.g. already linked repo or header hint)
  for (const rawRepo of params.candidateRepos ?? []) {
    const parsed = parseHfUrlOrRepo(rawRepo);
    if (!parsed) continue;
    const key = parsed.repoId.toLowerCase();
    if (tested.has(key)) continue;
    tested.add(key);
    const hit = await checkRepoMatch(parsed.repoId);
    if (hit) return hit;
  }

  const queries = buildHfSearchQueries({
    fileName: params.fileName,
    label: params.label,
    baseFamily: params.baseFamily,
    extraQueries: params.extraQueries,
  });
  if (queries.length === 0) return null;

  // Do NOT pass filter=lora — some HF LoRA repos (e.g. LiconStudio/Minimax-H3-VBVR) omit the tag
  const searchResponses = await Promise.all(
    queries.map(async (q) => {
      const qs = new URLSearchParams({
        search: q,
        limit: "10",
        sort: "downloads",
        direction: "-1",
      });
      const res = await fetchImpl(`https://huggingface.co/api/models?${qs.toString()}`, {
        headers,
        signal: AbortSignal.timeout(8_000),
      }).catch(() => null);
      if (!res?.ok) return [] as Array<{ id: string; downloads: number }>;
      const rows = (await res.json()) as Array<Record<string, unknown>>;
      return (Array.isArray(rows) ? rows : [])
        .map((r) => ({ id: String(r.id ?? r.modelId ?? ""), downloads: Number(r.downloads ?? 0) }))
        .filter((r) => Boolean(r.id));
    }),
  );

  const fileTokens = new Set(
    `${params.fileName} ${params.label ?? ""}`
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 3 && !NOISE_TOKEN_RE.test(t)),
  );

  const scored = new Map<string, { id: string; hits: number; downloads: number; overlap: number }>();
  for (const list of searchResponses) {
    for (const row of list) {
      const key = row.id.toLowerCase();
      if (tested.has(key)) continue;
      const existing = scored.get(key);
      if (existing) {
        existing.hits += 1;
        continue;
      }
      const idTokens = key.split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
      let overlap = 0;
      for (const tok of idTokens) {
        if (fileTokens.has(tok)) overlap += 1;
      }
      scored.set(key, { id: row.id, hits: 1, downloads: row.downloads, overlap });
    }
  }

  const ranked = [...scored.values()]
    .sort((a, b) => {
      const sa = a.hits * 10 + a.overlap * 4 + Math.log10(a.downloads + 1);
      const sb = b.hits * 10 + b.overlap * 4 + Math.log10(b.downloads + 1);
      return sb - sa;
    })
    .slice(0, maxCandidates);

  // Check candidate repos' LFS sha256 in bounded parallel batches
  const batchSize = 5;
  for (let i = 0; i < ranked.length; i += batchSize) {
    const batch = ranked.slice(i, i + batchSize);
    const results = await Promise.all(batch.map((c) => checkRepoMatch(c.id)));
    const found = results.find((r) => r !== null);
    if (found) return found;
  }

  return null;
}

const VALID_REPO_SEG = /^[A-Za-z0-9._-]+$/;

export function encodeHfPath(relPath: string): string {
  return relPath
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

/** Parses `owner/repo` or a `https://huggingface.co/...` URL safely. */
export function parseHfUrlOrRepo(
  raw: string,
): { repoId: string; revision?: string; filename?: string } | null {
  const input = (raw ?? "").trim();
  if (!input) return null;

  let pathPart = input;
  if (/^https?:\/\//i.test(input)) {
    let parsed: URL;
    try {
      parsed = new URL(input);
    } catch {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    if (host !== "huggingface.co" && host !== "www.huggingface.co") return null;
    pathPart = decodeURIComponent(parsed.pathname).replace(/^\/+|\/+$/g, "");
  } else {
    pathPart = pathPart.replace(/^\/+|\/+$/g, "");
  }

  const parts = pathPart.split("/").filter(Boolean);
  if (parts.length < 2) return null;
  const [owner, repo, mode, revision, ...rest] = parts;
  if (!VALID_REPO_SEG.test(owner) || !VALID_REPO_SEG.test(repo)) return null;
  if (owner === "." || owner === ".." || repo === "." || repo === "..") return null;

  const repoId = `${owner}/${repo}`;
  if ((mode === "blob" || mode === "resolve" || mode === "raw") && revision && rest.length > 0) {
    if (rest.some((p) => p === "." || p === "..")) return null;
    return {
      repoId,
      revision,
      filename: rest.join("/"),
    };
  }
  return { repoId };
}

function stripYamlFrontmatter(md: string): string {
  if (!md.startsWith("---")) return md.trim();
  const endIdx = md.indexOf("\n---", 3);
  if (endIdx < 0) return md.trim();
  return md.slice(endIdx + 4).trim();
}

function extractBaseModelFromTags(tags: string[]): string {
  const baseTag = tags.find((t) => t.startsWith("base_model:") && !t.startsWith("base_model:adapter:") && !t.startsWith("base_model:finetune:"));
  if (baseTag) return baseTag.slice("base_model:".length);
  const anyBase = tags.find((t) => t.startsWith("base_model:"));
  if (anyBase) return anyBase.split(":").slice(2).join(":") || anyBase.slice("base_model:".length);
  return "";
}

function parseNextCursor(linkHeader: string | null): string | undefined {
  if (!linkHeader) return undefined;
  const match = linkHeader.match(/<([^>]+)>;\s*rel="next"/i);
  if (!match) return undefined;
  try {
    const nextUrl = new URL(match[1]);
    return nextUrl.searchParams.get("cursor") ?? undefined;
  } catch {
    return undefined;
  }
}

function pickPreviewFromSiblings(repoId: string, siblings: Array<{ rfilename?: string }>): string | null {
  const imgFile = siblings.find(
    (s) =>
      typeof s.rfilename === "string" &&
      /\.(png|jpg|jpeg|webp)$/i.test(s.rfilename) &&
      !s.rfilename.includes("__MACOSX"),
  );
  if (!imgFile?.rfilename) return null;
  return `https://huggingface.co/${repoId}/resolve/main/${encodeHfPath(imgFile.rfilename)}`;
}

export async function searchHfModels(
  params: HfSearchParams,
  fetchImpl: typeof fetch = fetch,
): Promise<{ items: HfModelSummary[]; metadata: { nextCursor?: string } }> {
  const qs = new URLSearchParams();
  qs.set("filter", "lora");
  qs.set("full", "true");
  const limit = Math.max(1, Math.min(params.limit ?? 24, 50));
  qs.set("limit", String(limit));

  const searchTerms: string[] = [];
  if (params.baseModel && params.baseModel !== "all") searchTerms.push(params.baseModel);
  if (params.query?.trim()) searchTerms.push(params.query.trim());
  if (searchTerms.length > 0) qs.set("search", searchTerms.join(" "));

  const sort = params.sort || "downloads";
  qs.set("sort", sort);
  qs.set("direction", "-1");
  if (params.cursor?.trim()) qs.set("cursor", params.cursor.trim());

  const headers: Record<string, string> = { Accept: "application/json" };
  if (params.hfToken?.trim()) headers.Authorization = `Bearer ${params.hfToken.trim()}`;

  const res = await fetchImpl(`https://huggingface.co/api/models?${qs.toString()}`, {
    headers,
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    throw new Error(`Hugging Face HTTP ${res.status}`);
  }

  const raw = (await res.json()) as Array<Record<string, unknown>>;
  const items: HfModelSummary[] = (Array.isArray(raw) ? raw : [])
    .map((m) => {
      const id = String(m.id ?? m.modelId ?? "");
      const tags = Array.isArray(m.tags) ? m.tags.filter((t): t is string => typeof t === "string") : [];
      const siblings = Array.isArray(m.siblings) ? (m.siblings as Array<{ rfilename?: string }>) : [];
      const safetensorsCount = siblings.filter(
        (s) => typeof s.rfilename === "string" && /\.safetensors$/i.test(s.rfilename),
      ).length;

      return {
        id,
        author: String(m.author ?? id.split("/")[0] ?? ""),
        downloads: Number(m.downloads ?? 0),
        likes: Number(m.likes ?? 0),
        gated: Boolean(m.gated),
        lastModified: String(m.lastModified ?? ""),
        tags: tags.filter((t) => !t.startsWith("region:")).slice(0, 12),
        baseModel: extractBaseModelFromTags(tags),
        safetensorsCount,
        previewUrl: pickPreviewFromSiblings(id, siblings),
      };
    })
    .filter((item) => item.safetensorsCount > 0);

  return {
    items,
    metadata: { nextCursor: parseNextCursor(res.headers.get("Link")) },
  };
}

export async function fetchHfModelDetail(
  repoInput: string,
  hfToken = "",
  fetchImpl: typeof fetch = fetch,
): Promise<HfModelDetail> {
  const parsed = parseHfUrlOrRepo(repoInput);
  if (!parsed) {
    throw new Error("URL ou repositório Hugging Face inválido (use owner/repo).");
  }
  const { repoId } = parsed;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (hfToken.trim()) headers.Authorization = `Bearer ${hfToken.trim()}`;

  const [metaRes, readmeRes] = await Promise.all([
    fetchImpl(`https://huggingface.co/api/models/${repoId}?blobs=true`, {
      headers,
      signal: AbortSignal.timeout(15_000),
    }),
    fetchImpl(`https://huggingface.co/${repoId}/raw/main/README.md`, {
      headers: hfToken.trim() ? { Authorization: `Bearer ${hfToken.trim()}` } : {},
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null),
  ]);

  if (!metaRes.ok) {
    if (metaRes.status === 401 || metaRes.status === 403) {
      throw new Error(
        `Repositório Hugging Face restrito (HTTP ${metaRes.status}). Configure seu Hugging Face Token em Configurações.`,
      );
    }
    throw new Error(`Hugging Face HTTP ${metaRes.status} ao carregar ${repoId}`);
  }

  const m = (await metaRes.json()) as Record<string, unknown>;
  const tags = Array.isArray(m.tags) ? m.tags.filter((t): t is string => typeof t === "string") : [];
  const cardData = (m.cardData && typeof m.cardData === "object" ? m.cardData : {}) as Record<
    string,
    unknown
  >;
  const siblings = Array.isArray(m.siblings)
    ? (m.siblings as Array<{ rfilename?: string; size?: number; lfs?: { sha256?: string; size?: number } }>)
    : [];

  const files: HfRepoFile[] = siblings
    .filter((s) => typeof s.rfilename === "string" && /\.(safetensors|pt|ckpt)$/i.test(s.rfilename))
    .map((s) => {
      const rfilename = String(s.rfilename);
      return {
        rfilename,
        sizeBytes: Number(s.lfs?.size ?? s.size ?? 0) || undefined,
        sha256: typeof s.lfs?.sha256 === "string" ? s.lfs.sha256.toLowerCase() : undefined,
        downloadUrl: `https://huggingface.co/${repoId}/resolve/main/${encodeHfPath(rfilename)}`,
      };
    });

  const images: HfSampleMedia[] = [];
  const seenUrls = new Set<string>();
  const pushMedia = (url: string, type: "image" | "video") => {
    if (!url || seenUrls.has(url) || images.length >= 16) return;
    seenUrls.add(url);
    images.push({ url, type });
  };

  if (Array.isArray(cardData.widget)) {
    for (const w of cardData.widget as Array<{ output?: { url?: string } }>) {
      const u = w?.output?.url;
      if (typeof u === "string" && u) {
        pushMedia(u, /\.(mp4|webm)(\?|$)/i.test(u) ? "video" : "image");
      }
    }
  }
  for (const s of siblings) {
    if (typeof s.rfilename !== "string") continue;
    if (/\.(png|jpg|jpeg|webp)$/i.test(s.rfilename)) {
      pushMedia(`https://huggingface.co/${repoId}/resolve/main/${encodeHfPath(s.rfilename)}`, "image");
    } else if (/\.(mp4|webm)$/i.test(s.rfilename)) {
      pushMedia(`https://huggingface.co/${repoId}/resolve/main/${encodeHfPath(s.rfilename)}`, "video");
    }
  }

  const cardBase = cardData.base_model;
  const baseModel =
    (typeof cardBase === "string" && cardBase) ||
    (Array.isArray(cardBase) && typeof cardBase[0] === "string" ? cardBase[0] : "") ||
    extractBaseModelFromTags(tags);

  const instancePrompt = cardData.instance_prompt;
  const trainedWords =
    typeof instancePrompt === "string" && instancePrompt.trim() ? [instancePrompt.trim()] : [];

  const readmeRaw = readmeRes?.ok ? await readmeRes.text() : "";
  const readme = stripYamlFrontmatter(readmeRaw);

  return {
    id: String(m.id ?? repoId),
    author: String(m.author ?? repoId.split("/")[0] ?? ""),
    sha: String(m.sha ?? ""),
    downloads: Number(m.downloads ?? 0),
    likes: Number(m.likes ?? 0),
    gated: Boolean(m.gated),
    lastModified: String(m.lastModified ?? ""),
    tags: tags.filter((t) => !t.startsWith("region:")).slice(0, 12),
    baseModel,
    safetensorsCount: files.length,
    previewUrl: images.find((i) => i.type === "image")?.url ?? null,
    trainedWords,
    readme,
    files,
    images,
  };
}
