import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { isPromptPresetKind, PROMPT_CATEGORIES } from "./prompt-categories.ts";
import { buildChatCompletionsUrl, resolveEndpoint } from "./refine.ts";
import type {
  PresetMakerDraft,
  PresetMakerKeyframe,
  PresetMakerMessage,
  PromptPresetKind,
  StudioSettings,
} from "./types.ts";

const execFileAsync = promisify(execFile);

const CATEGORY_GUIDE = PROMPT_CATEGORIES.map(
  (c) => `- ${c.id}: ${c.label} (${c.group === "cinema" ? "Cinema Atlas" : "Biblioteca"})`,
).join("\n");

const PRESET_MAKER_SYSTEM_PROMPT = `You are a senior visual director and cinematographer helping build reusable prompt presets for ComfyStudio.
Your job is to deeply analyze attached reference images or video keyframes and extract ONLY reusable aesthetic/technical language — NEVER lock the preset to the specific person, object, text, or location shown in the reference.

Rules:
1. Separate subject from style: always use [Subject] (exact bracketed token) where a subject would sit.
2. Focus on actionable visual craft: color palette & temperature, contrast ratio & tonal curve, key/fill/rim lighting quality & direction, optics/lens/depth-of-field, grain/texture/surface finish, rendering medium, atmosphere, and composition rhythm.
3. Choose the single most fitting preset category from:
${CATEGORY_GUIDE}
   Use "style" for broad looks, "function" for editing/utility transforms, or the exact Cinema Atlas category when the reference is primarily about shot size, angle, movement, lens, lighting, composition, color look, atmosphere, visual technique, genre look, time/motion, or editing transition.
4. When video keyframes are attached or the user asks for video, also fill "promptVideo" describing motion cadence, light evolution, or camera movement (in English, using [Subject]). Otherwise set "promptVideo" to null.
5. Respect follow-up edits from the user across conversation turns and refine the current draft incrementally.
6. Reply strictly with ONE JSON object (no markdown prose outside JSON):
{
  "reply": "Short, natural Portuguese (BR) summary explaining what aesthetic elements you extracted or changed.",
  "draft": {
    "kind": "style",
    "title": "Short memorable name (2-5 words)",
    "description": "Concise PT-BR description (1 sentence).",
    "prompt": "Reusable English prompt using [Subject]...",
    "promptVideo": null,
    "families": ["image", "video"],
    "tags": ["lowercase", "tags"]
  },
  "warnings": []
}`;

function sanitizeSegment(raw: string): string | null {
  if (!raw || raw.includes("..") || raw.includes("/") || raw.includes("\\")) return null;
  if (!/^[a-zA-Z0-9._-]+$/.test(raw)) return null;
  return raw;
}

export function resolveSafeKeyframePath(
  cacheDir: string,
  uploadId: string,
  fileName: string,
): string | null {
  const safeId = sanitizeSegment(uploadId);
  const safeFile = sanitizeSegment(fileName);
  if (!safeId || !safeFile) return null;
  const root = path.resolve(cacheDir, "keyframes");
  const full = path.resolve(root, safeId, safeFile);
  if (!full.startsWith(root + path.sep)) return null;
  return full;
}

async function probeVideoDurationSec(videoPath: string): Promise<number> {
  try {
    const { stdout } = await execFileAsync(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        videoPath,
      ],
      { timeout: 15_000 },
    );
    const val = Number.parseFloat(stdout.trim());
    return Number.isFinite(val) && val > 0 ? val : 0;
  } catch {
    return 0;
  }
}

export async function extractVideoKeyframes(args: {
  videoPath: string;
  uploadId: string;
  cacheDir: string;
  count?: number;
}): Promise<PresetMakerKeyframe[]> {
  const safeId = sanitizeSegment(args.uploadId);
  if (!safeId) throw new Error("ID de vídeo inválido.");
  if (!fs.existsSync(args.videoPath)) throw new Error("Arquivo de vídeo ausente.");
  const count = Math.max(2, Math.min(6, Math.round(args.count ?? 5)));
  const outDir = path.resolve(args.cacheDir, "keyframes", safeId);
  fs.mkdirSync(outDir, { recursive: true });

  const duration = await probeVideoDurationSec(args.videoPath);
  const safeDuration = duration > 0.2 ? duration : count;
  const frames: PresetMakerKeyframe[] = [];

  for (let i = 0; i < count; i += 1) {
    const timeSec = Number(((safeDuration * (i + 0.5)) / count).toFixed(2));
    const fileName = `frame-${String(i + 1).padStart(2, "0")}.jpg`;
    const dst = path.join(outDir, fileName);
    if (!fs.existsSync(dst)) {
      await execFileAsync(
        "ffmpeg",
        [
          "-y",
          "-ss",
          String(timeSec),
          "-i",
          args.videoPath,
          "-frames:v",
          "1",
          "-vf",
          "scale='min(1024,iw)':-2",
          "-q:v",
          "3",
          dst,
        ],
        { timeout: 25_000 },
      );
    }
    if (fs.existsSync(dst) && fs.statSync(dst).size > 0) {
      frames.push({
        uploadId: safeId,
        fileName,
        index: i + 1,
        timeSec,
        url: `/api/preset-maker/keyframes/${encodeURIComponent(safeId)}/${encodeURIComponent(fileName)}`,
      });
    }
  }
  if (frames.length === 0) {
    throw new Error("Não foi possível extrair keyframes do vídeo com ffmpeg.");
  }
  return frames;
}

