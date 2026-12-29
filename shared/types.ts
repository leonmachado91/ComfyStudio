export type AppGroup =
  | "image-gen"
  | "image-edit"
  | "image-upscale"
  | "image-outpaint"
  | "video"
  | "upscale"
  | "audio"
  | "standalone";

export type AppZone = "rail" | "shelf" | "catalog";
export type AppLayout = "default" | "workspace" | "bespoke";
export type OutputKind = "image" | "video" | "audio";

export type ModuleKind =
  | "prompt"
  | "media_refs"
  | "keyframes"
  | "upscale_video"
  | "upscale_latent"
  | "upscale_image"
  | "outpaint_canvas"
  | "lora_stack"
  | "dimensions"
  | "sampling"
  | "quantity"
  | "duration"
  | "mask_paint"
  | "compare_view"
  | "controls";

export type ParamType =
  | "string"
  | "number"
  | "integer"
  | "boolean"
  | "select"
  | "seed"
  | "loras"
  | "media_refs";

export interface LoraSelection {
  name: string;
  strength_model: number;
  strength_clip?: number;
}

export interface SpeedProfileBase {
  id: string;
  label: string;
  short_label: string;
  default?: boolean;
  steps?: number;
  loras?: LoraSelection[];
  available?: boolean;
  missing_loras?: string[];
}

export interface ModuleDeclaration {
  id: string;
  kind: ModuleKind;
  label?: string;
  options?: Record<string, unknown>;
}

export interface SelectOption {
  value: string;
  label: string;
  icon?: string;
}

export interface ParamDeclaration {
  key: string;
  module: string;
  type: ParamType;
  label: string;
  section?: "composer" | "params" | "model" | "advanced";
  default: unknown;
  min?: number;
  max?: number;
  step?: number;
  options?: Array<string | SelectOption>;
  draft_key?: string;
  required?: boolean;
}

export interface AppDiagnostic {
  level: "error" | "warning";
  code: string;
  message: string;
}

