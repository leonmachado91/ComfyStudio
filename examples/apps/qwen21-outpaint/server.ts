import { defineServerExtension, executeOutpaintJob, setLoraGalleryFirstStrength } from "#studio/sdk";
const TRIGGER =
  "Outpaint the image: replace the solid gray areas with a seamless continuation of the scene, keeping the existing picture unchanged.";

export default defineServerExtension({
  execute(ctx) {
    return executeOutpaintJob(ctx, {
      trigger: TRIGGER,
      preserveResolution: true,
      defaultStrength: 1.0,
      defaultFeather: 20,
      maskGrowPx: 2,
      useNativeSnapback: false,
      toneMatchDefault: false,
      configureGraph({ graph, canvasComfyName, prompt, strength }) {
        graph["7"].inputs.image = canvasComfyName;
        graph["8"].inputs.prompt = prompt;
        graph["8"].inputs.resolution = 0;
        setLoraGalleryFirstStrength(graph, "3", strength, "qwen-image-2.1\\technical\\qwen-image-2.1-outpaint-v2.safetensors");
      },
    });
  },
});
