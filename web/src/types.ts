import type {
  AppDiagnostic,
  AppExtensionInfo,
  AppGroup,
  AppZone,
  LoraCatalogItem,
  LoraSampleMedia,
  ModuleDeclaration,
  OutputArtifact as SharedOutputArtifact,
  OutputKind,
  ParamDeclaration,
  RunnerEvent,
  SpeedProfileBase,
} from "../../shared/types.ts";

export * from "../../shared/types.ts";

export interface SpeedProfile extends SpeedProfileBase {
  sync_params?: Record<string, unknown>;
}

export type LoraItem = LoraCatalogItem;

export interface OutputArtifact extends SharedOutputArtifact {
  url: string;
}

export interface StudioApp {
  id: string;
  name: string;
  short_name: string;
  model_family: string;
  family_label: string;
  variant_label: string;
  variant_order: number;
  description: string;
  group: AppGroup;
  zone: AppZone;
  output_kind: OutputKind;
  supports_batch_native: boolean;
  refine_multimodal: boolean;
  default_refine_multimodal?: boolean;
  refine_system_prompt?: string;
  default_refine_system_prompt?: string;
  has_config_override?: boolean;
  mention_format?: { image?: string; video?: string; audio?: string };
  has_loras: boolean;
  has_media_refs: boolean;
  has_keyframes?: boolean;
  has_upscale_video?: boolean;
  has_upscale_latent?: boolean;
  has_upscale_image?: boolean;
  has_outpaint?: boolean;
  has_aspect_lock: boolean;
  has_mask_inpaint?: boolean;
  base_model_hint: string | null;
  speed_profiles?: SpeedProfile[];
  modules: ModuleDeclaration[];
  params: ParamDeclaration[];
  status: "ready" | "degraded" | "broken";
  diagnostics: AppDiagnostic[];
  workflow_sha256: string;
  extension?: AppExtensionInfo;
}

export interface StudioLatentEntry {
  latentRef: string;
  outputId: string;
  appId: string;
  prompt: string;
  width?: number;
  height?: number;
  createdAt: string;
  videoUrl: string;
}

export interface LatentCatalog {
  studioOutputs: StudioLatentEntry[];
  comfyFiles: string[];
}

export interface StudioSettings {
  comfyUrl: string;
  comfyModelsDir: string;
  comfyLorasDir: string;
  tailscaleUrl: string;
  refMaxMp: number;
  appCovers?: Record<string, string>;
  refine: {
    provider: "local" | "openai_compatible";
    localBaseUrl: string;
    localModel: string;
    openaiBaseUrl: string;
    openaiModel: string;
    openaiApiKey: string;
  };
  civitaiApiKey: string;
  hfToken?: string;
}

export interface HfRepoFile {
  rfilename: string;
  sizeBytes?: number;
  sha256?: string;
  downloadUrl: string;
}

export interface HfSampleMedia {
  url: string;
  type: "image" | "video";
}

export interface HfModelSummary {
  id: string;
  author: string;
  downloads: number;
  likes: number;
  gated: boolean;
  lastModified: string;
  tags: string[];
  baseModel: string;
  safetensorsCount: number;
  previewUrl: string | null;
}

export interface HfModelDetail extends HfModelSummary {
  sha: string;
  trainedWords: string[];
  readme: string;
  files: HfRepoFile[];
  images: HfSampleMedia[];
}

export interface HealthInfo {
  ok: boolean;
  comfy: {
    online: boolean;
    url: string;
    version: string | null;
    devices: Array<{ name?: string; vram_total?: number; vram_free?: number }>;
  };
  apps: {
    total: number;
    ready: number;
    degraded: number;
    broken: number;
  };
}

export interface CivitaiModel {
  id: number;
  name: string;
  type: string;
  creator: string;
  description: string;
  descriptionHtml?: string;
  downloads: number;
  thumbsUpCount: number;
  commentCount: number;
  rating?: number;
  nsfw: boolean;
  tags: string[];
  baseModel: string;
  previewUrl: string | null;
  versions: Array<{
    id: number;
    name: string;
    baseModel: string;
    publishedAt?: string;
    descriptionHtml?: string;
    trainedWords: string[];
    fileSizeKB: number;
    fileName: string;
    downloadUrl: string;
    images: import("../../shared/types.ts").LoraSampleMedia[];
  }>;
}

export interface DownloadTask {
  id: string;
  modelId?: number;
  versionId?: number;
  fileName: string;
  targetPath: string;
  totalBytes: number;
  receivedBytes: number;
  progress: number;
  status: "downloading" | "succeeded" | "failed" | "cancelled";
  error?: string;
  startedAt: string;
  finishedAt?: string;
}

export type StudioEvent = RunnerEvent;
