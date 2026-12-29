import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PROJECT_ROOT } from "./config.ts";
import {
  CINEMA_CATEGORY_IDS,
  PROMPT_CATEGORIES,
  isPromptPresetKind,
  type PromptCategoryGroup,
} from "./prompt-categories.ts";
import { SEED_PROMPT_PRESETS } from "./prompt-seeds.ts";
import { deletePromptThumbFile } from "./prompts.ts";
import { deleteRecipeCoverFile, resolveRecipeCompatibility } from "./recipes.ts";
import type {
  AppConfigOverride,
  AppGroup,
  AppliedPromptPreset,
  CinemaAtlasMeta,
  GenerationRecipe,
  JobMetrics,
  JobRecord,
  JobStatus,
  LoraCategory,
  LoraFavorite,
  LoraSelection,
  MediaRef,
  OutputArtifact,
  OutputKind,
  PromptCategoryInfo,
  PromptPreset,
  PromptPresetKind,
  RecipeIncludedSections,
  StudioSettings,
} from "./types.ts";

interface JobRow {
  id: string;
  batch_id: string;
  app_id: string;
  app_group: string;
  status: string;
  progress: number;
  step: number | null;
  total_steps: number | null;
  message: string | null;
  error: string | null;
  prompt_id: string | null;
  prompt: string;
  draft_prompt?: string | null;
  prompt_presets_json?: string | null;
  seed: number;
  params_json: string;
  loras_json: string;
  media_refs_json?: string | null;
  output_ids_json: string;
  metrics_json?: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

interface OutputRow {
  id: string;
  job_id: string;
  app_id: string;
  app_group: string;
  kind: string;
  file_name: string;
  relative_path: string;
  mime_type: string;
  size_bytes: number;
  width: number | null;
  height: number | null;
  duration_ms?: number | null;
  metrics_json?: string | null;
  prompt: string;
  draft_prompt?: string | null;
  prompt_presets_json?: string | null;
  seed: number;
  params_json: string;
  loras_json: string;
  media_refs_json?: string | null;
  favorite: number;
  created_at: string;
  comfy_filename: string | null;
  comfy_subfolder: string | null;
  comfy_type: string | null;
  latent_ref?: string | null;
}

interface UploadRow {
  id: string;
  file_name: string;
  relative_path: string;
  mime_type: string;
  size_bytes: number;
  width: number | null;
  height: number | null;
  comfy_filename: string | null;
  comfy_subfolder: string | null;
  comfy_cache_key?: string | null;
  created_at: string;
}

export interface StoredUpload extends MediaRef {
  relativePath: string;
  sizeBytes: number;
  comfyCacheKey?: string;
  createdAt: string;
}

interface LoraFavoriteRow {
  id: string;
  source: string;
  model_id: number | null;
  version_id: number | null;
  hf_repo: string | null;
  hf_filename: string | null;
  local_name: string | null;
  label: string;
  base_model: string | null;
  base_family: string | null;
  category: string | null;
  creator: string | null;
  description: string | null;
  trained_words_json: string;
  recommended_weight: number | null;
  preview_url: string | null;
  cached_preview_path: string | null;
  source_url: string | null;
  download_url: string | null;
  file_name: string | null;
  file_size_bytes: number | null;
  notes: string | null;
  created_at: string;
}

interface PromptPresetRow {
  id: string;
  kind: string;
  title: string;
  description: string;
  prompt: string;
  prompt_video?: string | null;
  families_json: string;
  tags_json: string;
  thumbnail_url: string | null;
  thumb_file_name: string | null;
  style_ref_upload_id?: string | null;
  style_ref_enabled?: number | null;
  atlas_meta_json?: string | null;
  sort_order?: number | null;
  is_default: number;
  created_at: string;
  updated_at: string;
}

interface CinemaAtlasSeedFile {
  entries: Array<{
    id: string;
    kind: string;
    title: string;
    description: string;
    prompt: string;
    promptVideo?: string | null;
    families: string[];
    tags: string[];
    thumbAsset?: string | null;
    sortOrder?: number;
    atlasMeta?: CinemaAtlasMeta | null;
  }>;
}

interface RecipeRow {
  id: string;
  name: string;
  description: string;
  source_app_id: string;
  model_family: string;
  app_group: string;
  loras_json: string;
  speed_profile: string | null;
  params_json: string;
  included_sections_json: string;
  prompt_preset_ids_json: string;
  style_ref_disabled_ids_json: string;
  cover_file_name: string | null;
  cover_url: string | null;
  favorite: number;
  created_at: string;
  updated_at: string;
}

const DEFAULT_INCLUDED_SECTIONS: RecipeIncludedSections = {
  aspect: false,
  dimensions: false,
  prompts: false,
};

function parseIncludedSections(raw: string | null | undefined): RecipeIncludedSections {
  if (!raw) return { ...DEFAULT_INCLUDED_SECTIONS };
  try {
    const p = JSON.parse(raw) as Partial<RecipeIncludedSections>;
    return {
      aspect: Boolean(p.aspect),
      dimensions: Boolean(p.dimensions),
      prompts: Boolean(p.prompts),
    };
  } catch {
    return { ...DEFAULT_INCLUDED_SECTIONS };
  }
}

function rowToRecipe(row: RecipeRow): GenerationRecipe {
  let loras: LoraSelection[] = [];
  try {
    const parsed = JSON.parse(row.loras_json);
    if (Array.isArray(parsed)) loras = parsed as LoraSelection[];
  } catch {
    loras = [];
  }
  let params: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(row.params_json);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      params = parsed as Record<string, unknown>;
    }
  } catch {
    params = {};
  }
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    sourceAppId: row.source_app_id,
    modelFamily: row.model_family,
    appGroup: row.app_group as AppGroup,
    loras,
    speedProfile: row.speed_profile ?? null,
    params,
    includedSections: parseIncludedSections(row.included_sections_json),
    promptPresetIds: parseStringArray(row.prompt_preset_ids_json),
    styleRefDisabledIds: parseStringArray(row.style_ref_disabled_ids_json),
    coverFileName: row.cover_file_name,
    coverUrl: row.cover_file_name
      ? `/api/recipes/${encodeURIComponent(row.id)}/cover?v=${encodeURIComponent(row.updated_at)}`
      : row.cover_url,
    favorite: row.favorite === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

interface AppOverrideRow {
  app_id: string;
  refine_system_prompt: string | null;
  refine_multimodal: number | null;
  updated_at: string;
}

function parseStringArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function parseAppliedPresets(raw: string | null | undefined): AppliedPromptPreset[] | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return undefined;
    return parsed as AppliedPromptPreset[];
  } catch {
    return undefined;
  }
}

