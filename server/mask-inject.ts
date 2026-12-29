import type { ComfyPromptGraph, MaskTarget, MediaRef } from "./types.ts";

function comfyImagePath(ref: MediaRef): string {
  const sub = (ref.comfySubfolder ?? "").replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
  return sub ? `${sub}/${ref.comfyFilename}` : String(ref.comfyFilename);
}

/**
 * Injects a native ComfyUI latent inpaint + feathered composite branch only when
 * the request actually carries a mask upload (role: "mask"). Avoids leaving an
 * empty LoadImage node in unmasked edit graphs and ensures SetLatentNoiseMask
 * wraps a VAEEncode of the real base image rather than a zeroed empty latent.
 */
export function injectMaskInpaint(
  graph: ComfyPromptGraph,
  target: MaskTarget | undefined,
  maskRef: MediaRef | undefined,
  options: { expand?: number; blurRadius?: number } = {},
): void {
  if (!target || !maskRef?.comfyFilename) return;

  const expand = Math.round(Number(options.expand ?? 8));
  const blurRadius = Math.max(0, Number(options.blurRadius ?? 12));

  let nextId = 9500;
  const alloc = () => {
    while (graph[String(nextId)]) nextId += 1;
    const id = String(nextId);
    nextId += 1;
    return id;
  };

  for (const override of target.disable_when_masked ?? []) {
    const node = graph[override.node];
    if (node) {
      node.inputs[override.field] = override.value;
    }
  }

  const loadMaskId = alloc();
  graph[loadMaskId] = {
    class_type: "LoadImage",
    inputs: { image: comfyImagePath(maskRef) },
  };

  const rawMaskId = alloc();
  graph[rawMaskId] = {
    class_type: "ImageToMask",
    inputs: { image: [loadMaskId, 0], channel: "red" },
  };

  const blurMaskId = alloc();
  graph[blurMaskId] = {
    class_type: "GrowMaskWithBlur",
    inputs: {
      mask: [rawMaskId, 0],
      expand,
      incremental_expandrate: 0.0,
      tapered_corners: true,
      flip_input: false,
      blur_radius: blurRadius,
      lerp_alpha: 1.0,
      decay_factor: 1.0,
    },
  };

  let effectiveMaskRef: [string, number] = [blurMaskId, 0];
  let baseImageRef: [string, number] = [target.image_source.node, target.image_source.output];

  if (target.width_source && target.height_source) {
    const scaledImgId = alloc();
    graph[scaledImgId] = {
      class_type: "ImageScale",
      inputs: {
        image: baseImageRef,
        upscale_method: "lanczos",
        width: [target.width_source.node, target.width_source.output],
        height: [target.height_source.node, target.height_source.output],
        crop: "disabled",
      },
    };
    baseImageRef = [scaledImgId, 0];

    const maskImgId = alloc();
    graph[maskImgId] = {
      class_type: "MaskToImage",
      inputs: { mask: effectiveMaskRef },
    };
    const scaledMaskImgId = alloc();
    graph[scaledMaskImgId] = {
      class_type: "ImageScale",
      inputs: {
        image: [maskImgId, 0],
        upscale_method: "bilinear",
        width: [target.width_source.node, target.width_source.output],
        height: [target.height_source.node, target.height_source.output],
        crop: "disabled",
      },
    };
    const alignedMaskId = alloc();
    graph[alignedMaskId] = {
      class_type: "ImageToMask",
      inputs: { image: [scaledMaskImgId, 0], channel: "red" },
    };
    effectiveMaskRef = [alignedMaskId, 0];
  }

  if (target.mode === "h3_av_inpaint") {
    if (!target.latent_source || !target.vae_source) return;
    const injectId = alloc();
    graph[injectId] = {
      class_type: "H3InjectVideoLatent",
      inputs: {
        av_latent: [target.latent_source.node, target.latent_source.output],
        images: baseImageRef,
        vae: [target.vae_source.node, target.vae_source.output],
      },
    };
    const setAvMaskId = alloc();
    graph[setAvMaskId] = {
      class_type: "MiniMaxH3SetAVNoiseMask",
      inputs: {
        latent: [injectId, 0],
        video_mask: effectiveMaskRef,
      },
    };
    const consumers = [
      ...(target.latent_consumer ? [target.latent_consumer] : []),
      ...(target.latent_consumers ?? []),
    ];
    for (const consumer of consumers) {
      const node = graph[consumer.node];
      if (node) {
        node.inputs[consumer.input] = [setAvMaskId, 0];
      }
    }
    return;
  }

  if (!target.vae_source) {
    return;
  }

  const vaeEncId = alloc();
  graph[vaeEncId] = {
    class_type: "VAEEncode",
    inputs: {
      pixels: baseImageRef,
      vae: [target.vae_source.node, target.vae_source.output],
    },
  };

  const setNoiseMaskId = alloc();
  graph[setNoiseMaskId] = {
    class_type: "SetLatentNoiseMask",
    inputs: {
      samples: [vaeEncId, 0],
      mask: effectiveMaskRef,
    },
  };

  const latentConsumers = [
    ...(target.latent_consumer ? [target.latent_consumer] : []),
    ...(target.latent_consumers ?? []),
  ];
  for (const consumer of latentConsumers) {
    const node = graph[consumer.node];
    if (node) {
      node.inputs[consumer.input] = [setNoiseMaskId, 0];
    }
  }

  const compositeConsumers = target.composite_consumers ?? [];
  if (target.decoded_source && compositeConsumers.length > 0) {
    const compositeId = alloc();
    graph[compositeId] = {
      class_type: "ImageCompositeMasked",
      inputs: {
        destination: baseImageRef,
        source: [target.decoded_source.node, target.decoded_source.output],
        x: 0,
        y: 0,
        resize_source: true,
        mask: effectiveMaskRef,
      },
    };

    for (const consumer of compositeConsumers) {
      const node = graph[consumer.node];
      if (node) {
        node.inputs[consumer.input] = [compositeId, 0];
      }
    }
  }
}