export interface AppExtensionInfo {
  has_ui: boolean;
  has_server: boolean;
  layout: AppLayout;
  ext_config?: Record<string, unknown>;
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

export type JobStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export interface JobStageMetric {
  stage: string;
  label: string;
  nodeType?: string;
  startedAt: string;
  finishedAt?: string;
  durationMs: number;
}

export interface JobMetrics {
  stage?: string;
  stageLabel?: string;
  stageStartedAt?: string;
  stepStartedAt?: string;
  avgStepMs?: number;
  lastStepMs?: number;
  stepDurationsMs?: number[];
  firstStepLatencyMs?: number;
  etaMs?: number;
  etaBasis?: "live" | "history" | "hybrid";
  historicalAvgMs?: number;
  historicalAvgStepMs?: number;
  historicalPostMs?: number;
  historicalSampleCount?: number;
  totalDurationMs?: number;
  stages: JobStageMetric[];
}

export interface AppMetricEstimate {
  appId: string;
  name?: string;
  group?: AppGroup;
  sampleCount: number;
  avgTotalMs?: number;
  medianTotalMs?: number;
  avgStepMs?: number;
  avgPostMs?: number;
  stages: Array<{ stage: string; label: string; avgMs: number }>;
}

export type LoraCategory = "style" | "concept" | "utility" | "motion" | "technical";

export interface LoraSampleMedia {
  url: string;
  width?: number;
  height?: number;
  type?: "image" | "video";
  nsfw?: boolean;
  meta?: Record<string, unknown> | null;
}

export interface LoraFavorite {
  id: string;
  source: "civitai" | "huggingface" | "local";
  modelId?: number | null;
  versionId?: number | null;
  hfRepo?: string | null;
  hfFilename?: string | null;
  localName?: string | null;
  label: string;
  baseModel?: string | null;
  baseFamily?: string | null;
  category?: LoraCategory | null;
  creator?: string | null;
  description?: string | null;
  trainedWords: string[];
  recommendedWeight?: number | null;
  previewUrl?: string | null;
  cachedPreviewPath?: string | null;
  sourceUrl?: string | null;
  downloadUrl?: string | null;
  fileName?: string | null;
  fileSizeBytes?: number | null;
  notes?: string | null;
  createdAt: string;
}

export interface LoraCatalogItem {
  name: string;
  fileName?: string;
  fileSizeBytes?: number;
  hasPreview?: boolean;
  label?: string;
  baseModel?: string;
  baseFamily?: string;
  category?: LoraCategory;
  catalogHidden?: boolean;
  source?: "civitai" | "huggingface" | "manual";
  modelType?: string;
  description?: string;
  descriptionHtml?: string;
  trainedWords?: string[];
  recommendedWeight?: number | null;
  notes?: string;
  manualFields?: string[];
  sha256?: string;
  creator?: string;
  downloads?: number;
  thumbsUpCount?: number;
  commentCount?: number;
  rating?: number;
  nsfw?: boolean;
  tags?: string[];
  sampleUrls?: string[];
  sampleMedia?: LoraSampleMedia[];
  modelId?: number | null;
  versionId?: number | null;
  versionName?: string | null;
  versionPublishedAt?: string | null;
  latestVersionId?: number | null;
  latestVersionName?: string | null;
  latestPublishedAt?: string | null;
  latestDownloadUrl?: string | null;
  latestFileName?: string | null;
  updateAvailable?: boolean;
  lastCheckedAt?: string | null;
  civitaiUrl?: string | null;
  hfRepo?: string | null;
  hfFilename?: string | null;
  hfRevision?: string | null;
  hfUrl?: string | null;
  hfLatestSha256?: string | null;
  previewUrl?: string | null;
}

export type PromptPresetKind =
  | "style"
  | "function"
  | "shot_size"
  | "camera_angle"
  | "camera_movement"
  | "lens"
  | "lighting"
  | "composition"
  | "color_look"
  | "atmosphere"
  | "visual_technique"
  | "genre_look"
  | "time_motion"
  | "editing_transition";

export interface CinemaAtlasMeta {
  // Accept legacy "iris-cinema-atlas" so existing SQLite databases keep reading cleanly.
  source: "cinema-atlas" | "iris-cinema-atlas" | "manual";
  sourceTable?: string;
  slug?: string;
  code?: string | null;
  definition?: string | null;
  narrativeFunction?: string | null;
  howItWorks?: string | null;
  whenToUse?: string | null;
  comparedWith?: string | null;
  whatGoesWrong?: string | null;
  examples?: string | null;
  faq?: string | null;
  attributes?: Record<string, string>;
  qualityFlag?: "clean" | "keywords" | "curated" | "video_only";
}

export interface PromptCategoryInfo {
  id: PromptPresetKind;
  group: "core" | "cinema";
  label: string;
  shortLabel: string;
  conflictMode: "single" | "multi";
  mediaScope: "both" | "image" | "video";
  sortOrder: number;
  count: number;
  withThumbCount: number;
}

export interface PromptPreset {
  id: string;
  kind: PromptPresetKind;
  title: string;
  description: string;
  prompt: string;
  promptVideo?: string | null;
  families: string[];
  tags: string[];
  thumbnailUrl?: string | null;
  thumbFileName?: string | null;
  styleRefUploadId?: string | null;
  styleRefEnabled?: boolean;
  styleRefUrl?: string | null;
  atlasMeta?: CinemaAtlasMeta | null;
  sortOrder?: number;
  isDefault?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AppliedPromptPreset {
  id: string;
  kind: PromptPresetKind;
  title: string;
  prompt: string;
  promptVideo?: string | null;
  thumbnailUrl?: string | null;
  styleRefUploadId?: string | null;
  styleRefAttached?: boolean;
}

export type RecipeMatchKind = "exact" | "family";

export interface RecipeIncludedSections {
  aspect: boolean;
  dimensions: boolean;
  prompts: boolean;
}

export interface GenerationRecipe {
  id: string;
  name: string;
  description: string;
  sourceAppId: string;
  modelFamily: string;
  appGroup: AppGroup;
  loras: LoraSelection[];
  speedProfile?: string | null;
  params: Record<string, unknown>;
  includedSections: RecipeIncludedSections;
  promptPresetIds: string[];
  styleRefDisabledIds: string[];
  coverFileName?: string | null;
  coverUrl?: string | null;
  favorite: boolean;
  matchKind?: RecipeMatchKind;
  createdAt: string;
  updatedAt: string;
}

export interface PresetMakerMessage {
  role: "user" | "assistant";
  text: string;
  uploadIds?: string[];
  keyframeRefs?: Array<{ uploadId: string; fileName: string }>;
}

export interface PresetMakerDraft {
  kind: PromptPresetKind;
  title: string;
  description: string;
  prompt: string;
  promptVideo?: string | null;
  families: string[];
  tags: string[];
  suggestedCoverUploadId?: string | null;
  suggestedStyleRefUploadId?: string | null;
}

export interface PresetMakerKeyframe {
  uploadId: string;
  fileName: string;
  index: number;
  timeSec: number;
  url: string;
}

export interface AppConfigOverride {
  appId: string;
  refineSystemPrompt?: string | null;
  refineMultimodal?: boolean | null;
  updatedAt: string;
}

export interface SystemPromptTemplate {
  id: string;
  label: string;
  families: string[];
  systemPrompt: string;
}

export interface OutputArtifact {
  id: string;
  jobId: string;
  appId: string;
  appGroup: AppGroup;
  kind: OutputKind;
  fileName: string;
  relativePath: string;
  mimeType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  durationMs?: number;
  metrics?: JobMetrics;
  prompt: string;
  draftPrompt?: string;
  promptPresets?: AppliedPromptPreset[];
  seed: number;
  params: Record<string, unknown>;
  loras: LoraSelection[];
  mediaRefs: MediaRef[];
  favorite: boolean;
  createdAt: string;
  url?: string;
  comfyFilename?: string;
  comfySubfolder?: string;
  comfyType?: string;
  latentRef?: string;
}

export interface JobRecord {
  id: string;
  batchId: string;
  appId: string;
  appGroup: AppGroup;
  status: JobStatus;
  progress: number;
  step?: number;
  totalSteps?: number;
  message?: string;
  error?: string;
  promptId?: string;
  prompt: string;
  draftPrompt?: string;
  promptPresets?: AppliedPromptPreset[];
  seed: number;
  params: Record<string, unknown>;
  loras: LoraSelection[];
  mediaRefs: MediaRef[];
  outputIds: string[];
  metrics?: JobMetrics;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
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

export type StudioEventType =
  | "job.updated"
  | "job.removed"
  | "output.created"
  | "output.updated"
  | "output.deleted"
  | "comfy.status"
  | "download.updated"
  | "lora.favorites.updated"
  | "prompts.updated"
  | "recipes.updated"
  | "apps.updated";

export interface RunnerEvent {
  type: StudioEventType;
  payload: unknown;
  at: string;
}
