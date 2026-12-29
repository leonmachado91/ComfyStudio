import { defineServerExtension, executeOutpaintJob, setLoraGalleryFirstStrength } from "#studio/sdk";
const TRIGGER =
  "Outpaint the image: replace the solid gray areas with a seamless continuation of the scene, keeping the existing picture unchanged.";

export default defineServerExtension({
  execute(ctx) {
    return executeOutpaintJob(ctx, {
      trigger: TRIGGER,
      preserveResolution: true,
      defaultStrength: 0.5,
      defaultFeather: 24,
      maskGrowPx: 2,
      useNativeSnapback: true,
      configureGraph({ graph, canvasComfyName, maskComfyName, prompt, plan, strength, feather, params }) {
        graph["8"].inputs.image = canvasComfyName;
        graph["9"].inputs.image = maskComfyName;
        graph["11"].inputs.text = prompt;
        setLoraGalleryFirstStrength(graph, "3", strength, "ideogram-4.6\\technical\\ideogram-4.6-dev-outpaint.safetensors");
        graph["13"].inputs.width = plan.canvasW;
        graph["13"].inputs.height = plan.canvasH;
        graph["18"].inputs.width = plan.canvasW;
        graph["18"].inputs.height = plan.canvasH;
        graph["22"].inputs.change_threshold = 255.0;
        graph["22"].inputs.blur = 0.0;
        graph["22"].inputs.feather = feather;
        graph["22"].inputs.shade_match = params.tone_match !== false;
      },
    });
  },
});
