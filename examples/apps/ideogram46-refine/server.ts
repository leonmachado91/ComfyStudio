import { defineServerExtension, floor32, resolveSourceDims } from "#studio/sdk";
const MAX_REFINE_MP = 12;
const MAX_KEEP_REF_MP = 2.0;

const HQ_LORA = "ideogram-4.6\\technical\\HighQuality-ID46-beta.safetensors";
const RSTRX_LORA = "ideogram-4.6\\technical\\ID4.6_Up_lora.safetensors";

const DEFAULT_HQ_PROMPT =
  "high quality. Refine and enhance the visual fidelity of image 1, restoring sharp natural detail, clean contours, and coherent textures while eliminating blur, compression artifacts, and defects. Keep composition, subject identity, lighting, and colors unchanged.";
const DEFAULT_RSTRX_PROMPT =
  "RSTRX. Restore and refine this image to high quality: make it sharp, remove blur, noise, compression artifacts, and generation defects, and bring back natural fine detail and texture. Keep composition, identity, lighting, and colors unchanged.";



export default defineServerExtension({
  prepareGraph({ graph, params, mediaRefs, store }) {
    const loraMode = String(params.refine_lora ?? "hq");
    const rawStrength = Number(params.hq_strength ?? 0.9);
    const strength = Number.isFinite(rawStrength) ? Math.max(0, Math.min(1.5, rawStrength)) : 0.9;
    const isRstrx = loraMode === "rstrx";
    const selectedLora = isRstrx ? RSTRX_LORA : HQ_LORA;

    if (graph["212"]?.class_type === "LeonLoraGallery") {
      let existing: Array<{ name: string; enabled: boolean; strength: number; strength_model: number; strength_clip?: number }> = [];
      try {
        const parsed = JSON.parse(String(graph["212"].inputs.stack_json ?? "[]"));
        if (Array.isArray(parsed)) existing = parsed;
      } catch {
        existing = [];
      }
      // Replace the trailing default refine LoRA while keeping any prepended speed-profile or user LoRAs
      const prefix = existing.filter((e) => e.name !== HQ_LORA && e.name !== RSTRX_LORA);
      if (loraMode !== "none" && strength > 0) {
        prefix.push({
          name: selectedLora,
          enabled: true,
          strength,
          strength_model: strength,
        });
      }
      graph["212"].inputs.stack_json = JSON.stringify(prefix);
      graph["212"].inputs.apply_mode = "auto";
    }

    const userPrompt = String(params.prompt ?? "").trim();
    if (graph["11"]) {
      if (!userPrompt) {
        graph["11"].inputs.text = isRstrx ? DEFAULT_RSTRX_PROMPT : DEFAULT_HQ_PROMPT;
      } else if (isRstrx) {
        graph["11"].inputs.text = /^RSTRX\b/i.test(userPrompt) ? userPrompt : `RSTRX. ${userPrompt}`;
      } else if (loraMode === "hq") {
        graph["11"].inputs.text = /\bhigh quality\b/i.test(userPrompt) ? userPrompt : `high quality. ${userPrompt}`;
      } else {
        graph["11"].inputs.text = userPrompt;
      }
    }

    const dims = resolveSourceDims(mediaRefs, store);
    if (dims) {
      const srcMp = (dims.width * dims.height) / (1024 * 1024);
      let targetW = dims.width;
      let targetH = dims.height;
      if (srcMp > MAX_REFINE_MP) {
        const clampRatio = Math.sqrt(MAX_REFINE_MP / srcMp);
        targetW *= clampRatio;
        targetH *= clampRatio;
      }
      const w = floor32(targetW);
      const h = floor32(targetH);

      if (graph["13"]) {
        graph["13"].inputs.width = w;
        graph["13"].inputs.height = h;
      }
      if (graph["304"]) {
        graph["304"].inputs.width = w;
        graph["304"].inputs.height = h;
      }

      if (graph["12"]) {
        if (srcMp <= MAX_KEEP_REF_MP) {
          graph["12"].inputs.resolution = "keep resolution";
          delete graph["12"].inputs["resolution.megapixels"];
        } else {
          graph["12"].inputs.resolution = "resize";
          graph["12"].inputs["resolution.megapixels"] = MAX_KEEP_REF_MP;
        }
      }
    }

    return graph;
  },
});
