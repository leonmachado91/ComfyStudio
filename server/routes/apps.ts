import { normalizeExtSubpath } from "../extensions/loader.ts";
import {
  applySecurityHeaders,
  readBinaryBody,
  readJsonBody,
  safeDecodeParam,
  sendJson,
} from "../http.ts";
import type { RouteHandler } from "./context.ts";

export const handleAppsRoutes: RouteHandler = async (ctx) => {
  const {
    req,
    res,
    url,
    method,
    pathname,
    registry,
    store,
    runner,
    extRouters,
    initialExtReady,
    revalidate,
    buildRuntimeContext,
    serializeApp,
  } = ctx;

  if (method === "GET" && pathname === "/api/apps") {
    const overrides = new Map(store.listAppOverrides().map((o) => [o.appId, o]));
    sendJson(res, 200, {
      apps: registry.list().map((app) => serializeApp(app, overrides.get(app.manifest.id))),
    });
    return true;
  }

  if (method === "POST" && pathname === "/api/apps/revalidate") {
    const apps = await revalidate();
    const overrides = new Map(store.listAppOverrides().map((o) => [o.appId, o]));
    sendJson(res, 200, {
      apps: apps.map((app) => serializeApp(app, overrides.get(app.manifest.id))),
    });
    return true;
  }

  const appConfigMatch = pathname.match(/^\/api\/apps\/([^/]+)\/config$/);
  if (appConfigMatch && method === "PATCH") {
    const appId = safeDecodeParam(appConfigMatch[1], "appId");
    const app = registry.get(appId);
    if (!app) {
      sendJson(res, 404, { error: "App não encontrado." });
      return true;
    }
    const body = (await readJsonBody(req)) as {
      refine_system_prompt?: string | null;
      refine_multimodal?: boolean | null;
    };
    const patch: { refineSystemPrompt?: string | null; refineMultimodal?: boolean | null } = {};
    if ("refine_system_prompt" in body) {
      patch.refineSystemPrompt =
        typeof body.refine_system_prompt === "string"
          ? body.refine_system_prompt.trim() || null
          : null;
    }
    if ("refine_multimodal" in body) {
      patch.refineMultimodal =
        typeof body.refine_multimodal === "boolean" ? body.refine_multimodal : null;
    }
    const saved = store.upsertAppOverride(appId, patch);
    if (saved.refineSystemPrompt === null && saved.refineMultimodal === null) {
      store.deleteAppOverride(appId);
      runner.notifyAppsUpdated(appId);
      sendJson(res, 200, { app: serializeApp(app, null) });
      return true;
    }
    runner.notifyAppsUpdated(appId);
    sendJson(res, 200, { app: serializeApp(app, saved) });
    return true;
  }

  if (appConfigMatch && method === "DELETE") {
    const appId = safeDecodeParam(appConfigMatch[1], "appId");
    const app = registry.get(appId);
    if (!app) {
      sendJson(res, 404, { error: "App não encontrado." });
      return true;
    }
    store.deleteAppOverride(appId);
    runner.notifyAppsUpdated(appId);
    sendJson(res, 200, { app: serializeApp(app, null) });
    return true;
  }

  const appExtMatch = pathname.match(/^\/api\/apps\/([^/]+)\/ext(?:\/(.*))?$/);
  if (appExtMatch) {
    await initialExtReady;
    const appId = safeDecodeParam(appExtMatch[1], "appId");
    const app = registry.get(appId);
    if (!app) {
      sendJson(res, 404, { error: "App não encontrado." });
      return true;
    }
    const subpath = normalizeExtSubpath(appExtMatch[2] ?? "/");
    if (!subpath) {
      sendJson(res, 400, { error: "Caminho de extensão inválido." });
      return true;
    }
    const router = extRouters.get(appId);
    const matched = router?.match(method, subpath);
    if (!matched) {
      sendJson(res, 404, { error: `Rota de extensão não encontrada: ${method} ${subpath}` });
      return true;
    }
    const readBuffer = (maxBytes = 10 * 1024 * 1024) => readBinaryBody(req, maxBytes);
    let statusCode = 200;
    const extRes = {
      status: (code: number) => {
        statusCode = code;
        return extRes;
      },
      json: (code: number, body: unknown) => sendJson(res, code || statusCode, body),
      bytes: (
        code: number,
        contentType: string,
        data: Buffer,
        headers: Record<string, string | number> = {},
      ) => {
        res.writeHead(
          code || statusCode,
          applySecurityHeaders({
            "Content-Type": contentType,
            "Content-Length": data.length,
            "Cache-Control": "no-store",
            ...headers,
          }),
        );
        res.end(data);
      },
      rawRes: res,
    };
    await matched.handler(
      {
        method,
        subpath,
        params: matched.params,
        query: url.searchParams,
        headers: req.headers,
        rawReq: req,
        readJson: async <T = unknown>(maxBytes = 2 * 1024 * 1024) => {
          const raw = await readBuffer(maxBytes);
          if (raw.length === 0) return {} as T;
          return JSON.parse(raw.toString("utf8")) as T;
        },
        readBuffer,
      },
      extRes,
      buildRuntimeContext(app),
    );
    return true;
  }

  const appMatch = pathname.match(/^\/api\/apps\/([^/]+)$/);
  if (method === "GET" && appMatch) {
    const app = registry.get(safeDecodeParam(appMatch[1], "appId"));
    if (!app) {
      sendJson(res, 404, { error: "App não encontrado." });
      return true;
    }
    sendJson(res, 200, { app: serializeApp(app, store.getAppOverride(app.manifest.id)) });
    return true;
  }

  return false;
};
