import type { ComfyPromptGraph, LoraSelection, LoraTarget } from "./types.ts";

function sanitizeStrength(value: unknown, fallback = 1): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(-4, Math.min(4, Math.round(num * 100) / 100));
}

function nextSyntheticNodeId(graph: ComfyPromptGraph, start = 9000): string {
  let cursor = start;
  while (Object.prototype.hasOwnProperty.call(graph, String(cursor))) {
    cursor += 1;
  }
  return String(cursor);
}

export function normalizeLoras(input: unknown): LoraSelection[] {
  if (!Array.isArray(input)) return [];
  const list: LoraSelection[] = [];
  for (const item of input) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const name = typeof record.name === "string" ? record.name.trim() : "";
    if (!name) continue;
    const strengthModel = sanitizeStrength(record.strength_model ?? record.strength, 1);
    const strengthClip =
      record.strength_clip !== undefined ? sanitizeStrength(record.strength_clip, strengthModel) : undefined;
    list.push({
      name,
      strength_model: strengthModel,
      strength_clip: strengthClip,
    });
  }
  return list;
}

interface GalleryStackEntry {
  name: string;
  enabled: boolean;
  strength: number;
  strength_model: number;
  strength_clip?: number;
}

function parseGalleryStack(raw: unknown): GalleryStackEntry[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: GalleryStackEntry[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const name = typeof rec.name === "string" ? rec.name.trim() : "";
      if (!name) continue;
      if (rec.enabled === false) continue;
      const sm = sanitizeStrength(rec.strength_model ?? rec.strength, 1);
      const sc = rec.strength_clip !== undefined ? sanitizeStrength(rec.strength_clip, sm) : undefined;
      out.push({
        name,
        enabled: true,
        strength: sm,
        strength_model: sm,
        ...(sc !== undefined ? { strength_clip: sc } : {}),
      });
    }
    return out;
  } catch {
    return [];
  }
}

function toGalleryEntry(lora: LoraSelection): GalleryStackEntry {
  return {
    name: lora.name,
    enabled: true,
    strength: lora.strength_model,
    strength_model: lora.strength_model,
    ...(lora.strength_clip !== undefined ? { strength_clip: lora.strength_clip } : {}),
  };
}

/**
 * Updates a LeonLoraGallery node's stack_json by prepending or appending LoRA entries.
 * Used for both speed-profile LoRAs and user-selected LoRAs on fixed-LoRA workflows.
 */
export function mergeIntoLoraGalleryNode(
  graph: ComfyPromptGraph,
  nodeId: string,
  extraLoras: LoraSelection[],
  position: "prepend" | "append" = "append",
): boolean {
  const node = graph[nodeId];
  if (!node || node.class_type !== "LeonLoraGallery") return false;
  const active = extraLoras.filter(
    (entry) => entry.strength_model !== 0 || (entry.strength_clip ?? 0) !== 0,
  );
  if (active.length === 0) return true;
  const existing = parseGalleryStack(node.inputs.stack_json);
  const incoming = active.map(toGalleryEntry);
  const merged = position === "prepend" ? [...incoming, ...existing] : [...existing, ...incoming];
  node.inputs.stack_json = JSON.stringify(merged);
  node.inputs.apply_mode = "auto";
  return true;
}

export function applyLoraStrengthOverride(
  graph: ComfyPromptGraph,
  nodeId: string,
  loraName: string,
  strengthModel: number,
): boolean {
  const node = graph[nodeId];
  if (!node) return false;
  if (node.class_type === "LeonLoraGallery") {
    return setLoraGalleryEntryStrength(graph, nodeId, loraName, strengthModel);
  }
  node.inputs.strength_model = sanitizeStrength(strengthModel, 1);
  return true;
}

/**
 * Updates a LeonLoraGallery node's stack_json by setting or updating the first entry's
 * strength (preserving its name and any extra stacked LoRAs).
 */
export function setLoraGalleryFirstStrength(
  graph: ComfyPromptGraph,
  nodeId: string,
  strengthModel: number,
  targetLoraName?: string,
): boolean {
  const node = graph[nodeId];
  if (!node || node.class_type !== "LeonLoraGallery") return false;
  const entries = parseGalleryStack(node.inputs.stack_json);
  const safe = sanitizeStrength(strengthModel, 1);
  if (targetLoraName) {
    return setLoraGalleryEntryStrength(graph, nodeId, targetLoraName, safe);
  }
  if (entries.length === 0) return false;
  entries[entries.length - 1] = {
    ...entries[entries.length - 1],
    strength: safe,
    strength_model: safe,
  };
  node.inputs.stack_json = JSON.stringify(entries);
  node.inputs.apply_mode = "auto";
  return true;
}

/**
 * Converts a standalone stack_json string containing a single fixed LoRA into updated
 * strength for bindings using `node: <id>, field: "stack_json"`.
 */
export function updateStackJsonStrength(rawStackJson: unknown, targetLoraName: string | undefined, strengthModel: number): string {
  const entries = parseGalleryStack(rawStackJson);
  const safe = sanitizeStrength(strengthModel, 1);
  if (entries.length === 0) return typeof rawStackJson === "string" ? rawStackJson : "[]";
  const matchIdx = targetLoraName
    ? entries.findIndex((e) => e.name === targetLoraName)
    : entries.length - 1;
  const idx = matchIdx >= 0 ? matchIdx : entries.length - 1;
  entries[idx] = { ...entries[idx], strength: safe, strength_model: safe };
  return JSON.stringify(entries);
}