function parseAtlasMeta(raw: string | null | undefined): CinemaAtlasMeta | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as CinemaAtlasMeta) : null;
  } catch {
    return null;
  }
}

function rowToPromptPreset(row: PromptPresetRow): PromptPreset {
  return {
    id: row.id,
    kind: isPromptPresetKind(row.kind) ? row.kind : "function",
    title: row.title,
    description: row.description,
    prompt: row.prompt,
    promptVideo: row.prompt_video ?? null,
    families: parseStringArray(row.families_json),
    tags: parseStringArray(row.tags_json),
    thumbnailUrl: row.thumb_file_name
      ? `/api/prompts/${encodeURIComponent(row.id)}/thumb?v=${encodeURIComponent(row.updated_at)}`
      : row.thumbnail_url,
    thumbFileName: row.thumb_file_name,
    styleRefUploadId: row.style_ref_upload_id ?? null,
    styleRefEnabled: row.style_ref_enabled === undefined || row.style_ref_enabled === null ? true : row.style_ref_enabled === 1,
    styleRefUrl: row.style_ref_upload_id
      ? `/api/uploads/${encodeURIComponent(row.style_ref_upload_id)}/file`
      : null,
    atlasMeta: parseAtlasMeta(row.atlas_meta_json),
    sortOrder: typeof row.sort_order === "number" ? row.sort_order : 0,
    isDefault: row.is_default === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToAppOverride(row: AppOverrideRow): AppConfigOverride {
  return {
    appId: row.app_id,
    refineSystemPrompt: row.refine_system_prompt,
    refineMultimodal: row.refine_multimodal === null ? null : row.refine_multimodal === 1,
    updatedAt: row.updated_at,
  };
}

function parseMetrics(raw: string | null | undefined): JobMetrics | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as JobMetrics) : undefined;
  } catch {
    return undefined;
  }
}

function rowToLoraFavorite(row: LoraFavoriteRow): LoraFavorite {
  let trainedWords: string[] = [];
  try {
    const parsed = JSON.parse(row.trained_words_json);
    if (Array.isArray(parsed)) trainedWords = parsed.filter((x): x is string => typeof x === "string");
  } catch {
    trainedWords = [];
  }
  return {
    id: row.id,
    source: row.source === "civitai" || row.source === "huggingface" ? row.source : "local",
    modelId: row.model_id,
    versionId: row.version_id,
    hfRepo: row.hf_repo,
    hfFilename: row.hf_filename,
    localName: row.local_name,
    label: row.label,
    baseModel: row.base_model,
    baseFamily: row.base_family,
    category: (row.category as LoraCategory | null) ?? null,
    creator: row.creator,
    description: row.description,
    trainedWords,
    recommendedWeight: row.recommended_weight,
    previewUrl: row.cached_preview_path
      ? `/api/loras/favorites/${encodeURIComponent(row.id)}/preview`
      : row.preview_url,
    cachedPreviewPath: row.cached_preview_path,
    sourceUrl: row.source_url,
    downloadUrl: row.download_url,
    fileName: row.file_name,
    fileSizeBytes: row.file_size_bytes,
    notes: row.notes,
    createdAt: row.created_at,
  };
}

function parseMediaRefs(raw: string | null | undefined): MediaRef[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as MediaRef[]) : [];
  } catch {
    return [];
  }
}

function rowToJob(row: JobRow): JobRecord {
  return {
    id: row.id,
    batchId: row.batch_id,
    appId: row.app_id,
    appGroup: row.app_group as AppGroup,
    status: row.status as JobStatus,
    progress: row.progress,
    step: row.step ?? undefined,
    totalSteps: row.total_steps ?? undefined,
    message: row.message ?? undefined,
    error: row.error ?? undefined,
    promptId: row.prompt_id ?? undefined,
    prompt: row.prompt,
    draftPrompt: row.draft_prompt ?? undefined,
    promptPresets: parseAppliedPresets(row.prompt_presets_json),
    seed: row.seed,
    params: JSON.parse(row.params_json) as Record<string, unknown>,
    loras: JSON.parse(row.loras_json) as LoraSelection[],
    mediaRefs: parseMediaRefs(row.media_refs_json),
    outputIds: JSON.parse(row.output_ids_json) as string[],
    metrics: parseMetrics(row.metrics_json),
    createdAt: row.created_at,
    startedAt: row.started_at ?? undefined,
    finishedAt: row.finished_at ?? undefined,
  };
}

function rowToOutput(row: OutputRow): OutputArtifact {
  return {
    id: row.id,
    jobId: row.job_id,
    appId: row.app_id,
    appGroup: row.app_group as AppGroup,
    kind: row.kind as OutputKind,
    fileName: row.file_name,
    relativePath: row.relative_path,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    width: row.width ?? undefined,
    height: row.height ?? undefined,
    durationMs: row.duration_ms ?? undefined,
    metrics: parseMetrics(row.metrics_json),
    prompt: row.prompt,
    draftPrompt: row.draft_prompt ?? undefined,
    promptPresets: parseAppliedPresets(row.prompt_presets_json),
    seed: row.seed,
    params: JSON.parse(row.params_json) as Record<string, unknown>,
    loras: JSON.parse(row.loras_json) as LoraSelection[],
    mediaRefs: parseMediaRefs(row.media_refs_json),
    favorite: row.favorite === 1,
    createdAt: row.created_at,
    comfyFilename: row.comfy_filename ?? undefined,
    comfySubfolder: row.comfy_subfolder ?? undefined,
    comfyType: row.comfy_type ?? undefined,
    latentRef: row.latent_ref ?? undefined,
  };
}

function rowToUpload(row: UploadRow): StoredUpload {
  return {
    id: row.id,
    fileName: row.file_name,
    relativePath: row.relative_path,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    width: row.width ?? undefined,
    height: row.height ?? undefined,
    comfyFilename: row.comfy_filename ?? undefined,
    comfySubfolder: row.comfy_subfolder ?? undefined,
    comfyCacheKey: row.comfy_cache_key ?? undefined,
    createdAt: row.created_at,
    url: `/api/uploads/${row.id}/file`,
  };
}

export class StudioStore {
  private readonly db: DatabaseSync;
  private readonly dataDir: string;
  private readonly outputsDir: string;
  private readonly uploadsDir: string;
  private readonly uploadsCacheDir: string;
  private readonly promptPreviewsDir: string;
  private readonly recipeCoversDir: string;
  private readonly settingsPath: string;
  private readonly defaults: StudioSettings;

