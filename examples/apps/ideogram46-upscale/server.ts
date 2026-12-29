import { defineServerExtension, resolveSourceDims, round32 } from "#studio/sdk";
const MAX_OUTPUT_MP = 32;
const MAX_KEEP_REF_MP = 1.5;



export default defineServerExtension({
  prepareGraph({ graph, params, mediaRefs, store }) {
    const rawScale = Number(params.scale ?? 2);
    const scale = Number.isFinite(rawScale) && rawScale >= 1 ? Math.min(8, rawScale) : 2;
    const dims = resolveSourceDims(mediaRefs, store);

    if (dims) {
      const srcMp = (dims.width * dims.height) / (1024 * 1024);
      let targetW = dims.width * scale;
      let targetH = dims.height * scale;
      const targetMp = (targetW * targetH) / (1024 * 1024);
      if (targetMp > MAX_OUTPUT_MP) {
        const clampRatio = Math.sqrt(MAX_OUTPUT_MP / targetMp);
        targetW *= clampRatio;
        targetH *= clampRatio;
      }
      const w = round32(targetW);
      const h = round32(targetH);

      if (graph["13"]) {
        graph["13"].inputs.width = w;
        graph["13"].inputs.height = h;
      }
      if (graph["18"]) {
        graph["18"].inputs.width = w;
        graph["18"].inputs.height = h;
      }

      // Use original resolution for small/medium images; cap reference conditioning at 1.5 MP for VRAM safety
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
