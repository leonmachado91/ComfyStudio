import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { AppDiagnostic, AppManifest, LoadedApp } from "../types.ts";
import type {
  AppServerExtension,
  ExtensionRouteHandler,
  ExtensionRouter,
} from "./sdk.ts";

interface RegisteredRoute {
  method: string;
  pattern: string;
  regex: RegExp;
  paramNames: string[];
  handler: ExtensionRouteHandler;
}

export function isPathInsideDir(parentDir: string, candidatePath: string): boolean {
  const base = path.resolve(parentDir);
  const target = path.resolve(candidatePath);
  const prefix = base.endsWith(path.sep) ? base : `${base}${path.sep}`;
  return target.startsWith(prefix);
}

export function resolveUiEntry(dir: string, manifest: AppManifest): string | null {
  if (manifest.ui_entry?.trim()) {
    const candidate = path.resolve(dir, manifest.ui_entry.trim());
    if (isPathInsideDir(dir, candidate) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
    return null;
  }
  for (const rel of ["ui.tsx", path.join("ui", "index.tsx")]) {
    const candidate = path.join(dir, rel);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

export function resolveServerEntry(dir: string, manifest: AppManifest): {
  path: string | null;
  error?: AppDiagnostic;
} {
  if (manifest.server_entry?.trim()) {
    const candidate = path.resolve(dir, manifest.server_entry.trim());
    if (!isPathInsideDir(dir, candidate)) {
      return {
        path: null,
        error: {
          level: "error",
          code: "server_extension_error",
          message: `server_entry inválido fora da pasta do app: '${manifest.server_entry}'.`,
        },
      };
    }
    if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
      return {
        path: null,
        error: {
          level: "error",
          code: "server_extension_error",
          message: `server_entry '${manifest.server_entry}' não encontrado em ${manifest.id}.`,
        },
      };
    }
    return { path: candidate };
  }
  for (const rel of ["server.ts", path.join("server", "index.ts")]) {
    const candidate = path.join(dir, rel);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return { path: candidate };
    }
  }
  return { path: null };
}

export async function loadServerExtensionModule(
  appDir: string,
  entryPath: string,
): Promise<{ ext: AppServerExtension | null; error?: AppDiagnostic }> {
  if (!isPathInsideDir(appDir, entryPath)) {
    return {
      ext: null,
      error: {
        level: "error",
        code: "server_extension_error",
        message: `Caminho de extensão fora da pasta do app: '${entryPath}'.`,
      },
    };
  }
  try {
    const stat = fs.statSync(entryPath);
    const fileUrl = `${pathToFileURL(entryPath).href}?t=${Math.floor(stat.mtimeMs)}`;
    const mod = (await import(fileUrl)) as Record<string, unknown>;
    const candidate = (mod.default ?? mod.extension ?? mod) as unknown;
    if (!candidate || typeof candidate !== "object") {
      return {
        ext: null,
        error: {
          level: "error",
          code: "server_extension_error",
          message: `Extensão de servidor '${path.basename(entryPath)}' não exportou um objeto válido.`,
        },
      };
    }
    return { ext: candidate as AppServerExtension };
  } catch (err) {
    return {
      ext: null,
      error: {
        level: "error",
        code: "server_extension_error",
        message: `Falha ao carregar extensão '${path.basename(entryPath)}': ${err instanceof Error ? err.message : String(err)}`,
      },
    };
  }
}

export function getLoadedServerExtension(app: LoadedApp): AppServerExtension | null {
  return app.serverExt && typeof app.serverExt === "object"
    ? (app.serverExt as AppServerExtension)
    : null;
}

export function normalizeExtSubpath(raw: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (decoded.includes("\0") || decoded.includes("\\")) return null;
  const normalized = decoded.startsWith("/") ? decoded : `/${decoded}`;
  const segments = normalized.split("/");
  if (segments.some((s) => s === ".." || s === ".")) return null;
  const collapsed = normalized.replace(/\/+/g, "/");
  return collapsed.length > 1 ? collapsed.replace(/\/+$/, "") : "/";
}

function compileRoutePattern(pattern: string): { regex: RegExp; paramNames: string[] } {
  const clean = pattern.trim() || "/";
  const normalized = clean.startsWith("/") ? clean : `/${clean}`;
  const trimmed = normalized.length > 1 ? normalized.replace(/\/+$/, "") : "/";
  const paramNames: string[] = [];

  const parts = trimmed.split("/").map((seg, idx) => {
    if (idx === 0) return "";
    if (seg === "*") {
      paramNames.push("wildcard");
      return "(.*)";
    }
    if (seg.startsWith(":")) {
      paramNames.push(seg.slice(1));
      return "([^/]+)";
    }
    return seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  });

  const expr = parts.length === 1 ? "^/$" : `^${parts.join("/")}$`;
  return { regex: new RegExp(expr), paramNames };
}

export interface CompiledExtensionRouter extends ExtensionRouter {
  match: (method: string, subpath: string) => {
    handler: ExtensionRouteHandler;
    params: Record<string, string>;
  } | null;
}

export function createExtensionRouter(ext: AppServerExtension): CompiledExtensionRouter {
  const routes: RegisteredRoute[] = [];
  const add = (method: string, pattern: string, handler: ExtensionRouteHandler) => {
    const { regex, paramNames } = compileRoutePattern(pattern);
    routes.push({ method: method.toUpperCase(), pattern, regex, paramNames, handler });
  };

  if (ext.routes) {
    for (const [key, handler] of Object.entries(ext.routes)) {
      const m = key.trim().match(/^([A-Za-z]+)\s+(.+)$/);
      if (m) {
        add(m[1], m[2], handler);
      } else {
        add("ALL", key, handler);
      }
    }
  }

  return {
    get: (pattern, handler) => add("GET", pattern, handler),
    post: (pattern, handler) => add("POST", pattern, handler),
    put: (pattern, handler) => add("PUT", pattern, handler),
    patch: (pattern, handler) => add("PATCH", pattern, handler),
    delete: (pattern, handler) => add("DELETE", pattern, handler),
    all: (pattern, handler) => add("ALL", pattern, handler),
    match: (method, subpath) => {
      const upper = method.toUpperCase();
      for (const route of routes) {
        if (route.method !== "ALL" && route.method !== upper) continue;
        const m = subpath.match(route.regex);
        if (!m) continue;
        const params: Record<string, string> = {};
        for (let i = 0; i < route.paramNames.length; i += 1) {
          params[route.paramNames[i]] = m[i + 1] ?? "";
        }
        return { handler: route.handler, params };
      }
      return null;
    },
  };
}