  constructor(options: {
    dataDir: string;
    outputsDir: string;
    uploadsDir: string;
    uploadsCacheDir?: string;
    promptPreviewsDir?: string;
    recipeCoversDir?: string;
    defaultSettings: StudioSettings;
  }) {
    this.dataDir = options.dataDir;
    this.outputsDir = options.outputsDir;
    this.uploadsDir = options.uploadsDir;
    this.uploadsCacheDir = options.uploadsCacheDir ?? path.join(this.uploadsDir, "cache");
    this.promptPreviewsDir = options.promptPreviewsDir ?? path.join(this.dataDir, "prompt-previews");
    this.recipeCoversDir = options.recipeCoversDir ?? path.join(this.dataDir, "recipe-covers");
    this.defaults = options.defaultSettings;
    this.settingsPath = path.join(this.dataDir, "settings.json");

    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.outputsDir, { recursive: true });
    fs.mkdirSync(this.uploadsDir, { recursive: true });
    fs.mkdirSync(this.promptPreviewsDir, { recursive: true });

    this.db = new DatabaseSync(path.join(this.dataDir, "studio.db"));
    this.initSchema();
    this.seedDefaultPromptsIfNeeded();
    this.seedCinemaAtlasIfNeeded();
    this.refreshCinemaAtlasTextsIfNeeded();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        batch_id TEXT NOT NULL,
        app_id TEXT NOT NULL,
        app_group TEXT NOT NULL,
        status TEXT NOT NULL,
        progress REAL NOT NULL DEFAULT 0,
        step INTEGER,
        total_steps INTEGER,
        message TEXT,
        error TEXT,
        prompt_id TEXT,
        prompt TEXT NOT NULL,
        seed INTEGER NOT NULL,
        params_json TEXT NOT NULL,
        loras_json TEXT NOT NULL,
        media_refs_json TEXT NOT NULL DEFAULT '[]',
        output_ids_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        started_at TEXT,
        finished_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_jobs_created ON jobs(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);

