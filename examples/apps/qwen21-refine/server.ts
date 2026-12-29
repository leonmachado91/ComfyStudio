import { defineServerExtension, resolveSourceDims } from "#studio/sdk";
const MAX_QWEN_REFINE_SIDE = 3072;

const FIX_LORA = "qwen-image-2.1\\utility\\qwen2.1-detail-fix-2.0.safetensors";
const RESTORE_LORA = "qwen-image-2.1\\utility\\qwen-image-2.1-restore.safetensors";
const HQ_LORA = "qwen-image-2.1\\utility\\High quality.safetensors";

const REFINE_LORAS = new Set([FIX_LORA, RESTORE_LORA, HQ_LORA]);

const DEFAULT_FIX_PROMPT =
  "Refine the visual clarity and structural fidelity of <image1>, strictly preserving its original medium and visual style. Eliminate synthetic AI artifacts, unnatural smoothness, compression noise, and edge distortion while correcting minor anatomical or micro-detail flaws. Sharpen natural textures in skin, hair, eyes, fabrics, and surfaces while keeping composition, lighting, colors, and subject identity unchanged.";

const DEFAULT_RESTORE_PROMPT =
  "Restore the photo: remove blur, noise, and compression artifacts and recover sharp, natural detail, keeping the same composition, people, lighting, and colors.";

const DEFAULT_HQ_PROMPT =
  "high quality. Refine and restore <image1> to crisp high definition, sharpening skin, hair, eyes, fabrics, and surface textures while removing blur, noise, and compression artifacts. Keep exact composition, framing, colors, lighting, and subject identity unchanged.";


export default defineServerExtension({
  prepareGraph({ graph, params, mediaRefs, store }) {
    const loraMode = String(params.refine_lora ?? "restore");
    const rawStrength = Number(params.refine_strength ?? 1.0);
    const strength = Number.isFinite(rawStrength) ? Math.max(0, Math.min(1.5, rawStrength)) : 1.0;

    const selectedLora =
      loraMode === "fix2" ? FIX_LORA : loraMode === "hq" ? HQ_LORA : RESTORE_LORA;

    if (graph["3"]?.class_type === "LeonLoraGallery") {
      let existing: Array<{ name: string; enabled: boolean; strength: number; strength_model: number; strength_clip?: number }> = [];
      try {
        const parsed = JSON.parse(String(graph["3"].inputs.stack_json ?? "[]"));
        if (Array.isArray(parsed)) existing = parsed;
      } catch {
        existing = [];
      }
      // Keep any prepended speed-profile or user LoRAs while replacing the base refine LoRA
      const prefix = existing.filter((e) => !REFINE_LORAS.has(e.name));
      if (loraMode !== "none" && strength > 0) {
        prefix.push({
          name: selectedLora,
          enabled: true,
          strength,
          strength_model: strength,
        });
      }
      graph["3"].inputs.stack_json = JSON.stringify(prefix);
      graph["3"].inputs.apply_mode = "auto";
    }

    const userPrompt = String(params.prompt ?? "").trim();
    if (graph["8"]) {
      if (!userPrompt) {
        graph["8"].inputs.prompt =
          loraMode === "fix2"
            ? DEFAULT_FIX_PROMPT
            : loraMode === "hq"
              ? DEFAULT_HQ_PROMPT
              : DEFAULT_RESTORE_PROMPT;
      } else if (loraMode === "hq") {
        graph["8"].inputs.prompt = /\bhigh quality\b/i.test(userPrompt)
          ? userPrompt
          : `high quality. ${userPrompt}`;
      } else {
        graph["8"].inputs.prompt = userPrompt;
      }

      // 1x native resolution; cap only oversized inputs above MAX_QWEN_REFINE_SIDE
      const dims = resolveSourceDims(mediaRefs, store);
      if (dims) {
        const w32 = Math.max(32, Math.floor(dims.width / 32) * 32);
        const h32 = Math.max(32, Math.floor(dims.height / 32) * 32);
        if (Math.max(w32, h32) <= MAX_QWEN_REFINE_SIDE) {
          graph["8"].inputs.resolution = 0;
        } else {
          const areaSide = Math.max(512, Math.min(MAX_QWEN_REFINE_SIDE, Math.round(Math.sqrt(dims.width * dims.height) / 32) * 32));
          graph["8"].inputs.resolution = areaSide;
        }
      } else {
        graph["8"].inputs.resolution = 0;
      }
    }

    return graph;
  },
});
