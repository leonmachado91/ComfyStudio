import { defineServerExtension } from "#studio/sdk";
export default defineServerExtension({
  validate({ app }) {
    const classes = new Set(Object.values(app.graph).map((n) => n.class_type));
    const missing = ["H3R360CanvasFromPhoto", "H3R360Harmonize"].filter((c) => !classes.has(c));
    return missing.map((cls) => ({
      level: "error" as const,
      code: "h3_360_node_missing",
      message: `Grafo 360° ERP sem nó obrigatório '${cls}'.`,
    }));
  },

  prepareGraph({ graph, params }) {
    const yaw = Number(params.yaw_deg ?? 0);
    const pitch = Number(params.pitch_deg ?? 0);
    const fov = Number(params.h_fov_deg ?? 75);
    const canvasNode = graph["3601"];
    if (canvasNode) {
      canvasNode.inputs.yaw_deg = Number.isFinite(yaw) ? Math.max(-180, Math.min(180, yaw)) : 0;
      canvasNode.inputs.pitch_deg = Number.isFinite(pitch) ? Math.max(-90, Math.min(90, pitch)) : 0;
      canvasNode.inputs.h_fov_deg = Number.isFinite(fov) ? Math.max(30, Math.min(140, fov)) : 75;
    }
    return graph;
  },

  onOutput(artifact) {
    return {
      ...artifact,
      params: {
        ...artifact.params,
        projection: "equirectangular",
        aspect_ratio: "2:1",
      },
    };
  },

  registerRoutes(router, ctx) {
    router.get("/info", (_req, res) => {
      const count = ctx.store.listOutputs({ appId: ctx.app.manifest.id, limit: 200 }).length;
      res.json(200, {
        ok: true,
        appId: ctx.app.manifest.id,
        projection: "equirectangular",
        panoramaCount: count,
        defaultFov: Number((ctx.app.manifest.ext_config?.defaultFov as number | undefined) ?? 75),
      });
    });
  },
});
