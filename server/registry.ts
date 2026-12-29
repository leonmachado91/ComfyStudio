import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  isPathInsideDir,
  loadServerExtensionModule,
  resolveServerEntry,
  resolveUiEntry,
} from "./extensions/loader.ts";
import type { ExtensionValidationContext } from "./extensions/sdk.ts";
import type {
  AppDiagnostic,
  AppManifest,
  ComfyObjectInfo,
  ComfyPromptGraph,
  ExpectedComfyType,
  LoadedApp,
} from "./types.ts";

const VALID_GROUPS = new Set(["image-gen", "image-edit", "image-upscale", "image-outpaint", "video", "upscale", "audio", "standalone"]);
const VALID_ZONES = new Set(["rail", "shelf", "catalog"]);
const VALID_OUTPUT_KINDS = new Set(["image", "video", "audio"]);
const VALID_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function computeFileSha256(filePath: string): string {
  const bytes = fs.readFileSync(filePath);
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function getInputDef(
  objectInfo: ComfyObjectInfo,
  classType: string,
  field: string,
): unknown {
  const nodeInfo = objectInfo[classType];
  if (!nodeInfo?.input) return undefined;
  const direct = nodeInfo.input.required?.[field] ?? nodeInfo.input.optional?.[field];
  if (direct !== undefined) return direct;
  // Walk dot-separated DynamicCombo sub-fields (e.g. "mode.scale")
  if (field.includes(".")) {
    const [rootField, ...rest] = field.split(".");
    const rootDef = nodeInfo.input.required?.[rootField] ?? nodeInfo.input.optional?.[rootField];
    if (Array.isArray(rootDef) && rootDef[0] === "COMFY_DYNAMICCOMBO_V3" && rootDef[1] && typeof rootDef[1] === "object") {
      const options = (rootDef[1] as { options?: Array<{ inputs?: { required?: Record<string, unknown>; optional?: Record<string, unknown> } }> }).options ?? [];
      for (const opt of options) {
        const sub = opt.inputs?.required?.[rest[0]] ?? opt.inputs?.optional?.[rest[0]];
        if (sub !== undefined) return sub;
      }
    }
  }
  return undefined;
}

function extractInputType(inputDef: unknown): string | null {
  if (!Array.isArray(inputDef) || inputDef.length === 0) return null;
  const spec = inputDef[0];
  if (Array.isArray(spec)) return "COMBO";
  if (spec === "COMBO") return "COMBO";
  if (typeof spec === "string") return spec;
  return null;
}

function extractComboOptions(inputDef: unknown): string[] | null {
  if (!Array.isArray(inputDef) || inputDef.length === 0) return null;
  if (Array.isArray(inputDef[0])) {
    return inputDef[0].filter((x): x is string => typeof x === "string");
  }
  if (inputDef[0] === "COMBO" && inputDef[1] && typeof inputDef[1] === "object") {
    const opts = (inputDef[1] as { options?: unknown }).options;
    if (Array.isArray(opts)) {
      return opts.filter((x): x is string => typeof x === "string");
    }
  }
  return null;
}

function typeCompatible(expected: ExpectedComfyType, actual: string): boolean {
  if (expected === "MEDIA_STATE") return actual === "STRING";
  if (expected === "COMBO" && actual === "COMFY_DYNAMICCOMBO_V3") return true;
  if (expected === actual) return true;
  if (expected === "FLOAT" && actual === "INT") return true;
  return false;
}

function validateManifestShape(manifest: AppManifest, diagnostics: AppDiagnostic[]): boolean {
  let ok = true;
  const fail = (code: string, message: string) => {
    ok = false;
    diagnostics.push({ level: "error", code, message });
  };

  if (!manifest || typeof manifest !== "object") {
    fail("manifest_invalid", "Manifesto não é um objeto JSON.");
    return false;
  }
  if (!manifest.id || !VALID_ID.test(manifest.id)) {
    fail("invalid_id", `ID inválido: ${String(manifest.id)}`);
  }
  if (!manifest.name?.trim()) {
    fail("missing_name", "Manifesto sem nome.");
  }
  if (!VALID_GROUPS.has(manifest.group)) {
    fail("invalid_group", `Grupo inválido: ${String(manifest.group)}`);
  }
  if (!VALID_ZONES.has(manifest.zone)) {
    fail("invalid_zone", `Zona inválida: ${String(manifest.zone)}`);
  }
  if (!VALID_OUTPUT_KINDS.has(manifest.output_kind)) {
    fail("invalid_output_kind", `output_kind inválido: ${String(manifest.output_kind)}`);
  }
  if (!Array.isArray(manifest.output_nodes) || manifest.output_nodes.length === 0) {
    fail("missing_output_nodes", "Manifesto deve declarar ao menos um nó em output_nodes.");
  }
  if (!Array.isArray(manifest.modules) || manifest.modules.length === 0) {
    fail("missing_modules", "Manifesto deve declarar ao menos um módulo.");
  }
  if (!Array.isArray(manifest.bindings) || manifest.bindings.length === 0) {
    fail("missing_bindings", "Manifesto deve declarar ao menos um binding.");
  }
  if (!manifest.workflow?.trim()) {
    fail("missing_workflow", "Manifesto sem campo workflow.");
  }

  return ok;
}

export function validateAppAgainstGraphAndComfy(
  manifest: AppManifest,
  graph: ComfyPromptGraph,
  computedSha256: string,
  objectInfo?: ComfyObjectInfo,
): AppDiagnostic[] {
  const diagnostics: AppDiagnostic[] = [];

  if (manifest.workflow_sha256 && manifest.workflow_sha256 !== computedSha256) {
    diagnostics.push({
      level: "warning",
      code: "workflow_hash_drift",
      message: `Hash do grafo mudou (esperado ${manifest.workflow_sha256.slice(0, 12)}, atual ${computedSha256.slice(0, 12)}).`,
    });
  }

  const paramKeys = new Set((manifest.params ?? []).map((p) => p.key));
  const moduleIds = new Set(manifest.modules.map((m) => m.id));

  for (const param of manifest.params ?? []) {
    if (!moduleIds.has(param.module)) {
      diagnostics.push({
        level: "error",
        code: "param_unknown_module",
        message: `Parâmetro '${param.key}' referencia módulo inexistente '${param.module}'.`,
      });
    }
  }

  for (const outputNodeId of manifest.output_nodes) {
    if (!graph[outputNodeId]) {
      diagnostics.push({
        level: "error",
        code: "output_node_missing",
        message: `output_node '${outputNodeId}' não existe no grafo.`,
      });
    }
  }

  for (const binding of manifest.bindings) {
    if (paramKeys.size > 0 && !paramKeys.has(binding.param)) {
      diagnostics.push({
        level: "error",
        code: "binding_unknown_param",
        message: `Binding referencia parâmetro desconhecido '${binding.param}'.`,
      });
    }
    const node = graph[binding.node];
    if (!node) {
      diagnostics.push({
        level: "error",
        code: "binding_node_missing",
        message: `Binding '${binding.param}' aponta para nó inexistente '${binding.node}'.`,
      });
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(node.inputs, binding.field)) {
      diagnostics.push({
        level: "error",
        code: "binding_field_missing",
        message: `Binding '${binding.param}' aponta para campo inexistente '${binding.node}.${binding.field}'.`,
      });
      continue;
    }

    if (objectInfo) {
      const def = getInputDef(objectInfo, node.class_type, binding.field);
      const actualType = extractInputType(def);
      if (!def || !actualType) {
        diagnostics.push({
          level: "error",
          code: "comfy_field_missing",
          message: `ComfyUI não expõe '${node.class_type}.${binding.field}' em /object_info.`,
        });
      } else if (binding.field === "stack_json" && actualType === "STRING" && binding.expected_type === "FLOAT") {
        // Virtual strength binding that updates the fixed LoRA entry inside LeonLoraGallery.stack_json
      } else if (!typeCompatible(binding.expected_type, actualType)) {
        diagnostics.push({
          level: "error",
          code: "comfy_type_mismatch",
          message: `Campo '${node.class_type}.${binding.field}' tem tipo ${actualType}, esperado ${binding.expected_type}.`,
        });
      }
    }
  }

  if (manifest.presets) {
    if (paramKeys.size > 0 && !paramKeys.has(manifest.presets.param)) {
      diagnostics.push({
        level: "error",
        code: "preset_unknown_param",
        message: `presets.param '${manifest.presets.param}' não existe em params.`,
      });
    }
    for (const [presetName, overrides] of Object.entries(manifest.presets.options)) {
      for (const ov of overrides) {
        const node = graph[ov.node];
        if (!node) {
          diagnostics.push({
            level: "error",
            code: "preset_node_missing",
            message: `Preset '${presetName}' referencia nó inexistente '${ov.node}'.`,
          });
          continue;
        }
        if (!Object.prototype.hasOwnProperty.call(node.inputs, ov.field)) {
          diagnostics.push({
            level: "error",
            code: "preset_field_missing",
            message: `Preset '${presetName}' referencia campo inexistente '${ov.node}.${ov.field}'.`,
          });
          continue;
        }
        if (objectInfo && typeof ov.value === "string") {
          const def = getInputDef(objectInfo, node.class_type, ov.field);
          const options = extractComboOptions(def);
          if (options && options.length > 0 && !options.includes(ov.value)) {
            diagnostics.push({
              level: "error",
              code: "preset_asset_missing",
              message: `Preset '${presetName}' referencia opção ausente '${ov.value}' em ${node.class_type}.${ov.field}.`,
            });
          }
        }
      }
    }
  }

    if (manifest.aspect_lock) {
      const al = manifest.aspect_lock;
      if (paramKeys.size > 0 && !paramKeys.has(al.param)) {
        diagnostics.push({
          level: "error",
          code: "aspect_lock_unknown_param",
          message: `aspect_lock.param '${al.param}' não existe em params.`,
        });
      }
      const node = graph[al.node];
      if (!node) {
        diagnostics.push({
          level: "error",
          code: "aspect_lock_node_missing",
          message: `aspect_lock referencia nó inexistente '${al.node}'.`,
        });
      } else if (!Object.prototype.hasOwnProperty.call(node.inputs, al.field)) {
        diagnostics.push({
          level: "error",
          code: "aspect_lock_field_missing",
          message: `aspect_lock referencia campo inexistente '${al.node}.${al.field}'.`,
        });
      }
    }

    if (manifest.keyframe_role_target) {
      const kt = manifest.keyframe_role_target;
      const node = graph[kt.node];
      if (!node) {
        diagnostics.push({
          level: "error",
          code: "keyframe_role_node_missing",
          message: `keyframe_role_target referencia nó inexistente '${kt.node}'.`,
        });
      } else if (!Object.prototype.hasOwnProperty.call(node.inputs, kt.field)) {
        diagnostics.push({
          level: "error",
          code: "keyframe_role_field_missing",
          message: `keyframe_role_target referencia campo inexistente '${kt.node}.${kt.field}'.`,
        });
      }
    }

  if (manifest.speed_profiles && manifest.speed_profiles.length > 0) {
    const seenIds = new Set<string>();
    const loraOpts = objectInfo
      ? extractComboOptions(getInputDef(objectInfo, "LoraLoaderModelOnly", "lora_name"))
      : null;
    for (const profile of manifest.speed_profiles) {
      if (seenIds.has(profile.id)) {
        diagnostics.push({
          level: "error",
          code: "speed_profile_duplicate_id",
          message: `speed_profiles possui ID duplicado '${profile.id}'.`,
        });
      }
      seenIds.add(profile.id);
      for (const ov of profile.overrides ?? []) {
        const node = graph[ov.node];
        if (!node) {
          diagnostics.push({
            level: "error",
            code: "speed_profile_node_missing",
            message: `Perfil '${profile.id}' referencia nó inexistente '${ov.node}'.`,
          });
        } else if (!Object.prototype.hasOwnProperty.call(node.inputs, ov.field)) {
          diagnostics.push({
            level: "error",
            code: "speed_profile_field_missing",
            message: `Perfil '${profile.id}' referencia campo inexistente '${ov.node}.${ov.field}'.`,
          });
        }
      }
      if (loraOpts && loraOpts.length > 0) {
        const missing: string[] = [];
        for (const lora of profile.loras ?? []) {
          if (!loraOpts.includes(lora.name)) {
            missing.push(lora.name);
            diagnostics.push({
              level: "warning",
              code: "speed_profile_lora_missing",
              message: `Perfil '${profile.id}' aponta para LoRA ausente '${lora.name}'.`,
            });
          }
        }
        profile.missing_loras = missing.length > 0 ? missing : undefined;
        profile.available = missing.length === 0;
      } else {
        profile.missing_loras = undefined;
        profile.available = true;
      }
    }
  }

  if (manifest.mask_target) {
    const mt = manifest.mask_target;
    const refsToCheck: Array<{ label: string; node: string }> = [
      ...(mt.latent_consumer ? [{ label: "latent_consumer", node: mt.latent_consumer.node }] : []),
      ...(mt.latent_consumers ?? []).map((c) => ({ label: "latent_consumers", node: c.node })),
      ...(mt.latent_source ? [{ label: "latent_source", node: mt.latent_source.node }] : []),
      { label: "image_source", node: mt.image_source.node },
      ...(mt.vae_source ? [{ label: "vae_source", node: mt.vae_source.node }] : []),
      ...(mt.decoded_source ? [{ label: "decoded_source", node: mt.decoded_source.node }] : []),
      ...(mt.composite_consumers ?? []).map((c) => ({ label: "composite_consumers", node: c.node })),
      ...(mt.width_source ? [{ label: "width_source", node: mt.width_source.node }] : []),
      ...(mt.height_source ? [{ label: "height_source", node: mt.height_source.node }] : []),
      ...(mt.disable_when_masked ?? []).map((o) => ({ label: "disable_when_masked", node: o.node })),
    ];
    for (const ref of refsToCheck) {
      if (!graph[ref.node]) {
        diagnostics.push({
          level: "error",
          code: "mask_target_node_missing",
          message: `mask_target.${ref.label} referencia nó inexistente '${ref.node}'.`,
        });
      }
    }
  }

  if (manifest.lora_target?.backend === "leon_gallery" && objectInfo && !objectInfo.LeonLoraGallery) {
    diagnostics.push({
      level: "error",
      code: "comfy_node_missing",
      message: "lora_target.backend='leon_gallery' exige o nó 'LeonLoraGallery' no ComfyUI.",
    });
  }

  if (manifest.lora_target) {
    const t = manifest.lora_target;
    if (!graph[t.model_source_node]) {
      diagnostics.push({
        level: "error",
        code: "lora_model_source_missing",
        message: `lora_target.model_source_node '${t.model_source_node}' não existe no grafo.`,
      });
    }
    for (const c of t.model_consumers) {
      if (!graph[c.node]) {
        diagnostics.push({
          level: "error",
          code: "lora_consumer_missing",
          message: `lora_target.model_consumers referencia nó inexistente '${c.node}'.`,
        });
      }
    }
  }

  if (objectInfo) {
    for (const [nodeId, node] of Object.entries(graph)) {
      if (!objectInfo[node.class_type]) {
        diagnostics.push({
          level: "error",
          code: "comfy_node_missing",
          message: `Nó '${node.class_type}' (#${nodeId}) não está disponível no ComfyUI.`,
        });
      }
    }

    for (const asset of manifest.model_assets ?? []) {
      const node = graph[asset.node];
      if (!node) continue;
      if (node.class_type === "LeonLoraGallery" && asset.field === "stack_json") {
        const loraOpts = extractComboOptions(getInputDef(objectInfo, "LoraLoaderModelOnly", "lora_name"));
        if (loraOpts && typeof node.inputs.stack_json === "string") {
          try {
            const stack = JSON.parse(node.inputs.stack_json) as Array<{ name?: string; enabled?: boolean }>;
            for (const entry of stack) {
              if (!entry?.name || entry.enabled === false) continue;
              if (!loraOpts.includes(entry.name)) {
                diagnostics.push({
                  level: "error",
                  code: "model_asset_missing",
                  message: `LoRA '${entry.name}' (LeonLoraGallery#${asset.node}) não foi encontrado no ComfyUI.`,
                });
              }
            }
          } catch {
            diagnostics.push({
              level: "error",
              code: "model_asset_invalid",
              message: `stack_json inválido em LeonLoraGallery#${asset.node}.`,
            });
          }
        }
        continue;
      }
      const expectedFile = node.inputs[asset.field];
      if (typeof expectedFile !== "string" || !expectedFile) continue;
      const def = getInputDef(objectInfo, node.class_type, asset.field);
      const options = extractComboOptions(def);
      if (options && !options.includes(expectedFile)) {
        diagnostics.push({
          level: "error",
          code: "model_asset_missing",
          message: `Modelo '${expectedFile}' (${node.class_type}.${asset.field}) não foi encontrado no ComfyUI.`,
        });
      }
    }
  }

  return diagnostics;
}

function resolveStatus(diagnostics: AppDiagnostic[]): LoadedApp["status"] {
  if (diagnostics.some((d) => d.level === "error")) return "broken";
  if (diagnostics.some((d) => d.level === "warning")) return "degraded";
  return "ready";
}

export class AppRegistry {
  private readonly appsDir: string;
  private apps = new Map<string, LoadedApp>();

  constructor(appsDir: string) {
    this.appsDir = appsDir;
  }

  load(objectInfo?: ComfyObjectInfo): LoadedApp[] {
    const next = new Map<string, LoadedApp>();
    if (!fs.existsSync(this.appsDir)) {
      this.apps = next;
      return [];
    }

    const entries = fs
      .readdirSync(this.appsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."));

    for (const entry of entries) {
      const dir = path.join(this.appsDir, entry.name);
      const manifestPath = path.join(dir, "manifest.json");
      if (!fs.existsSync(manifestPath)) continue;

      const diagnostics: AppDiagnostic[] = [];
      let manifest: AppManifest;
      try {
        manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as AppManifest;
      } catch (err) {
        diagnostics.push({
          level: "error",
          code: "manifest_parse_error",
          message: `Erro ao ler manifest.json em ${entry.name}: ${err instanceof Error ? err.message : String(err)}`,
        });
        continue;
      }

      const shapeOk = validateManifestShape(manifest, diagnostics);
      if (!shapeOk) {
        next.set(entry.name, {
          manifest,
          dir,
          workflowPath: path.join(dir, manifest.workflow ?? "workflow.api.json"),
          graph: {},
          computedSha256: "",
          diagnostics,
          status: "broken",
        });
        continue;
      }

      const workflowPath = path.resolve(dir, manifest.workflow);
      const hasUiExt = Boolean(resolveUiEntry(dir, manifest));
      const serverEntryInfo = resolveServerEntry(dir, manifest);
      const hasServerExt = Boolean(serverEntryInfo.path || manifest.server_entry?.trim());

      if (!isPathInsideDir(dir, workflowPath) || !fs.existsSync(workflowPath)) {
        diagnostics.push({
          level: "error",
          code: "workflow_missing",
          message: `Arquivo de grafo '${manifest.workflow}' não encontrado em ${entry.name}.`,
        });
        next.set(manifest.id, {
          manifest,
          dir,
          workflowPath,
          graph: {},
          computedSha256: "",
          diagnostics,
          status: "broken",
          hasUiExt,
          hasServerExt,
          serverExtPath: serverEntryInfo.path ?? undefined,
        });
        continue;
      }

      if (serverEntryInfo.error) {
        diagnostics.push(serverEntryInfo.error);
      }

      const computedSha256 = computeFileSha256(workflowPath);
      const graph = JSON.parse(fs.readFileSync(workflowPath, "utf8")) as ComfyPromptGraph;
      diagnostics.push(...validateAppAgainstGraphAndComfy(manifest, graph, computedSha256, objectInfo));

      next.set(manifest.id, {
        manifest,
        dir,
        workflowPath,
        graph,
        computedSha256,
        diagnostics,
        status: resolveStatus(diagnostics),
        hasUiExt,
        hasServerExt,
        serverExtPath: serverEntryInfo.path ?? undefined,
      });
    }

    this.apps = next;
    return this.list();
  }

  async loadExtensions(options: {
    objectInfo?: ComfyObjectInfo;
    comfy?: ExtensionValidationContext["comfy"];
    store?: ExtensionValidationContext["store"];
  } = {}): Promise<LoadedApp[]> {
    for (const app of this.apps.values()) {
      if (!app.serverExtPath) continue;
      const loaded = await loadServerExtensionModule(app.dir, app.serverExtPath);
      if (loaded.error) {
        app.diagnostics = [
          ...app.diagnostics.filter((d) => d.code !== "server_extension_error"),
          loaded.error,
        ];
        app.serverExt = undefined;
        app.status = resolveStatus(app.diagnostics);
        continue;
      }
      app.serverExt = loaded.ext ?? undefined;
      if (loaded.ext?.validate) {
        try {
          const extra = await loaded.ext.validate({
            app,
            objectInfo: options.objectInfo,
            comfy: options.comfy,
            store: options.store,
          });
          if (Array.isArray(extra) && extra.length > 0) {
            app.diagnostics = [...app.diagnostics, ...extra];
          }
        } catch (err) {
          app.diagnostics = [
            ...app.diagnostics,
            {
              level: "error",
              code: "server_extension_error",
              message: `Erro em validate() de '${app.manifest.id}': ${err instanceof Error ? err.message : String(err)}`,
            },
          ];
        }
      }
      app.status = resolveStatus(app.diagnostics);
    }
    return this.list();
  }

  list(): LoadedApp[] {
    return Array.from(this.apps.values()).sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));
  }

  get(appId: string): LoadedApp | undefined {
    return this.apps.get(appId);
  }
}
