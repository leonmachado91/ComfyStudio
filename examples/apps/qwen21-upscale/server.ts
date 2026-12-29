import { defineServerExtension, resolveSourceDims } from "#studio/sdk";
const MAX_QWEN_RESOLUTION = 4096;


export default defineServerExtension({
  prepareGraph({ graph, params, mediaRefs, store }) {
    const rawScale = Number(params.scale ?? 2);
    const scale = Number.isFinite(rawScale) && rawScale >= 1 ? Math.min(8, rawScale) : 2;
    const dims = resolveSourceDims(mediaRefs, store);

    if (dims && graph["8"]) {
      const targetArea = dims.width * dims.height * scale * scale;
      const side = Math.round(Math.sqrt(targetArea) / 32) * 32;
      graph["8"].inputs.resolution = Math.max(512, Math.min(MAX_QWEN_RESOLUTION, side));
    }
    return graph;
  },
});
