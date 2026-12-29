import type { ActiveView } from "../components/Rail";
import type { MediaRef, StudioApp } from "../types";

export function sortAppsInGroup(list: StudioApp[]): StudioApp[] {
  return [...list].sort((a, b) => {
    if (a.variant_order !== b.variant_order) return a.variant_order - b.variant_order;
    const fam = a.family_label.localeCompare(b.family_label);
    if (fam !== 0) return fam;
    return a.short_name.localeCompare(b.short_name);
  });
}

export function pickPreferredApp(
  apps: StudioApp[],
  predicate: (app: StudioApp) => boolean,
): StudioApp | undefined {
  return sortAppsInGroup(apps.filter(predicate))[0];
}

export function isGroupView(
  view: ActiveView,
): view is
  | "image-gen"
  | "image-edit"
  | "image-upscale"
  | "image-outpaint"
  | "video"
  | "upscale"
  | "audio"
  | "standalone" {
  return (
    view !== "home" &&
    view !== "apps" &&
    view !== "gallery" &&
    view !== "loras" &&
    view !== "prompts" &&
    view !== "preset-maker"
  );
}

export function mergeStyleRefsIntoMediaRefs(currentRefs: MediaRef[], styleRefs: MediaRef[]): MediaRef[] {
  const nonStyle = currentRefs.filter(
    (r) => r.role !== "style_ref" && r.role !== "source" && r.role !== "mask",
  );
  const seen = new Set(nonStyle.map((r) => r.id));
  const dedupedStyle: MediaRef[] = [];
  for (const sr of styleRefs) {
    if (seen.has(sr.id)) continue;
    seen.add(sr.id);
    dedupedStyle.push({ ...sr, role: "style_ref" });
  }
  return [...nonStyle, ...dedupedStyle];
}
