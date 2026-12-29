import type {
  AppDiagnostic,
  AppGroup,
  AppLayout,
  AppZone,
  LoraSelection,
  ModuleDeclaration,
  OutputKind,
  ParamDeclaration,
  SpeedProfileBase,
} from "../shared/types.ts";

export * from "../shared/types.ts";

export type ExpectedComfyType = "STRING" | "INT" | "FLOAT" | "BOOLEAN" | "COMBO" | "MEDIA_STATE";

export interface LoraConsumer {
  node: string;
  input: string;
}

export interface LoraTarget {
  mode: "model_only" | "model_and_clip";
  backend?: "native" | "leon_gallery";
  model_source_node: string;
  model_source_output: number;
  model_consumers: LoraConsumer[];
  clip_source_node?: string;
  clip_source_output?: number;
  clip_consumers?: LoraConsumer[];
  base_model_hint?: string;
}

export interface SpeedProfileOverride {
  node: string;
  field: string;
  value: unknown;
}

export interface SpeedProfile extends SpeedProfileBase {
  overrides?: SpeedProfileOverride[];
}

export interface ParamBinding {
  param: string;
  node: string;
  field: string;
  expected_type: ExpectedComfyType;
}

export interface MediaRef {
  id: string;
  fileName: string;
  mimeType: string;
  width?: number;
  height?: number;
  role?: "reference" | "source" | "mask" | "guide" | "first_frame" | "last_frame" | "style_ref";
  label?: string;
  comfyFilename?: string;
  comfySubfolder?: string;
  url?: string;
}

export interface PresetOverride {
  node: string;
  field: string;
  value: unknown;
}

export interface AppPresets {
  param: string;
  options: Record<string, PresetOverride[]>;
}

export interface AspectLockRule {
  param: string;
  requires_media_ref?: boolean;
  node: string;
  field: string;
  value: unknown;
}

export interface KeyframeRoleTarget {
  node: string;
  field: string;
  first_value?: string;
  last_value?: string;
}

export interface NodeOutputRef {
  node: string;
  output: number;
}

export interface MaskTarget {
  mode: "latent_inpaint" | "h3_av_inpaint";
  image_source: NodeOutputRef;
  decoded_source?: NodeOutputRef;
  composite_consumers?: LoraConsumer[];
  latent_consumer?: LoraConsumer;
  latent_consumers?: LoraConsumer[];
  latent_source?: NodeOutputRef;
  vae_source?: NodeOutputRef;
  width_source?: NodeOutputRef;
  height_source?: NodeOutputRef;
  disable_when_masked?: PresetOverride[];
}

export interface MentionFormat {
  image?: string;
  video?: string;
  audio?: string;
}

export interface ModelAssetRef {
  node: string;
  field: string;
}

export interface AppManifest {
  id: string;
  name: string;
  short_name?: string;
  model_family?: string;
  family_label?: string;
  variant_label?: string;
  variant_order?: number;
  description: string;
  group: AppGroup;
  zone: AppZone;
  source_workflow?: string;
  workflow: string;
  workflow_sha256: string;
  output_kind: OutputKind;
  output_nodes: string[];
  supports_batch_native?: boolean;
  refine_system_prompt?: string;
  refine_multimodal?: boolean;
  mention_format?: MentionFormat;
  // Prefer explicit manifest backend ("native" | "leon_gallery") or auto-detect via ComfyUI /object_info.
  lora_target?: LoraTarget;
  modules: ModuleDeclaration[];
  params?: ParamDeclaration[];
  bindings: ParamBinding[];
  presets?: AppPresets;
  speed_profiles?: SpeedProfile[];
  aspect_lock?: AspectLockRule;
  keyframe_role_target?: KeyframeRoleTarget;
  mask_target?: MaskTarget;
  model_assets?: ModelAssetRef[];
  ui_entry?: string;
  server_entry?: string;
  layout?: AppLayout;
  ext_config?: Record<string, unknown>;
}

export interface ComfyNode {
  class_type: string;
  inputs: Record<string, unknown>;
  _meta?: Record<string, unknown>;
}

export type ComfyPromptGraph = Record<string, ComfyNode>;

export type ComfyObjectInfo = Record<
  string,
  {
    input?: {
      required?: Record<string, unknown>;
      optional?: Record<string, unknown>;
    };
  }
>;

export interface LoadedApp {
  manifest: AppManifest;
  dir: string;
  workflowPath: string;
  graph: ComfyPromptGraph;
  computedSha256: string;
  diagnostics: AppDiagnostic[];
  status: "ready" | "degraded" | "broken";
  hasUiExt?: boolean;
  hasServerExt?: boolean;
  serverExtPath?: string;
  serverExt?: unknown;
}
