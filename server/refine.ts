import fs from "node:fs";
import path from "node:path";
import { ensureResizedVariant } from "./media.ts";
import { classifyRefKind, orderImageRefsForModel, resolveMentions } from "./mentions.ts";
import type { StudioStore } from "./store.ts";
import type { LoadedApp, MediaRef, StudioSettings } from "./types.ts";

export interface RefineInput {
  prompt: string;
  app: LoadedApp;
  settings: StudioSettings;
  systemPromptOverride?: string | null;
  multimodalOverride?: boolean | null;
  mediaRefs?: MediaRef[];
  store?: StudioStore;
  uploadsCacheDir?: string;
  pythonExe?: string;
  fetchImpl?: typeof fetch;
}

export interface RefineResult {
  refinedPrompt: string;
  provider: "local" | "openai_compatible";
  model: string;
}

const DEFAULT_SYSTEM_PROMPT =
  "Refine the user idea into a single clear, detailed English prompt suitable for image generation. Describe subject, composition, lighting, colors, medium, and texture concisely. Return ONLY the refined prompt text with no quotes, preamble, or commentary.";

export function resolveEndpoint(settings: StudioSettings): {
  baseUrl: string;
  model: string;
  apiKey: string;
  provider: "local" | "openai_compatible";
} {
  const { refine } = settings;
  if (refine.provider === "openai_compatible") {
    return {
      provider: "openai_compatible",
      baseUrl: refine.openaiBaseUrl.replace(/\/+$/, ""),
      model: refine.openaiModel.trim(),
      apiKey: refine.openaiApiKey.trim(),
    };
  }
  return {
    provider: "local",
    baseUrl: refine.localBaseUrl.replace(/\/+$/, ""),
    model: refine.localModel.trim(),
    apiKey: "",
  };
}

export function buildChatCompletionsUrl(baseUrl: string): string {
  if (/\/chat\/completions$/i.test(baseUrl)) return baseUrl;
  return `${baseUrl}/chat/completions`;
}

