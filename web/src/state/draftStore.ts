import type { MediaRef, ParamDeclaration, SelectOption, StudioApp } from "../types.ts";

export function defaultsForApp(app: StudioApp): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const param of app.params) {
    out[param.key] = param.default;
  }
  const speedProfiles = app.speed_profiles ?? [];
  if (speedProfiles.length > 0) {
    const def = speedProfiles.find((p) => p.default && p.available !== false) ?? speedProfiles[0];
    out.speed_profile = def.id;
    if (def.sync_params) {
      for (const [k, v] of Object.entries(def.sync_params)) {
        if (Object.prototype.hasOwnProperty.call(out, k)) {
          out[k] = v;
        }
      }
    } else if (def.steps !== undefined && Object.prototype.hasOwnProperty.call(out, "steps")) {
      out.steps = def.steps;
    }
  }
  return out;
}

export function extractAspectToken(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const match = raw.match(/(\d+:\d+)/);
  return match ? match[1] : null;
}

function matchSelectOption(param: ParamDeclaration, rawValue: unknown): unknown | undefined {
  const options = param.options;
  if (!options || options.length === 0) return rawValue;
  const values = options.map((opt: string | SelectOption) =>
    typeof opt === "string" ? opt : opt.value,
  );
  if (typeof rawValue === "string" && values.includes(rawValue)) {
    return rawValue;
  }
  if (param.draft_key === "aspect_ratio") {
    const token = extractAspectToken(rawValue);
    if (token) {
      const matched = values.find((v) => extractAspectToken(v) === token);
      if (matched) return matched;
    }
  }
  return undefined;
}

function appUsesKeyframes(app: StudioApp): boolean {
  return app.modules.some((m) => m.kind === "keyframes");
}

function normalizeTransferredMediaRefs(
  incoming: unknown,
  sourceApp: StudioApp,
  targetApp: StudioApp,
): MediaRef[] | undefined {
  if (!Array.isArray(incoming)) return undefined;
  const refs = incoming as MediaRef[];
  const srcKeyframes = appUsesKeyframes(sourceApp);
  const dstKeyframes = appUsesKeyframes(targetApp);

  if (dstKeyframes && !srcKeyframes) {
    const images = refs.filter((r) => {
      const mime = (r.mimeType ?? "").toLowerCase();
      return !mime.startsWith("video/") && !mime.startsWith("audio/") && r.role !== "mask";
    });
    const out: MediaRef[] = [];
    if (images[0]) out.push({ ...images[0], role: "first_frame" });
    if (images[1]) out.push({ ...images[1], role: "last_frame" });
    return out;
  }

  if (!dstKeyframes && srcKeyframes) {
    const first = refs.filter((r) => r.role === "first_frame");
    const last = refs.filter((r) => r.role === "last_frame");
    const rest = refs.filter((r) => r.role !== "first_frame" && r.role !== "last_frame");
    return [...first, ...last, ...rest].map((r) => ({ ...r, role: "reference" }));
  }

  return refs;
}

/**
 * Transfers shared semantic draft fields (prompt, media_refs, aspect_ratio, megapixels, seed)
 * between sibling apps while keeping app-specific controls (profile, magic_prompt, speed, etc.)
 * isolated inside each app's own state.
 */
export function transferDraft(
  sourceApp: StudioApp | undefined,
  sourceValues: Record<string, unknown> | undefined,
  targetApp: StudioApp,
  existingTargetValues: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const next: Record<string, unknown> = {
    ...defaultsForApp(targetApp),
    ...(existingTargetValues ?? {}),
  };

  if (!sourceApp || !sourceValues) return next;

  const sharedByDraftKey = new Map<string, unknown>();
  for (const param of sourceApp.params) {
    if (!param.draft_key) continue;
    const val = sourceValues[param.key];
    if (val !== undefined) {
      sharedByDraftKey.set(param.draft_key, val);
    }
  }

  for (const targetParam of targetApp.params) {
    if (!targetParam.draft_key) continue;
    if (!sharedByDraftKey.has(targetParam.draft_key)) continue;
    const incoming = sharedByDraftKey.get(targetParam.draft_key);

    if (targetParam.draft_key === "media_refs") {
      const normalized = normalizeTransferredMediaRefs(incoming, sourceApp, targetApp);
      if (normalized !== undefined) {
        next[targetParam.key] = normalized;
      }
      continue;
    }

    if (targetParam.type === "select") {
      const mapped = matchSelectOption(targetParam, incoming);
      if (mapped !== undefined) {
        next[targetParam.key] = mapped;
      }
      continue;
    }

    if (targetParam.type === "number" || targetParam.type === "integer") {
      const num = Number(incoming);
      if (!Number.isFinite(num)) continue;
      let clamped = num;
      if (targetParam.min !== undefined) clamped = Math.max(targetParam.min, clamped);
      if (targetParam.max !== undefined) clamped = Math.min(targetParam.max, clamped);
      next[targetParam.key] = targetParam.type === "integer" ? Math.round(clamped) : clamped;
      continue;
    }

    next[targetParam.key] = incoming;
  }

  return next;
}