      CREATE TABLE IF NOT EXISTS outputs (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL,
        app_id TEXT NOT NULL,
        app_group TEXT NOT NULL,
        kind TEXT NOT NULL,
        file_name TEXT NOT NULL,
        relative_path TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        width INTEGER,
        height INTEGER,
        prompt TEXT NOT NULL,
        seed INTEGER NOT NULL,
        params_json TEXT NOT NULL,
        loras_json TEXT NOT NULL,
        media_refs_json TEXT NOT NULL DEFAULT '[]',
        favorite INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        comfy_filename TEXT,
        comfy_subfolder TEXT,
        comfy_type TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_outputs_created ON outputs(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_outputs_group ON outputs(app_group, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_outputs_app ON outputs(app_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS uploads (
        id TEXT PRIMARY KEY,
        file_name TEXT NOT NULL,
        relative_path TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        width INTEGER,
        height INTEGER,
        comfy_filename TEXT,
        comfy_subfolder TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS lora_favorites (
        id TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        model_id INTEGER,
        version_id INTEGER,
        hf_repo TEXT,
        hf_filename TEXT,
        local_name TEXT,
        label TEXT NOT NULL,
        base_model TEXT,
        base_family TEXT,
        category TEXT,
        creator TEXT,
        description TEXT,
        trained_words_json TEXT NOT NULL DEFAULT '[]',
        recommended_weight REAL,
        preview_url TEXT,
        cached_preview_path TEXT,
        source_url TEXT,
        download_url TEXT,
        file_name TEXT,
        file_size_bytes INTEGER,
        notes TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_lora_favorites_created ON lora_favorites(created_at DESC);

      CREATE TABLE IF NOT EXISTS prompt_presets (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        prompt TEXT NOT NULL,
        families_json TEXT NOT NULL DEFAULT '["all"]',
        tags_json TEXT NOT NULL DEFAULT '[]',
        thumbnail_url TEXT,
        thumb_file_name TEXT,
        is_default INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_prompt_presets_kind ON prompt_presets(kind, updated_at DESC);

      CREATE TABLE IF NOT EXISTS app_overrides (
        app_id TEXT PRIMARY KEY,
        refine_system_prompt TEXT,
        refine_multimodal INTEGER,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS studio_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);

    this.ensureColumn("jobs", "media_refs_json", "TEXT NOT NULL DEFAULT '[]'");
    this.ensureColumn("jobs", "draft_prompt", "TEXT");
    this.ensureColumn("jobs", "prompt_presets_json", "TEXT");
    this.ensureColumn("jobs", "metrics_json", "TEXT");
    this.ensureColumn("outputs", "media_refs_json", "TEXT NOT NULL DEFAULT '[]'");
    this.ensureColumn("outputs", "duration_ms", "INTEGER");
    this.ensureColumn("outputs", "metrics_json", "TEXT");
    this.ensureColumn("outputs", "draft_prompt", "TEXT");
    this.ensureColumn("outputs", "prompt_presets_json", "TEXT");
    this.ensureColumn("outputs", "latent_ref", "TEXT");
    this.ensureColumn("uploads", "comfy_cache_key", "TEXT");
    this.ensureColumn("prompt_presets", "prompt_video", "TEXT");
    this.ensureColumn("prompt_presets", "atlas_meta_json", "TEXT");
    this.ensureColumn("prompt_presets", "sort_order", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("prompt_presets", "style_ref_upload_id", "TEXT");
    this.ensureColumn("prompt_presets", "style_ref_enabled", "INTEGER NOT NULL DEFAULT 1");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS generation_recipes (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        source_app_id TEXT NOT NULL,
        model_family TEXT NOT NULL,
        app_group TEXT NOT NULL,
        loras_json TEXT NOT NULL DEFAULT '[]',
        speed_profile TEXT,
        params_json TEXT NOT NULL DEFAULT '{}',
        included_sections_json TEXT NOT NULL DEFAULT '{"aspect":false,"dimensions":false,"prompts":false}',
        prompt_preset_ids_json TEXT NOT NULL DEFAULT '[]',
        style_ref_disabled_ids_json TEXT NOT NULL DEFAULT '[]',
        cover_file_name TEXT,
        cover_url TEXT,
        favorite INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_generation_recipes_family
        ON generation_recipes(model_family, favorite DESC, updated_at DESC);
    `);
  }

  private seedDefaultPromptsIfNeeded(): void {
    const marker = this.db
      .prepare("SELECT value FROM studio_meta WHERE key = 'prompts_seeded_v1'")
      .get() as { value: string } | undefined;
    if (marker?.value === "1") return;
    const now = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO prompt_presets (
        id, kind, title, description, prompt, families_json, tags_json,
        thumbnail_url, thumb_file_name, is_default, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, 1, ?, ?)
    `);
    for (const seed of SEED_PROMPT_PRESETS) {
      stmt.run(
        seed.id,
        seed.kind,
        seed.title,
        seed.description,
        seed.prompt,
        JSON.stringify(seed.families),
        JSON.stringify(seed.tags),
        now,
        now,
      );
    }
    this.db
      .prepare("INSERT INTO studio_meta (key, value) VALUES ('prompts_seeded_v1', '1') ON CONFLICT(key) DO UPDATE SET value = '1'")
      .run();
  }

  private seedCinemaAtlasIfNeeded(): void {
    const marker = this.db
      .prepare("SELECT value FROM studio_meta WHERE key = 'cinema_atlas_seeded_v1'")
      .get() as { value: string } | undefined;
    if (marker?.value === "1") return;
    const atlasPath = path.join(PROJECT_ROOT, "server", "data", "cinema-atlas.json");
    if (!fs.existsSync(atlasPath)) return;
    const thumbsSrcDir = path.join(PROJECT_ROOT, "assets", "cinema-atlas-thumbs");
    const parsed = JSON.parse(fs.readFileSync(atlasPath, "utf8")) as CinemaAtlasSeedFile;
    const entries = Array.isArray(parsed.entries) ? parsed.entries : [];
    const now = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO prompt_presets (
        id, kind, title, description, prompt, prompt_video, families_json, tags_json,
        thumbnail_url, thumb_file_name, atlas_meta_json, sort_order, is_default, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 1, ?, ?)
    `);
    this.db.exec("BEGIN");
    try {
      for (const entry of entries) {
        let thumbFileName: string | null = null;
        if (entry.thumbAsset) {
          const src = path.join(thumbsSrcDir, path.basename(entry.thumbAsset));
          if (fs.existsSync(src)) {
            const safeName = path.basename(entry.thumbAsset);
            const dst = path.join(this.promptPreviewsDir, safeName);
            if (!fs.existsSync(dst)) {
              fs.copyFileSync(src, dst);
            }
            thumbFileName = safeName;
          }
        }
        stmt.run(
          entry.id,
          isPromptPresetKind(entry.kind) ? entry.kind : "function",
          entry.title,
          entry.description ?? "",
          entry.prompt,
          entry.promptVideo ?? null,
          JSON.stringify(Array.isArray(entry.families) && entry.families.length > 0 ? entry.families : ["image", "video"]),
          JSON.stringify(Array.isArray(entry.tags) ? entry.tags : []),
          thumbFileName,
          entry.atlasMeta ? JSON.stringify(entry.atlasMeta) : null,
          typeof entry.sortOrder === "number" ? entry.sortOrder : 0,
          now,
          now,
        );
      }
      this.db
        .prepare("INSERT INTO studio_meta (key, value) VALUES ('cinema_atlas_seeded_v1', '1') ON CONFLICT(key) DO UPDATE SET value = '1'")
        .run();
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  private refreshCinemaAtlasTextsIfNeeded(): void {
    const marker = this.db
      .prepare("SELECT value FROM studio_meta WHERE key = 'cinema_atlas_clean_v4'")
      .get() as { value: string } | undefined;
    if (marker?.value === "1") return;
    const atlasPath = path.join(PROJECT_ROOT, "server", "data", "cinema-atlas.json");
    if (!fs.existsSync(atlasPath)) return;
    const parsed = JSON.parse(fs.readFileSync(atlasPath, "utf8")) as CinemaAtlasSeedFile;
    const entries = Array.isArray(parsed.entries) ? parsed.entries : [];
    // Only update untouched seeded rows (updated_at = created_at) so user edits and deletions stay safe.
    const stmt = this.db.prepare(`
      UPDATE prompt_presets
      SET description = ?, prompt = ?, prompt_video = ?, atlas_meta_json = ?, sort_order = ?
      WHERE id = ? AND is_default = 1 AND updated_at = created_at
    `);
    this.db.exec("BEGIN");
    try {
      for (const entry of entries) {
        stmt.run(
          entry.description ?? "",
          entry.prompt,
          entry.promptVideo ?? null,
          entry.atlasMeta ? JSON.stringify(entry.atlasMeta) : null,
          typeof entry.sortOrder === "number" ? entry.sortOrder : 0,
          entry.id,
        );
      }
      this.db
        .prepare("INSERT INTO studio_meta (key, value) VALUES ('cinema_atlas_clean_v4', '1') ON CONFLICT(key) DO UPDATE SET value = '1'")
        .run();
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  private ensureColumn(table: string, column: string, definition: string): void {
    const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }

  close(): void {
    this.db.close();
  }

  getSettings(): StudioSettings {
    if (!fs.existsSync(this.settingsPath)) {
      return structuredClone(this.defaults);
    }
    const raw = JSON.parse(fs.readFileSync(this.settingsPath, "utf8")) as Partial<StudioSettings>;
    return {
      ...structuredClone(this.defaults),
      ...raw,
      refine: {
        ...this.defaults.refine,
        ...(raw.refine ?? {}),
      },
    };
  }

  saveSettings(patch: Partial<StudioSettings>): StudioSettings {
    const current = this.getSettings();
    const merged: StudioSettings = {
      ...current,
      ...patch,
      refine: {
        ...current.refine,
        ...(patch.refine ?? {}),
      },
    };
    const tmpPath = `${this.settingsPath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(merged, null, 2), "utf8");
    fs.renameSync(tmpPath, this.settingsPath);
    return merged;
  }

  upsertJob(job: JobRecord): JobRecord {
    const stmt = this.db.prepare(`
      INSERT INTO jobs (
        id, batch_id, app_id, app_group, status, progress, step, total_steps,
        message, error, prompt_id, prompt, draft_prompt, prompt_presets_json, seed, params_json, loras_json,
        media_refs_json, output_ids_json, metrics_json, created_at, started_at, finished_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status,
        progress = excluded.progress,
        step = excluded.step,
        total_steps = excluded.total_steps,
        message = excluded.message,
        error = excluded.error,
        prompt_id = excluded.prompt_id,
        output_ids_json = excluded.output_ids_json,
        metrics_json = excluded.metrics_json,
        started_at = excluded.started_at,
        finished_at = excluded.finished_at
    `);
    stmt.run(
      job.id,
      job.batchId,
      job.appId,
      job.appGroup,
      job.status,
      job.progress,
      job.step ?? null,
      job.totalSteps ?? null,
      job.message ?? null,
      job.error ?? null,
      job.promptId ?? null,
      job.prompt,
      job.draftPrompt ?? null,
      job.promptPresets && job.promptPresets.length > 0 ? JSON.stringify(job.promptPresets) : null,
      job.seed,
      JSON.stringify(job.params),
      JSON.stringify(job.loras),
      JSON.stringify(job.mediaRefs ?? []),
      JSON.stringify(job.outputIds),
      job.metrics ? JSON.stringify(job.metrics) : null,
      job.createdAt,
      job.startedAt ?? null,
      job.finishedAt ?? null,
    );
    return job;
  }

  getJob(id: string): JobRecord | null {
    const row = this.db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as JobRow | undefined;
    return row ? rowToJob(row) : null;
  }

  deleteJob(id: string): JobRecord | null {
    const existing = this.getJob(id);
    if (!existing) return null;
    this.db.prepare("DELETE FROM jobs WHERE id = ?").run(id);
    return existing;
  }

  listJobs(limit = 60): JobRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM jobs ORDER BY created_at DESC LIMIT ?")
      .all(limit) as unknown as JobRow[];
    return rows.map(rowToJob);
  }

  recoverInterruptedJobs(): number {
    const now = new Date().toISOString();
    // Only fail jobs that never received a ComfyUI promptId; jobs with promptId are reconciled asynchronously
    const res = this.db
      .prepare(
        "UPDATE jobs SET status = 'failed', error = 'Servidor reiniciado durante a execução.', finished_at = ? WHERE status IN ('queued', 'running') AND (prompt_id IS NULL OR prompt_id = '')",
      )
      .run(now);
    return Number(res.changes);
  }

  listReconcilableJobs(): JobRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM jobs
         WHERE prompt_id IS NOT NULL AND prompt_id != ''
           AND (
             status IN ('queued', 'running')
             OR (status = 'failed' AND error = 'Servidor reiniciado durante a execução.' AND output_ids_json = '[]')
           )
         ORDER BY created_at DESC
         LIMIT 50`,
      )
      .all() as unknown as JobRow[];
    return rows.map(rowToJob);
  }

  insertOutput(output: OutputArtifact): OutputArtifact {
    const stmt = this.db.prepare(`
      INSERT INTO outputs (
        id, job_id, app_id, app_group, kind, file_name, relative_path, mime_type,
        size_bytes, width, height, duration_ms, metrics_json, prompt, draft_prompt, prompt_presets_json, seed, params_json, loras_json,
        media_refs_json, favorite, created_at, comfy_filename, comfy_subfolder, comfy_type, latent_ref
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      output.id,
      output.jobId,
      output.appId,
      output.appGroup,
      output.kind,
      output.fileName,
      output.relativePath,
      output.mimeType,
      output.sizeBytes,
      output.width ?? null,
      output.height ?? null,
      output.durationMs ?? null,
      output.metrics ? JSON.stringify(output.metrics) : null,
      output.prompt,
      output.draftPrompt ?? null,
      output.promptPresets && output.promptPresets.length > 0 ? JSON.stringify(output.promptPresets) : null,
      output.seed,
      JSON.stringify(output.params),
      JSON.stringify(output.loras),
      JSON.stringify(output.mediaRefs ?? []),
      output.favorite ? 1 : 0,
      output.createdAt,
      output.comfyFilename ?? null,
      output.comfySubfolder ?? null,
      output.comfyType ?? null,
      output.latentRef ?? null,
    );
    return output;
  }

  getOutput(id: string): OutputArtifact | null {
    const row = this.db.prepare("SELECT * FROM outputs WHERE id = ?").get(id) as OutputRow | undefined;
    return row ? rowToOutput(row) : null;
  }

  listOutputs(filter: {
    group?: string;
    appId?: string;
    kind?: string;
    favorite?: boolean;
    limit?: number;
  } = {}): OutputArtifact[] {
    const clauses: string[] = [];
    const args: Array<string | number> = [];

    if (filter.group) {
      clauses.push("app_group = ?");
      args.push(filter.group);
    }
    if (filter.appId) {
      clauses.push("app_id = ?");
      args.push(filter.appId);
    }
    if (filter.kind) {
      clauses.push("kind = ?");
      args.push(filter.kind);
    }
    if (filter.favorite !== undefined) {
      clauses.push("favorite = ?");
      args.push(filter.favorite ? 1 : 0);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = Math.max(1, Math.min(filter.limit ?? 120, 500));
    args.push(limit);

    const rows = this.db
      .prepare(`SELECT * FROM outputs ${where} ORDER BY created_at DESC LIMIT ?`)
      .all(...args) as unknown as OutputRow[];
    return rows.map(rowToOutput);
  }

  setOutputFavorite(id: string, favorite: boolean): OutputArtifact | null {
    const res = this.db
      .prepare("UPDATE outputs SET favorite = ? WHERE id = ?")
      .run(favorite ? 1 : 0, id);
    if (Number(res.changes) === 0) return null;
    return this.getOutput(id);
  }

  updateOutputDimensions(id: string, width: number, height: number): void {
    this.db
      .prepare("UPDATE outputs SET width = ?, height = ? WHERE id = ?")
      .run(Math.round(width), Math.round(height), id);
  }

  deleteOutput(id: string): OutputArtifact | null {
    const existing = this.getOutput(id);
    if (!existing) return null;
    this.db.prepare("DELETE FROM outputs WHERE id = ?").run(id);
    const fullPath = this.resolveOutputPath(existing.relativePath);
    if (fullPath && fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }
    return existing;
  }

  resolveOutputPath(relativePath: string): string | null {
    const normalized = path.normalize(relativePath).replace(/^(\.\.[/\\])+/, "");
    const resolved = path.resolve(this.outputsDir, normalized);
    if (!resolved.startsWith(path.resolve(this.outputsDir) + path.sep)) {
      return null;
    }
    return resolved;
  }

  insertUpload(upload: StoredUpload): StoredUpload {
    this.db
      .prepare(
        `INSERT INTO uploads (
          id, file_name, relative_path, mime_type, size_bytes, width, height,
          comfy_filename, comfy_subfolder, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        upload.id,
        upload.fileName,
        upload.relativePath,
        upload.mimeType,
        upload.sizeBytes,
        upload.width ?? null,
        upload.height ?? null,
        upload.comfyFilename ?? null,
        upload.comfySubfolder ?? null,
        upload.createdAt,
      );
    return upload;
  }

  getUpload(id: string): StoredUpload | null {
    const row = this.db.prepare("SELECT * FROM uploads WHERE id = ?").get(id) as UploadRow | undefined;
    return row ? rowToUpload(row) : null;
  }

  listUploads(filter: { kind?: string; limit?: number } = {}): StoredUpload[] {
    const clauses: string[] = [];
    const args: Array<string | number> = [];
    if (filter.kind === "image" || filter.kind === "video" || filter.kind === "audio") {
      clauses.push("mime_type LIKE ?");
      args.push(`${filter.kind}/%`);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = Math.max(1, Math.min(filter.limit ?? 120, 300));
    args.push(limit);
    const rows = this.db
      .prepare(`SELECT * FROM uploads ${where} ORDER BY created_at DESC LIMIT ?`)
      .all(...args) as unknown as UploadRow[];
    return rows.map(rowToUpload);
  }

  updateUploadComfyRef(
    id: string,
    comfyFilename: string,
    comfySubfolder: string,
    comfyCacheKey?: string,
  ): StoredUpload | null {
    this.db
      .prepare("UPDATE uploads SET comfy_filename = ?, comfy_subfolder = ?, comfy_cache_key = ? WHERE id = ?")
      .run(comfyFilename, comfySubfolder, comfyCacheKey ?? null, id);
    return this.getUpload(id);
  }

  deleteUpload(id: string): StoredUpload | null {
    const existing = this.getUpload(id);
    if (!existing) return null;
    this.db.prepare("DELETE FROM uploads WHERE id = ?").run(id);
    const absPath = this.resolveUploadPath(existing.relativePath);
    if (absPath && fs.existsSync(absPath)) {
      try {
        fs.unlinkSync(absPath);
      } catch {
        // ignore fs race
      }
    }
    if (fs.existsSync(this.uploadsCacheDir)) {
      try {
        const cacheRoot = path.resolve(this.uploadsCacheDir);
        const prefix = `${id}_`;
        const posterName = `upload_${id}.jpg`;
        for (const entry of fs.readdirSync(cacheRoot)) {
          if (entry.startsWith(prefix) || entry === posterName || entry.startsWith(`upload_${id}.`)) {
            const target = path.resolve(cacheRoot, entry);
            if (target.startsWith(cacheRoot + path.sep) && fs.existsSync(target)) {
              fs.unlinkSync(target);
            }
          }
        }
      } catch {
        // ignore cache cleanup error
      }
    }
    return existing;
  }

  resolveUploadPath(relativePath: string): string | null {
    const normalized = path.normalize(relativePath).replace(/^(\.\.[/\\])+/, "");
    const resolved = path.resolve(this.uploadsDir, normalized);
    if (!resolved.startsWith(path.resolve(this.uploadsDir) + path.sep)) {
      return null;
    }
    return resolved;
  }

  listPromptPresets(
    filter: {
      kind?: PromptPresetKind;
      group?: PromptCategoryGroup;
      family?: string;
      q?: string;
      hasThumb?: boolean;
    } = {},
  ): PromptPreset[] {
    const clauses: string[] = [];
    const args: Array<string | number> = [];
    if (filter.kind) {
      clauses.push("kind = ?");
      args.push(filter.kind);
    } else if (filter.group === "core") {
      clauses.push("kind IN ('style', 'function')");
    } else if (filter.group === "cinema") {
      const placeholders = CINEMA_CATEGORY_IDS.map(() => "?").join(", ");
      clauses.push(`kind IN (${placeholders})`);
      args.push(...CINEMA_CATEGORY_IDS);
    }
    if (filter.hasThumb) {
      clauses.push("(thumb_file_name IS NOT NULL OR (thumbnail_url IS NOT NULL AND thumbnail_url != ''))");
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const catOrderCases = PROMPT_CATEGORIES.map((c, idx) => `WHEN '${c.id}' THEN ${idx}`).join(" ");
    const rows = this.db
      .prepare(
        `SELECT * FROM prompt_presets ${whereSql}
         ORDER BY
           CASE WHEN thumb_file_name IS NOT NULL OR (thumbnail_url IS NOT NULL AND thumbnail_url != '') THEN 0 ELSE 1 END ASC,
           CASE kind ${catOrderCases} ELSE 999 END ASC,
           sort_order ASC,
           title ASC`,
      )
      .all(...args) as unknown as PromptPresetRow[];
    let items = rows.map(rowToPromptPreset);
    if (filter.family) {
      const fam = filter.family.toLowerCase().trim();
      if (fam && fam !== "all") {
        items = items.filter((p) => p.families.includes("all") || p.families.includes(fam));
      }
    }
    if (filter.q) {
      const needle = filter.q.toLowerCase().trim();
      if (needle) {
        items = items.filter((p) => {
          const hay = `${p.title} ${p.description} ${p.prompt} ${p.promptVideo ?? ""} ${p.tags.join(" ")} ${p.atlasMeta?.definition ?? ""}`.toLowerCase();
          return hay.includes(needle);
        });
      }
    }
    return items;
  }

  listPromptCategories(): PromptCategoryInfo[] {
    const rows = this.db
      .prepare(
        `SELECT kind,
                COUNT(*) AS cnt,
                SUM(CASE WHEN thumb_file_name IS NOT NULL OR (thumbnail_url IS NOT NULL AND thumbnail_url != '') THEN 1 ELSE 0 END) AS thumb_cnt
         FROM prompt_presets
         GROUP BY kind`,
      )
      .all() as Array<{ kind: string; cnt: number; thumb_cnt: number }>;
    const counts = new Map(rows.map((r) => [r.kind, { count: Number(r.cnt ?? 0), thumbs: Number(r.thumb_cnt ?? 0) }]));
    return PROMPT_CATEGORIES.map((cat) => {
      const c = counts.get(cat.id) ?? { count: 0, thumbs: 0 };
      return {
        ...cat,
        count: c.count,
        withThumbCount: c.thumbs,
      };
    });
  }

  getPromptPreset(id: string): PromptPreset | null {
    const row = this.db
      .prepare("SELECT * FROM prompt_presets WHERE id = ?")
      .get(id) as PromptPresetRow | undefined;
    return row ? rowToPromptPreset(row) : null;
  }

  upsertPromptPreset(preset: {
    id: string;
    kind: PromptPresetKind;
    title: string;
    description?: string;
    prompt: string;
    promptVideo?: string | null;
    families?: string[];
    tags?: string[];
    thumbnailUrl?: string | null;
    thumbFileName?: string | null;
    styleRefUploadId?: string | null;
    styleRefEnabled?: boolean;
    atlasMeta?: CinemaAtlasMeta | null;
    sortOrder?: number;
    isDefault?: boolean;
  }): PromptPreset {
    const existing = this.getPromptPreset(preset.id);
    const now = new Date().toISOString();
    const createdAt = existing?.createdAt ?? now;
    const families = preset.families ?? existing?.families ?? ["all"];
    const tags = preset.tags ?? existing?.tags ?? [];
    const promptVideo =
      preset.promptVideo !== undefined ? preset.promptVideo : (existing?.promptVideo ?? null);
    const atlasMeta =
      preset.atlasMeta !== undefined ? preset.atlasMeta : (existing?.atlasMeta ?? null);
    const sortOrder =
      preset.sortOrder !== undefined ? preset.sortOrder : (existing?.sortOrder ?? 0);
    const thumbnailUrl =
      preset.thumbnailUrl !== undefined ? preset.thumbnailUrl : (existing?.thumbnailUrl ?? null);
    const thumbFileName =
      preset.thumbFileName !== undefined ? preset.thumbFileName : (existing?.thumbFileName ?? null);
    const styleRefUploadId =
      preset.styleRefUploadId !== undefined
        ? preset.styleRefUploadId
        : (existing?.styleRefUploadId ?? null);
    const styleRefEnabled =
      preset.styleRefEnabled !== undefined
        ? preset.styleRefEnabled
        : (existing?.styleRefEnabled ?? true);
    if (existing?.thumbFileName && existing.thumbFileName !== thumbFileName) {
      deletePromptThumbFile(this.promptPreviewsDir, existing.thumbFileName);
    }
    const rawExternalThumb = thumbFileName ? null : thumbnailUrl?.startsWith("/api/prompts/") ? null : thumbnailUrl;
    this.db
      .prepare(
        `INSERT INTO prompt_presets (
          id, kind, title, description, prompt, prompt_video, families_json, tags_json,
          thumbnail_url, thumb_file_name, style_ref_upload_id, style_ref_enabled,
          atlas_meta_json, sort_order, is_default, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          kind = excluded.kind,
          title = excluded.title,
          description = excluded.description,
          prompt = excluded.prompt,
          prompt_video = excluded.prompt_video,
          families_json = excluded.families_json,
          tags_json = excluded.tags_json,
          thumbnail_url = excluded.thumbnail_url,
          thumb_file_name = excluded.thumb_file_name,
          style_ref_upload_id = excluded.style_ref_upload_id,
          style_ref_enabled = excluded.style_ref_enabled,
          atlas_meta_json = excluded.atlas_meta_json,
          sort_order = excluded.sort_order,
          updated_at = excluded.updated_at`,
      )
      .run(
        preset.id,
        preset.kind,
        preset.title,
        preset.description ?? existing?.description ?? "",
        preset.prompt,
        promptVideo,
        JSON.stringify(families),
        JSON.stringify(tags),
        rawExternalThumb,
        thumbFileName,
        styleRefUploadId,
        styleRefEnabled ? 1 : 0,
        atlasMeta ? JSON.stringify(atlasMeta) : null,
        sortOrder,
        preset.isDefault ? 1 : existing?.isDefault ? 1 : 0,
        createdAt,
        now,
      );
    return this.getPromptPreset(preset.id)!;
  }

  getRecipe(id: string): GenerationRecipe | null {
    const row = this.db
      .prepare("SELECT * FROM generation_recipes WHERE id = ?")
      .get(id) as RecipeRow | undefined;
    return row ? rowToRecipe(row) : null;
  }

  listRecipes(filter: {
    appId?: string;
    modelFamily?: string;
    q?: string;
  } = {}): GenerationRecipe[] {
    const rows = this.db
      .prepare("SELECT * FROM generation_recipes ORDER BY favorite DESC, updated_at DESC")
      .all() as unknown as RecipeRow[];
    let items = rows.map(rowToRecipe);
    if (filter.appId || filter.modelFamily) {
      const targetAppId = filter.appId ?? "";
      const targetFamily = filter.modelFamily ?? "";
      const matched: GenerationRecipe[] = [];
      for (const r of items) {
        const matchKind = resolveRecipeCompatibility(r, targetAppId, targetFamily);
        if (matchKind) matched.push({ ...r, matchKind });
      }
      matched.sort((a, b) => {
        if (a.matchKind !== b.matchKind) return a.matchKind === "exact" ? -1 : 1;
        if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
      items = matched;
    }
    if (filter.q) {
      const needle = filter.q.toLowerCase().trim();
      if (needle) {
        items = items.filter((r) =>
          `${r.name} ${r.description} ${r.sourceAppId} ${r.modelFamily} ${r.loras.map((l) => l.name).join(" ")}`
            .toLowerCase()
            .includes(needle),
        );
      }
    }
    return items;
  }

  upsertRecipe(input: {
    id: string;
    name: string;
    description?: string;
    sourceAppId: string;
    modelFamily: string;
    appGroup: AppGroup;
    loras?: LoraSelection[];
    speedProfile?: string | null;
    params?: Record<string, unknown>;
    includedSections?: Partial<RecipeIncludedSections>;
    promptPresetIds?: string[];
    styleRefDisabledIds?: string[];
    coverFileName?: string | null;
    coverUrl?: string | null;
    favorite?: boolean;
  }): GenerationRecipe {
    const existing = this.getRecipe(input.id);
    const now = new Date().toISOString();
    const createdAt = existing?.createdAt ?? now;
    const coverFileName =
      input.coverFileName !== undefined ? input.coverFileName : (existing?.coverFileName ?? null);
    const coverUrl = input.coverUrl !== undefined ? input.coverUrl : (existing?.coverUrl ?? null);
    if (existing?.coverFileName && existing.coverFileName !== coverFileName) {
      deleteRecipeCoverFile(this.recipeCoversDir, existing.coverFileName);
    }
    const rawExternalCover = coverFileName ? null : coverUrl?.startsWith("/api/recipes/") ? null : coverUrl;
    const includedSections: RecipeIncludedSections = {
      aspect: input.includedSections?.aspect ?? existing?.includedSections.aspect ?? false,
      dimensions: input.includedSections?.dimensions ?? existing?.includedSections.dimensions ?? false,
      prompts: input.includedSections?.prompts ?? existing?.includedSections.prompts ?? false,
    };
    const loras = input.loras ?? existing?.loras ?? [];
    const speedProfile =
      input.speedProfile !== undefined ? input.speedProfile : (existing?.speedProfile ?? null);
    const params = input.params ?? existing?.params ?? {};
    const promptPresetIds = input.promptPresetIds ?? existing?.promptPresetIds ?? [];
    const styleRefDisabledIds = input.styleRefDisabledIds ?? existing?.styleRefDisabledIds ?? [];
    const favorite = input.favorite !== undefined ? input.favorite : (existing?.favorite ?? false);

    this.db
      .prepare(
        `INSERT INTO generation_recipes (
          id, name, description, source_app_id, model_family, app_group,
          loras_json, speed_profile, params_json, included_sections_json,
          prompt_preset_ids_json, style_ref_disabled_ids_json,
          cover_file_name, cover_url, favorite, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          description = excluded.description,
          source_app_id = excluded.source_app_id,
          model_family = excluded.model_family,
          app_group = excluded.app_group,
          loras_json = excluded.loras_json,
          speed_profile = excluded.speed_profile,
          params_json = excluded.params_json,
          included_sections_json = excluded.included_sections_json,
          prompt_preset_ids_json = excluded.prompt_preset_ids_json,
          style_ref_disabled_ids_json = excluded.style_ref_disabled_ids_json,
          cover_file_name = excluded.cover_file_name,
          cover_url = excluded.cover_url,
          favorite = excluded.favorite,
          updated_at = excluded.updated_at`,
      )
      .run(
        input.id,
        input.name,
        input.description ?? existing?.description ?? "",
        input.sourceAppId,
        input.modelFamily,
        input.appGroup,
        JSON.stringify(loras),
        speedProfile,
        JSON.stringify(params),
        JSON.stringify(includedSections),
        JSON.stringify(promptPresetIds),
        JSON.stringify(styleRefDisabledIds),
        coverFileName,
        rawExternalCover,
        favorite ? 1 : 0,
        createdAt,
        now,
      );
    return this.getRecipe(input.id)!;
  }

  deleteRecipe(id: string): GenerationRecipe | null {
    const existing = this.getRecipe(id);
    if (!existing) return null;
    this.db.prepare("DELETE FROM generation_recipes WHERE id = ?").run(id);
    if (existing.coverFileName) {
      deleteRecipeCoverFile(this.recipeCoversDir, existing.coverFileName);
    }
    return existing;
  }

  countPromptsUsingStyleRefUpload(uploadId: string): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM prompt_presets WHERE style_ref_upload_id = ?")
      .get(uploadId) as { cnt: number } | undefined;
    return Number(row?.cnt ?? 0);
  }

  deletePromptPreset(id: string): PromptPreset | null {
    const existing = this.getPromptPreset(id);
    if (!existing) return null;
    this.db.prepare("DELETE FROM prompt_presets WHERE id = ?").run(id);
    if (existing.thumbFileName) {
      deletePromptThumbFile(this.promptPreviewsDir, existing.thumbFileName);
    }
    return existing;
  }

  listAppOverrides(): AppConfigOverride[] {
    const rows = this.db
      .prepare("SELECT * FROM app_overrides ORDER BY app_id ASC")
      .all() as unknown as AppOverrideRow[];
    return rows.map(rowToAppOverride);
  }

  getAppOverride(appId: string): AppConfigOverride | null {
    const row = this.db
      .prepare("SELECT * FROM app_overrides WHERE app_id = ?")
      .get(appId) as AppOverrideRow | undefined;
    return row ? rowToAppOverride(row) : null;
  }

  upsertAppOverride(
    appId: string,
    patch: { refineSystemPrompt?: string | null; refineMultimodal?: boolean | null },
  ): AppConfigOverride {
    const existing = this.getAppOverride(appId);
    const now = new Date().toISOString();
    const sys =
      patch.refineSystemPrompt !== undefined
        ? patch.refineSystemPrompt
        : (existing?.refineSystemPrompt ?? null);
    const mm =
      patch.refineMultimodal !== undefined
        ? patch.refineMultimodal
        : (existing?.refineMultimodal ?? null);
    this.db
      .prepare(
        `INSERT INTO app_overrides (app_id, refine_system_prompt, refine_multimodal, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(app_id) DO UPDATE SET
           refine_system_prompt = excluded.refine_system_prompt,
           refine_multimodal = excluded.refine_multimodal,
           updated_at = excluded.updated_at`,
      )
      .run(appId, sys, mm === null ? null : mm ? 1 : 0, now);
    return this.getAppOverride(appId)!;
  }

  deleteAppOverride(appId: string): boolean {
    const res = this.db.prepare("DELETE FROM app_overrides WHERE app_id = ?").run(appId);
    return Number(res.changes) > 0;
  }

  listLoraFavorites(): LoraFavorite[] {
    const rows = this.db
      .prepare("SELECT * FROM lora_favorites ORDER BY created_at DESC")
      .all() as unknown as LoraFavoriteRow[];
    return rows.map(rowToLoraFavorite);
  }

  getLoraFavorite(id: string): LoraFavorite | null {
    const row = this.db
      .prepare("SELECT * FROM lora_favorites WHERE id = ?")
      .get(id) as LoraFavoriteRow | undefined;
    return row ? rowToLoraFavorite(row) : null;
  }

  upsertLoraFavorite(fav: LoraFavorite): LoraFavorite {
    const stmt = this.db.prepare(`
      INSERT INTO lora_favorites (
        id, source, model_id, version_id, hf_repo, hf_filename, local_name,
        label, base_model, base_family, category, creator, description,
        trained_words_json, recommended_weight, preview_url, cached_preview_path,
        source_url, download_url, file_name, file_size_bytes, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        source = excluded.source,
        model_id = COALESCE(excluded.model_id, lora_favorites.model_id),
        version_id = COALESCE(excluded.version_id, lora_favorites.version_id),
        hf_repo = COALESCE(excluded.hf_repo, lora_favorites.hf_repo),
        hf_filename = COALESCE(excluded.hf_filename, lora_favorites.hf_filename),
        local_name = COALESCE(excluded.local_name, lora_favorites.local_name),
        label = excluded.label,
        base_model = COALESCE(excluded.base_model, lora_favorites.base_model),
        base_family = COALESCE(excluded.base_family, lora_favorites.base_family),
        category = COALESCE(excluded.category, lora_favorites.category),
        creator = COALESCE(excluded.creator, lora_favorites.creator),
        description = COALESCE(excluded.description, lora_favorites.description),
        trained_words_json = excluded.trained_words_json,
        recommended_weight = COALESCE(excluded.recommended_weight, lora_favorites.recommended_weight),
        preview_url = COALESCE(excluded.preview_url, lora_favorites.preview_url),
        cached_preview_path = COALESCE(excluded.cached_preview_path, lora_favorites.cached_preview_path),
        source_url = COALESCE(excluded.source_url, lora_favorites.source_url),
        download_url = COALESCE(excluded.download_url, lora_favorites.download_url),
        file_name = COALESCE(excluded.file_name, lora_favorites.file_name),
        file_size_bytes = COALESCE(excluded.file_size_bytes, lora_favorites.file_size_bytes),
        notes = COALESCE(excluded.notes, lora_favorites.notes)
    `);
    stmt.run(
      fav.id,
      fav.source,
      fav.modelId ?? null,
      fav.versionId ?? null,
      fav.hfRepo ?? null,
      fav.hfFilename ?? null,
      fav.localName ?? null,
      fav.label,
      fav.baseModel ?? null,
      fav.baseFamily ?? null,
      fav.category ?? null,
      fav.creator ?? null,
      fav.description ?? null,
      JSON.stringify(fav.trainedWords ?? []),
      fav.recommendedWeight ?? null,
      fav.previewUrl ?? null,
      fav.cachedPreviewPath ?? null,
      fav.sourceUrl ?? null,
      fav.downloadUrl ?? null,
      fav.fileName ?? null,
      fav.fileSizeBytes ?? null,
      fav.notes ?? null,
      fav.createdAt,
    );
    return this.getLoraFavorite(fav.id)!;
  }

  deleteLoraFavorite(id: string): LoraFavorite | null {
    const existing = this.getLoraFavorite(id);
    if (!existing) return null;
    this.db.prepare("DELETE FROM lora_favorites WHERE id = ?").run(id);
    return existing;
  }
}