export async function refinePrompt(input: RefineInput): Promise<RefineResult> {
  const rawPrompt = input.prompt.trim();
  if (!rawPrompt) {
    throw new Error("Escreva uma ideia ou prompt antes de refinar.");
  }

  const target = resolveEndpoint(input.settings);
  if (!target.baseUrl) {
    throw new Error(
      target.provider === "local"
        ? "Configure o endereço do LLM local em Configurações → Refine LLM."
        : "Configure o endpoint OpenAI-compatible em Configurações → Refine LLM.",
    );
  }
  if (!target.model) {
    throw new Error("Configure o nome do modelo em Configurações → Refine LLM.");
  }

  const overrideSys =
    input.systemPromptOverride !== undefined
      ? input.systemPromptOverride
      : input.store?.getAppOverride(input.app.manifest.id)?.refineSystemPrompt;
  const overrideMm =
    input.multimodalOverride !== undefined
      ? input.multimodalOverride
      : input.store?.getAppOverride(input.app.manifest.id)?.refineMultimodal;
  let systemPrompt =
    (typeof overrideSys === "string" && overrideSys.trim() ? overrideSys.trim() : null) ??
    input.app.manifest.refine_system_prompt?.trim() ??
    DEFAULT_SYSTEM_PROMPT;
  const isMultimodal =
    overrideMm !== null && overrideMm !== undefined
      ? overrideMm
      : Boolean(input.app.manifest.refine_multimodal);
  const allRefs = input.mediaRefs ?? [];
  const promptForLlm = resolveMentions(rawPrompt, allRefs, input.app.manifest.mention_format);
  type ContentPart =
    | { type: "text"; text: string }
    | { type: "image_url"; image_url: { url: string } };
  const parts: ContentPart[] = [];

  if (isMultimodal && allRefs.length > 0 && input.store) {
    const cacheDir = input.uploadsCacheDir;
    const pythonExe = input.pythonExe;
    const allOrderedImages = orderImageRefsForModel(allRefs).filter(
      (ref) => classifyRefKind(ref) === "image",
    );
    // Keep source + style_ref intact up to 6 total images so style references are never dropped.
    const maxImages = 6;
    let orderedImages = allOrderedImages;
    if (allOrderedImages.length > maxImages) {
      const pinned = allOrderedImages.filter((r) => r.role === "source" || r.role === "style_ref");
      const regularBudget = Math.max(0, maxImages - pinned.length);
      const regular = allOrderedImages
        .filter((r) => r.role !== "source" && r.role !== "style_ref")
        .slice(0, regularBudget);
      orderedImages = orderImageRefsForModel([...pinned, ...regular]);
    }
    const maskRef = allRefs.find((ref) => ref.role === "mask");

    const loadDataUrl = async (ref: MediaRef, isMask: boolean): Promise<string | null> => {
      const upload = input.store!.getUpload(ref.id);
      if (!upload) return null;
      const absPath = input.store!.resolveUploadPath(upload.relativePath);
      if (!absPath || !fs.existsSync(absPath)) return null;
      let targetPath = absPath;
      let targetMime = upload.mimeType;
      if (!isMask && cacheDir && pythonExe) {
        try {
          const resized = await ensureResizedVariant({
            sourcePath: absPath,
            cacheDir: path.join(cacheDir),
            uploadId: upload.id,
            originalFileName: upload.fileName,
            originalMimeType: upload.mimeType,
            width: upload.width,
            height: upload.height,
            maxMp: 0.8,
            maxSide: 1024,
            pythonExe,
          });
          targetPath = resized.path;
          targetMime = resized.mimeType;
        } catch {
          // keep original if resize unavailable
        }
      }
      const bytes = fs.readFileSync(targetPath);
      return `data:${targetMime};base64,${bytes.toString("base64")}`;
    };

    const appAcceptsMediaRefs =
      input.app.manifest.modules.some(
        (m) =>
          m.kind === "media_refs" ||
          m.kind === "keyframes" ||
          m.kind === "upscale_video" ||
          m.kind === "upscale_image",
      ) || input.app.manifest.group === "image-edit";
    const attachedStyleTokens: string[] = [];
    let hasRefineOnlyStyleRef = false;
    let idx = 0;
    for (const ref of orderedImages) {
      const dataUrl = await loadDataUrl(ref, false);
      if (!dataUrl) continue;
      idx += 1;
      if (!appAcceptsMediaRefs) {
        let roleHint: string;
        if (ref.role === "style_ref") {
          const extraLabel = ref.label ? ` — ${ref.label}` : "";
          roleHint = `Style reference ${idx} (STYLE REFERENCE ONLY${extraLabel}: extract ONLY palette, lighting, contrast, texture, rendering medium, and atmosphere; DO NOT copy the subject, pose, composition, or layout)`;
          hasRefineOnlyStyleRef = true;
        } else {
          roleHint = `Visual reference ${idx} (guide for AI Refine only — use it to understand the user's intent, subject, mood, or look)`;
        }
        parts.push({ type: "text", text: `${roleHint}:` });
        parts.push({ type: "image_url", image_url: { url: dataUrl } });
        continue;
      }
      const tokenLabel = (input.app.manifest.mention_format?.image ?? "image {n}").replace("{n}", String(idx));
      let roleHint: string;
      if (ref.role === "source") {
        roleHint = " (base image to edit)";
      } else if (ref.role === "style_ref") {
        const extraLabel = ref.label ? ` — ${ref.label}` : "";
        roleHint = ` (STYLE REFERENCE ONLY${extraLabel}: extract ONLY palette, lighting, contrast, texture, rendering medium, and atmosphere; DO NOT copy the subject, pose, composition, or layout from ${tokenLabel})`;
        attachedStyleTokens.push(tokenLabel);
      } else {
        roleHint = " (reference image)";
      }
      parts.push({ type: "text", text: `${tokenLabel}${roleHint}:` });
      parts.push({ type: "image_url", image_url: { url: dataUrl } });
    }

    if (!appAcceptsMediaRefs && idx > 0) {
      systemPrompt = `${systemPrompt} IMPORTANT: The target generation model is TEXT-ONLY and will NOT receive any of these attached images. Translate all relevant visual details${hasRefineOnlyStyleRef ? " (and strictly style-only details from any STYLE REFERENCE ONLY image)" : ""} into vivid, standalone text. NEVER mention image numbers, picture tokens (<Picture 1>, image 1, etc.), or refer to "the reference image", "this photo", or "the attached image".`;
    } else if (attachedStyleTokens.length > 0) {
      systemPrompt = `${systemPrompt} When a reference image is labeled STYLE REFERENCE ONLY (${attachedStyleTokens.join(", ")}), extract strictly its visual style (color palette, lighting quality, contrast, grain/texture, rendering medium, and atmosphere), NEVER copy its subject, pose, or layout, and explicitly mention each style reference by its exact token (${attachedStyleTokens.join(", ")}) in the refined prompt.`;
    }

    if (maskRef) {
      const maskUrl = await loadDataUrl(maskRef, true);
      if (maskUrl) {
        parts.push({
          type: "text",
          text: "Mask image (WHITE = area to edit, BLACK = keep unchanged from the base image):",
        });
        parts.push({ type: "image_url", image_url: { url: maskUrl } });
      }
    }
  }

  const userContent =
    parts.length > 0
      ? [{ type: "text", text: promptForLlm }, ...parts]
      : promptForLlm;

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (target.apiKey) {
    headers.Authorization = `Bearer ${target.apiKey}`;
  }

  const doFetch = input.fetchImpl ?? fetch;
  const res = await doFetch(buildChatCompletionsUrl(target.baseUrl), {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: target.model,
      temperature: 0.4,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userContent },
      ],
    }),
    signal: AbortSignal.timeout(45_000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Erro no LLM de refino (HTTP ${res.status}): ${errText.slice(0, 240)}`);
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
  const refined = text.trim().replace(/^["'`]+|["'`]+$/g, "").trim();

  if (!refined) {
    throw new Error("O modelo de refino retornou uma resposta vazia.");
  }

  return {
    refinedPrompt: refined,
    provider: target.provider,
    model: target.model,
  };
}

export async function testRefineConnection(
  settings: StudioSettings,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; provider: string; model: string; sample: string }> {
  const target = resolveEndpoint(settings);
  if (!target.baseUrl) {
    throw new Error("Informe o URL base do provedor de refino.");
  }
  if (!target.model) {
    throw new Error("Informe o nome do modelo.");
  }

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (target.apiKey) {
    headers.Authorization = `Bearer ${target.apiKey}`;
  }

  const res = await fetchImpl(buildChatCompletionsUrl(target.baseUrl), {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: target.model,
      max_tokens: 24,
      temperature: 0,
      messages: [{ role: "user", content: "Reply with OK only." }],
    }),
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status}: ${body.slice(0, 200)}`);
  }

  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const sample = String(json.choices?.[0]?.message?.content ?? "").trim();
  return {
    ok: true,
    provider: target.provider,
    model: target.model,
    sample: sample || "OK",
  };
}
