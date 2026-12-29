import { applySecurityHeaders, sendJson } from "../http.ts";
import { buildAppMetricEstimate } from "../metrics.ts";
import { SYSTEM_PROMPT_TEMPLATES } from "../prompt-seeds.ts";
import type { RouteHandler } from "./context.ts";

export const handleSystemRoutes: RouteHandler = async ({
  req,
  res,
  url,
  method,
  pathname,
  comfy,
  registry,
  store,
  sseClients,
}) => {
  if (method === "GET" && pathname === "/api/ping") {
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (method === "GET" && pathname === "/api/health") {
    let comfyStats = null;
    let comfyOnline = false;
    try {
      comfyStats = await comfy.getSystemStats(2500);
      comfyOnline = true;
    } catch {
      comfyOnline = false;
    }
    const apps = registry.list();
    sendJson(res, 200, {
      ok: true,
      comfy: {
        online: comfyOnline,
        url: comfy.getBaseUrl(),
        version: comfyStats?.system.comfyui_version ?? null,
        devices: comfyStats?.devices ?? [],
      },
      apps: {
        total: apps.length,
        ready: apps.filter((a) => a.status === "ready").length,
        degraded: apps.filter((a) => a.status === "degraded").length,
        broken: apps.filter((a) => a.status === "broken").length,
      },
    });
    return true;
  }

  if (method === "GET" && pathname === "/api/events") {
    res.writeHead(
      200,
      applySecurityHeaders({
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      }),
    );
    res.write(`event: ready\ndata: ${JSON.stringify({ ok: true })}\n\n`);
    sseClients.add(res);
    req.on("close", () => sseClients.delete(res));
    res.on("error", () => sseClients.delete(res));
    return true;
  }

  if (method === "GET" && pathname === "/api/system-prompt-templates") {
    sendJson(res, 200, { templates: SYSTEM_PROMPT_TEMPLATES });
    return true;
  }

  if (method === "GET" && pathname === "/api/metrics/estimates") {
    const appId = url.searchParams.get("appId")?.trim() ?? "";
    const jobsList = store.listJobs(300);
    if (appId) {
      sendJson(res, 200, { estimate: buildAppMetricEstimate(appId, jobsList) });
      return true;
    }
    const estimates = registry
      .list()
      .map((app) => buildAppMetricEstimate(app.manifest.id, jobsList));
    sendJson(res, 200, { estimates });
    return true;
  }

  if (method === "GET" && pathname === "/api/metrics/summary") {
    const jobsList = store.listJobs(300);
    const estimates = registry
      .list()
      .map((app) => ({
        name: app.manifest.short_name ?? app.manifest.name,
        group: app.manifest.group,
        ...buildAppMetricEstimate(app.manifest.id, jobsList),
      }))
      .filter((e) => e.sampleCount > 0)
      .sort((a, b) => b.sampleCount - a.sampleCount);
    sendJson(res, 200, { estimates });
    return true;
  }

  if (method === "GET" && pathname === "/api/latents") {
    const studioOutputs = store
      .listOutputs({ kind: "video", limit: 200 })
      .filter((o) => Boolean(o.latentRef))
      .map((o) => ({
        latentRef: o.latentRef!,
        outputId: o.id,
        appId: o.appId,
        prompt: o.prompt,
        width: o.width,
        height: o.height,
        createdAt: o.createdAt,
        videoUrl: `/api/outputs/${o.id}/file`,
      }));
    let comfyFiles: string[] = [];
    try {
      const info = await comfy.getObjectInfo(["LoadAVLatent"]);
      const raw = info.LoadAVLatent?.input?.required?.latent;
      if (Array.isArray(raw) && Array.isArray(raw[0])) {
        comfyFiles = raw[0].filter(
          (x): x is string => typeof x === "string" && !x.startsWith("(no "),
        );
      }
    } catch {
      // ComfyUI offline — still return recorded Studio outputs.
    }
    sendJson(res, 200, { studioOutputs, comfyFiles });
    return true;
  }

  return false;
};