export interface ParsedPresetMakerResult {
  reply: string;
  draft: PresetMakerDraft | null;
  warnings: string[];
}

function normalizeDraft(raw: unknown): PresetMakerDraft | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const prompt = typeof r.prompt === "string" ? r.prompt.trim() : "";
  const title = typeof r.title === "string" ? r.title.trim() : "";
  if (!prompt && !title) return null;
  const kind: PromptPresetKind = isPromptPresetKind(typeof r.kind === "string" ? r.kind : null)
    ? (r.kind as PromptPresetKind)
    : "style";
  const promptVideo =
    typeof r.promptVideo === "string" && r.promptVideo.trim() ? r.promptVideo.trim() : null;
  const families = Array.isArray(r.families)
    ? r.families.map((x) => String(x).trim().toLowerCase()).filter(Boolean)
    : kind === "editing_transition" || kind === "camera_movement"
      ? ["video"]
      : ["image", "video"];
  const tags = Array.isArray(r.tags)
    ? r.tags.map((x) => String(x).trim().toLowerCase()).filter(Boolean).slice(0, 12)
    : [];
  return {
    kind,
    title: title.slice(0, 120) || "Novo Estilo",
    description: typeof r.description === "string" ? r.description.trim().slice(0, 400) : "",
    prompt,
    promptVideo,
    families: families.length > 0 ? families : ["image", "video"],
    tags,
  };
}

export function parsePresetMakerResponse(rawText: string): ParsedPresetMakerResult {
  const cleaned = rawText.trim();
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : cleaned;
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
      const draft = normalizeDraft(parsed.draft);
      const reply =
        typeof parsed.reply === "string" && parsed.reply.trim()
          ? parsed.reply.trim()
          : draft
            ? `Rascunho atualizado: ${draft.title}.`
            : cleaned;
      const warnings = Array.isArray(parsed.warnings)
        ? parsed.warnings.map((w) => String(w).trim()).filter(Boolean)
        : [];
      return { reply, draft, warnings };
    } catch {
      // fall through to plain text fallback
    }
  }
  return {
    reply: cleaned || "O modelo retornou uma resposta vazia.",
    draft: null,
    warnings: [],
  };
}

export interface PresetMakerChatImage {
  label: string;
  dataUrl: string;
  uploadId?: string;
}

export async function runPresetMakerChat(args: {
  settings: StudioSettings;
  messages: PresetMakerMessage[];
  images: PresetMakerChatImage[];
  currentDraft?: PresetMakerDraft | null;
  fetchImpl?: typeof fetch;
}): Promise<ParsedPresetMakerResult & { provider: "local" | "openai_compatible"; model: string }> {
  const target = resolveEndpoint(args.settings);
  if (!target.baseUrl) {
    throw new Error(
      target.provider === "local"
        ? "Configure o endereço do LLM local em Configurações → Refine LLM."
        : "Configure o endpoint OpenAI-compatible em Configurações → Refine LLM.",
    );
  }
  if (!target.model) {
    throw new Error("Configure o modelo em Configurações → Refine LLM.");
  }

  const chatMessages: Array<{ role: "system" | "user" | "assistant"; content: unknown }> = [
    { role: "system", content: PRESET_MAKER_SYSTEM_PROMPT },
  ];

  if (args.currentDraft) {
    chatMessages.push({
      role: "system",
      content: `Current draft preset state (preserve fields unless asked to change):\n${JSON.stringify(args.currentDraft)}`,
    });
  }

  const history = args.messages.slice(-12);
  history.forEach((msg, idx) => {
    const isLastUser = msg.role === "user" && idx === history.length - 1;
    if (isLastUser && args.images.length > 0) {
      const parts: Array<Record<string, unknown>> = [
        { type: "text", text: msg.text.trim() || "Analyze the attached visual references and create a reusable style preset." },
      ];
      for (const img of args.images) {
        parts.push({ type: "text", text: `${img.label}:` });
        parts.push({ type: "image_url", image_url: { url: img.dataUrl } });
      }
      chatMessages.push({ role: "user", content: parts });
    } else {
      chatMessages.push({ role: msg.role, content: msg.text });
    }
  });

  if (history.length === 0 && args.images.length > 0) {
    const parts: Array<Record<string, unknown>> = [
      { type: "text", text: "Analyze the attached visual references and create a reusable style preset." },
    ];
    for (const img of args.images) {
      parts.push({ type: "text", text: `${img.label}:` });
      parts.push({ type: "image_url", image_url: { url: img.dataUrl } });
    }
    chatMessages.push({ role: "user", content: parts });
  }

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (target.apiKey) {
    headers.Authorization = `Bearer ${target.apiKey}`;
  }

  const doFetch = args.fetchImpl ?? fetch;
  const res = await doFetch(buildChatCompletionsUrl(target.baseUrl), {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: target.model,
      temperature: 0.45,
      messages: chatMessages,
    }),
    signal: AbortSignal.timeout(75_000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Erro no assistente LLM (HTTP ${res.status}): ${errText.slice(0, 240)}`);
  }

  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
  };
  const content = json.choices?.[0]?.message?.content;
  const text =
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content.map((part) => part.text ?? "").join("")
        : "";
  if (!text.trim()) {
    throw new Error("O modelo retornou uma resposta vazia.");
  }

  const parsed = parsePresetMakerResponse(text);
  return {
    ...parsed,
    provider: target.provider,
    model: target.model,
  };
}
