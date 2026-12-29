import { defineServerExtension, executeOutpaintJob, setLoraGalleryFirstStrength } from "#studio/sdk";
const TRIGGER =
  "Outpaint <Picture 1>: replace the solid gray areas with a seamless continuation of the scene, keeping the existing picture unchanged. Scene:";

export default defineServerExtension({
  execute(ctx) {
    return executeOutpaintJob(ctx, {
      trigger: TRIGGER,
      preserveResolution: true,
      defaultStrength: 1.0,
      defaultFeather: 24,
      maskGrowPx: 2,
      useNativeSnapback: false,
      toneMatchDefault: true,
      configureGraph({ graph, canvasComfyName, prompt, plan, strength }) {
        graph["6"].inputs.image = canvasComfyName;
        graph["7"].inputs.prompt = prompt;
        graph["7"].inputs.width = plan.canvasW;
        graph["7"].inputs.height = plan.canvasH;
        setLoraGalleryFirstStrength(graph, "3", strength, "minimax-h3\\technical\\minimax-h3-image-outpaint.safetensors");
      },
    });
  },
});
