import type { AppUIExtension } from "./sdk";

type ExtensionModule = {
  default?: AppUIExtension;
  extension?: AppUIExtension;
};

const rawModules = import.meta.glob<ExtensionModule>(
  ["../../../apps/*/ui.tsx", "../../../apps/*/ui/index.tsx"],
  { eager: true },
);

const byAppId = new Map<string, AppUIExtension>();

for (const [filePath, mod] of Object.entries(rawModules)) {
  const match = filePath.replaceAll("\\", "/").match(/\/apps\/([^/]+)\/(?:ui\.tsx|ui\/index\.tsx)$/);
  if (!match) continue;
  const appId = match[1];
  if (appId.startsWith("_") || appId.startsWith(".")) continue;
  const ext = mod?.default ?? mod?.extension;
  if (ext && typeof ext === "object") {
    byAppId.set(appId, ext);
  }
}

export function getAppUIExtension(appId: string | undefined): AppUIExtension | null {
  if (!appId) return null;
  return byAppId.get(appId) ?? null;
}

export function listUIExtensionIds(): string[] {
  return Array.from(byAppId.keys()).sort();
}