/**
 * Updates the strength of a named LoRA inside a LeonLoraGallery node's stack_json.
 */
export function setLoraGalleryEntryStrength(
  graph: ComfyPromptGraph,
  nodeId: string,
  loraName: string,
  strengthModel: number,
): boolean {
  const node = graph[nodeId];
  if (!node || node.class_type !== "LeonLoraGallery") return false;
  const entries = parseGalleryStack(node.inputs.stack_json);
  const target = loraName.trim();
  const safe = sanitizeStrength(strengthModel, 1);
  let matched = false;
  const updated = entries.map((entry) => {
    if (entry.name === target) {
      matched = true;
      return { ...entry, strength: safe, strength_model: safe };
    }
    return entry;
  });
  if (!matched) {
    updated.push({
      name: target,
      enabled: true,
      strength: safe,
      strength_model: safe,
    });
  }
  node.inputs.stack_json = JSON.stringify(updated);
  node.inputs.apply_mode = "auto";
  return true;
}

function injectNativeLoraChain(
  graph: ComfyPromptGraph,
  target: LoraTarget,
  loras: LoraSelection[],
): ComfyPromptGraph {
  let currentModelRef: [string, number] = [target.model_source_node, target.model_source_output];
  let currentClipRef: [string, number] | null =
    target.mode === "model_and_clip" && target.clip_source_node
      ? [target.clip_source_node, target.clip_source_output ?? 0]
      : null;

  for (const lora of loras) {
    const nodeId = nextSyntheticNodeId(graph, 9000);
    if (currentClipRef) {
      graph[nodeId] = {
        class_type: "LoraLoader",
        inputs: {
          model: currentModelRef,
          clip: currentClipRef,
          lora_name: lora.name,
          strength_model: lora.strength_model,
          strength_clip: lora.strength_clip ?? lora.strength_model,
        },
        _meta: { title: "ComfyStudio LoRA" },
      };
      currentModelRef = [nodeId, 0];
      currentClipRef = [nodeId, 1];
    } else {
      graph[nodeId] = {
        class_type: "LoraLoaderModelOnly",
        inputs: {
          model: currentModelRef,
          lora_name: lora.name,
          strength_model: lora.strength_model,
        },
        _meta: { title: "ComfyStudio LoRA" },
      };
      currentModelRef = [nodeId, 0];
    }
  }

  for (const consumer of target.model_consumers) {
    const node = graph[consumer.node];
    if (node) {
      node.inputs[consumer.input] = currentModelRef;
    }
  }
  if (currentClipRef && target.clip_consumers) {
    for (const consumer of target.clip_consumers) {
      const node = graph[consumer.node];
      if (node) {
        node.inputs[consumer.input] = currentClipRef;
      }
    }
  }
  return graph;
}

/**
 * Injects LoRAs into a workflow graph.
 *
 * - If `lora_target.model_source_node` is already a `LeonLoraGallery` node, entries are merged
 *   into its `stack_json` (supporting BypassForwardHook / W4A8 ConvRot workflows).
 * - If `options.backend === "leon_gallery"` or `options.useLoraGallery === true`, injects a single
 *   `LeonLoraGallery` node with `apply_mode="auto"`.
 * - Otherwise defaults to native ComfyUI `LoraLoader` / `LoraLoaderModelOnly` nodes so the Studio
 *   works out of the box with zero custom LoRA-loader node packs required.
 */
export function injectLoraChain(
  graph: ComfyPromptGraph,
  target: LoraTarget | undefined,
  rawLoras: unknown,
  options?: {
    position?: "prepend" | "append";
    useLoraGallery?: boolean;
  },
): ComfyPromptGraph {
  const loras = normalizeLoras(rawLoras).filter(
    (entry) => entry.strength_model !== 0 || (entry.strength_clip ?? 0) !== 0,
  );
  if (!target || loras.length === 0) return graph;

  const srcNode = graph[target.model_source_node];
  if (srcNode && srcNode.class_type === "LeonLoraGallery") {
    mergeIntoLoraGalleryNode(graph, target.model_source_node, loras, options?.position ?? "append");
    return graph;
  }

  if (!options?.useLoraGallery) {
    return injectNativeLoraChain(graph, target, loras);
  }

  const nodeId = nextSyntheticNodeId(graph, 9000);
  const currentModelRef: [string, number] = [target.model_source_node, target.model_source_output];
  const currentClipRef: [string, number] | null =
    target.mode === "model_and_clip" && target.clip_source_node
      ? [target.clip_source_node, target.clip_source_output ?? 0]
      : null;

  const inputs: Record<string, unknown> = {
    model: currentModelRef,
    stack_json: JSON.stringify(loras.map(toGalleryEntry)),
    apply_mode: "auto",
  };
  if (currentClipRef) {
    inputs.clip = currentClipRef;
  }

  graph[nodeId] = {
    class_type: "LeonLoraGallery",
    inputs,
    _meta: { title: "ComfyStudio LoRAs (Auto W4A8/INT8)" },
  };

  for (const consumer of target.model_consumers) {
    const node = graph[consumer.node];
    if (node) {
      node.inputs[consumer.input] = [nodeId, 0];
    }
  }

  if (currentClipRef && target.clip_consumers) {
    for (const consumer of target.clip_consumers) {
      const node = graph[consumer.node];
      if (node) {
        node.inputs[consumer.input] = [nodeId, 1];
      }
    }
  }

  return graph;
}
