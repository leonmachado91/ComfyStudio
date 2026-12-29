import type {
  AppConfigOverride,
  AppMetricEstimate,
  CinemaAtlasMeta,
  CivitaiModel,
  DownloadTask,
  GenerationRecipe,
  HealthInfo,
  HfModelDetail,
  HfModelSummary,
  JobRecord,
  LatentCatalog,
  LoraCategory,
  LoraFavorite,
  LoraItem,
  MediaRef,
  OutputArtifact,
  PresetMakerDraft,
  PresetMakerKeyframe,
  PresetMakerMessage,
  PromptCategoryInfo,
  PromptPreset,
  PromptPresetKind,
  RecipeIncludedSections,
  StudioApp,
  StudioEvent,
  StudioSettings,
  SystemPromptTemplate,
} from "./types";

async function jsonRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const body = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(body?.error ?? `HTTP ${res.status}`);
  }
  return body;
}

export const api = {
  health: () => jsonRequest<HealthInfo>("/api/health"),
  apps: () => jsonRequest<{ apps: StudioApp[] }>("/api/apps"),
  revalidateApps: () => jsonRequest<{ apps: StudioApp[] }>("/api/apps/revalidate", { method: "POST" }),
  systemPromptTemplates: () =>
    jsonRequest<{ templates: SystemPromptTemplate[] }>("/api/system-prompt-templates"),
  updateAppConfig: (
    appId: string,
    payload: { refine_system_prompt?: string | null; refine_multimodal?: boolean | null },
  ) =>
    jsonRequest<{ app: StudioApp }>(`/api/apps/${encodeURIComponent(appId)}/config`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  resetAppConfig: (appId: string) =>
    jsonRequest<{ app: StudioApp }>(`/api/apps/${encodeURIComponent(appId)}/config`, {
      method: "DELETE",
    }),
  promptCategories: () =>
    jsonRequest<{ categories: PromptCategoryInfo[] }>("/api/prompt-categories"),
  prompts: (kind?: PromptPresetKind) =>
    jsonRequest<{ prompts: PromptPreset[] }>(
      `/api/prompts${kind ? `?kind=${encodeURIComponent(kind)}` : ""}`,
    ),
  createPrompt: (payload: {
    kind: PromptPresetKind;
    title: string;
    description?: string;
    prompt: string;
    promptVideo?: string | null;
    families?: string[];
    tags?: string[];
    thumbnailUrl?: string | null;
    atlasMeta?: CinemaAtlasMeta | null;
  }) =>
    jsonRequest<{ prompt: PromptPreset }>("/api/prompts", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updatePrompt: (
    id: string,
    payload: Partial<{
      kind: PromptPresetKind;
      title: string;
      description: string;
      prompt: string;
      promptVideo: string | null;
      families: string[];
      tags: string[];
      thumbnailUrl: string | null;
      atlasMeta: CinemaAtlasMeta | null;
    }>,
  ) =>
    jsonRequest<{ prompt: PromptPreset }>(`/api/prompts/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deletePrompt: (id: string) =>
    jsonRequest<{ deleted: string }>(`/api/prompts/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  async uploadPromptThumbFile(id: string, file: Blob, fileName: string): Promise<{ prompt: PromptPreset }> {
    const res = await fetch(`/api/prompts/${encodeURIComponent(id)}/thumb`, {
      method: "POST",
      headers: {
        "Content-Type": file.type || "image/png",
        "X-File-Name": encodeURIComponent(fileName),
      },
      body: file,
    });
    const body = (await res.json()) as { prompt: PromptPreset; error?: string };
    if (!res.ok) throw new Error(body?.error ?? `HTTP ${res.status}`);
    return body;
  },
  setPromptThumbRef: (
    id: string,
    payload: { outputId?: string; uploadId?: string; url?: string; clear?: boolean },
  ) =>
    jsonRequest<{ prompt: PromptPreset }>(`/api/prompts/${encodeURIComponent(id)}/thumb`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  deleteUpload: (id: string) =>
    jsonRequest<{ deleted: string }>(`/api/uploads/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  latents: () => jsonRequest<LatentCatalog>("/api/latents"),
  loras: (includeTechnical = false) =>
    jsonRequest<{ loras: LoraItem[] }>(
      `/api/loras${includeTechnical ? "?includeTechnical=true" : ""}`,
    ),
  updateLoraMeta: (payload: {
    name: string;
    label?: string;
    description?: string;
    trainedWords?: string[];
    baseModel?: string;
    baseFamily?: string;
    category?: string;
    catalogHidden?: boolean;
    recommendedWeight?: number | null;
    notes?: string;
    civitaiUrl?: string | null;
    hfUrl?: string | null;
  }) =>
    jsonRequest<{ ok: true }>("/api/loras/meta", {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  linkLoraHf: (payload: { name: string; input: string }) =>
    jsonRequest<{ ok: true; item: LoraItem }>("/api/loras/link-hf", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  searchHf: (params: {
    query?: string;
    baseModel?: string;
    sort?: string;
    limit?: number;
    cursor?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params.query) qs.set("query", params.query);
    if (params.baseModel && params.baseModel !== "all") qs.set("baseModel", params.baseModel);
    if (params.sort) qs.set("sort", params.sort);
    if (params.limit) qs.set("limit", String(params.limit));
    if (params.cursor) qs.set("cursor", params.cursor);
    return jsonRequest<{ items: HfModelSummary[]; metadata: { nextCursor?: string } }>(
      `/api/hf/models?${qs.toString()}`,
    );
  },
  hfRepoDetail: (repoId: string) =>
    jsonRequest<{ model: HfModelDetail }>(`/api/hf/repo?id=${encodeURIComponent(repoId)}`),
  moveLora: (payload: { name: string; baseFamily: string; category: string }) =>
    jsonRequest<{ ok: true; item: LoraItem }>("/api/loras/move", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  identifyLora: (name: string) =>
    jsonRequest<{ matched: boolean; source?: "civitai" | "huggingface"; item: LoraItem }>("/api/loras/identify", {
      method: "POST",
      body: JSON.stringify({ name }),
    }),
  checkLoraUpdates: (payload: { name?: string; includeTechnical?: boolean } = {}) =>
    jsonRequest<{ checked: number; updatesFound: number; items: LoraItem[] }>(
      "/api/loras/check-updates",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),
  deleteLora: (name: string) =>
    jsonRequest<{ deleted: string }>(`/api/loras?name=${encodeURIComponent(name)}`, {
      method: "DELETE",
    }),
  loraFavorites: () => jsonRequest<{ favorites: LoraFavorite[] }>("/api/loras/favorites"),
  saveLoraFavorite: (payload: Omit<Partial<LoraFavorite>, "createdAt"> & { label: string }) =>
    jsonRequest<{ favorite: LoraFavorite }>("/api/loras/favorites", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  deleteLoraFavorite: (id: string) =>
    jsonRequest<{ deleted: string }>(`/api/loras/favorites/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  metricsEstimates: (appId?: string) =>
    appId
      ? jsonRequest<{ estimate: AppMetricEstimate }>(
          `/api/metrics/estimates?appId=${encodeURIComponent(appId)}`,
        )
      : jsonRequest<{ estimates: AppMetricEstimate[] }>("/api/metrics/estimates"),
  metricsSummary: () => jsonRequest<{ estimates: AppMetricEstimate[] }>("/api/metrics/summary"),
  searchCivitai: (params: {
    query?: string;
    tag?: string;
    baseModels?: string[];
    types?: string[];
    sort?: string;
    period?: string;
    nsfw?: boolean;
    limit?: number;
    cursor?: string;
    page?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.query) qs.set("query", params.query);
    if (params.tag) qs.set("tag", params.tag);
    if (params.baseModels && params.baseModels.length > 0) {
      for (const bm of params.baseModels) qs.append("baseModels", bm);
    }
    if (params.types && params.types.length > 0) {
      for (const t of params.types) qs.append("types", t);
    }
    if (params.sort) qs.set("sort", params.sort);
    if (params.period) qs.set("period", params.period);
    if (params.limit) qs.set("limit", String(params.limit));
    if (params.cursor) qs.set("cursor", params.cursor);
    else if (params.page && params.page > 1) qs.set("page", String(params.page));
    qs.set("nsfw", params.nsfw ? "true" : "false");
    return jsonRequest<{
      items: CivitaiModel[];
      metadata: { nextCursor?: string; nextPage?: string; currentPage?: number; pageSize?: number };
    }>(`/api/civitai/models?${qs.toString()}`);
  },
  civitaiModelDetail: (modelId: number) =>
    jsonRequest<{ model: CivitaiModel }>(`/api/civitai/models/${modelId}`),
  downloads: () => jsonRequest<{ downloads: DownloadTask[] }>("/api/downloads"),
  startCivitaiDownload: (payload: {
    modelId?: number;
    versionId?: number;
    fileName: string;
    downloadUrl: string;
    subfolder?: string;
    baseFamily?: string;
    category?: string;
    replaceRelativeName?: string;
    previewUrl?: string | null;
    metadata?: Record<string, unknown>;
  }) =>
    jsonRequest<{ task: DownloadTask }>("/api/civitai/download", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  cancelDownload: (id: string) =>
    jsonRequest<{ task: DownloadTask }>(`/api/downloads/${encodeURIComponent(id)}/cancel`, {
      method: "POST",
    }),
  jobs: (limit = 60) => jsonRequest<{ jobs: JobRecord[] }>(`/api/jobs?limit=${limit}`),
  uploads: (params: { kind?: "image" | "video" | "audio"; limit?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.kind) qs.set("kind", params.kind);
    if (params.limit) qs.set("limit", String(params.limit));
    return jsonRequest<{ uploads: MediaRef[] }>(`/api/uploads?${qs.toString()}`);
  },
  outputs: (params: { group?: string; appId?: string; limit?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.group) qs.set("group", params.group);
    if (params.appId) qs.set("appId", params.appId);
    if (params.limit) qs.set("limit", String(params.limit));
    return jsonRequest<{ outputs: OutputArtifact[] }>(`/api/outputs?${qs.toString()}`);
  },
  async uploadFile(file: Blob, fileName: string, mimeType?: string): Promise<{ upload: MediaRef }> {
    const resolvedType = mimeType || file.type || "image/png";
    const res = await fetch("/api/uploads", {
      method: "POST",
      headers: {
        "Content-Type": resolvedType,
        "X-File-Name": encodeURIComponent(fileName),
      },
      body: file,
    });
    const body = (await res.json()) as { upload: MediaRef; error?: string };
    if (!res.ok) {
      throw new Error(body?.error ?? `HTTP ${res.status}`);
    }
    return body;
  },
  setPromptStyleRef: (
    id: string,
    payload: {
      outputId?: string;
      uploadId?: string;
      copyFromThumb?: boolean;
      clear?: boolean;
      enabled?: boolean;
    },
  ) =>
    jsonRequest<{ prompt: PromptPreset }>(
      `/api/prompts/${encodeURIComponent(id)}/style-ref`,
      { method: "POST", body: JSON.stringify(payload) },
    ),
  async setPromptStyleRefFile(
    id: string,
    file: Blob,
    fileName: string,
  ): Promise<{ prompt: PromptPreset; upload: MediaRef }> {
    const res = await fetch(`/api/prompts/${encodeURIComponent(id)}/style-ref`, {
      method: "POST",
      headers: {
        "Content-Type": file.type || "image/png",
        "X-File-Name": encodeURIComponent(fileName),
      },
      body: file,
    });
    const body = (await res.json()) as { prompt: PromptPreset; upload: MediaRef; error?: string };
    if (!res.ok) throw new Error(body?.error ?? `HTTP ${res.status}`);
    return body;
  },
  listRecipes: (params: { appId?: string; family?: string; q?: string } = {}) => {
    const qs = new URLSearchParams();
    if (params.appId) qs.set("appId", params.appId);
    if (params.family) qs.set("family", params.family);
    if (params.q) qs.set("q", params.q);
    const tail = qs.toString();
    return jsonRequest<{ recipes: GenerationRecipe[] }>(`/api/recipes${tail ? `?${tail}` : ""}`);
  },
  createRecipe: (payload: {
    name: string;
    description?: string;
    sourceAppId: string;
    loras?: GenerationRecipe["loras"];
    speedProfile?: string | null;
    params?: Record<string, unknown>;
    includedSections?: Partial<RecipeIncludedSections>;
    promptPresetIds?: string[];
    styleRefDisabledIds?: string[];
    coverOutputId?: string | null;
    coverUploadId?: string | null;
    favorite?: boolean;
  }) =>
    jsonRequest<{ recipe: GenerationRecipe }>("/api/recipes", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateRecipe: (
    id: string,
    payload: {
      name?: string;
      description?: string;
      loras?: GenerationRecipe["loras"];
      speedProfile?: string | null;
      params?: Record<string, unknown>;
      includedSections?: Partial<RecipeIncludedSections>;
      promptPresetIds?: string[];
      styleRefDisabledIds?: string[];
      favorite?: boolean;
    },
  ) =>
    jsonRequest<{ recipe: GenerationRecipe }>(`/api/recipes/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteRecipe: (id: string) =>
    jsonRequest<{ deleted: string }>(`/api/recipes/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  setRecipeCover: (
    id: string,
    payload: { outputId?: string; uploadId?: string; clear?: boolean },
  ) =>
    jsonRequest<{ recipe: GenerationRecipe }>(
      `/api/recipes/${encodeURIComponent(id)}/cover`,
      { method: "POST", body: JSON.stringify(payload) },
    ),
  async setRecipeCoverFile(
    id: string,
    file: Blob,
    fileName: string,
  ): Promise<{ recipe: GenerationRecipe }> {
    const res = await fetch(`/api/recipes/${encodeURIComponent(id)}/cover`, {
      method: "POST",
      headers: {
        "Content-Type": file.type || "image/png",
        "X-File-Name": encodeURIComponent(fileName),
      },
      body: file,
    });
    const body = (await res.json()) as { recipe: GenerationRecipe; error?: string };
    if (!res.ok) throw new Error(body?.error ?? `HTTP ${res.status}`);
    return body;
  },
  extractKeyframes: (uploadId: string, count = 5) =>
    jsonRequest<{ keyframes: PresetMakerKeyframe[] }>("/api/preset-maker/keyframes", {
      method: "POST",
      body: JSON.stringify({ uploadId, count }),
    }),
  promoteKeyframe: (uploadId: string, fileName: string) =>
    jsonRequest<{ upload: MediaRef }>("/api/preset-maker/promote-frame", {
      method: "POST",
      body: JSON.stringify({ uploadId, fileName }),
    }),
  presetMakerChat: (payload: {
    messages: PresetMakerMessage[];
    uploadIds: string[];
    keyframes: Array<{ uploadId: string; fileName: string }>;
    currentDraft: PresetMakerDraft | null;
  }) =>
    jsonRequest<{
      reply: string;
      draft: PresetMakerDraft | null;
      warnings: string[];
      provider: string;
      model: string;
    }>("/api/preset-maker/chat", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  refine: (payload: {
    appId: string;
    prompt: string;
    presetIds?: string[];
    styleRefDisabledIds?: string[];
    mediaRefs?: MediaRef[];
  }) =>
    jsonRequest<{
      refinedPrompt: string;
      provider: string;
      model: string;
      styleRefs?: MediaRef[];
      styleRefWarnings?: string[];
    }>("/api/refine", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  settings: () => jsonRequest<{ settings: StudioSettings }>("/api/settings"),
  saveSettings: (patch: Partial<StudioSettings>) =>
    jsonRequest<{ settings: StudioSettings }>("/api/settings", {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  testRefine: (refine: StudioSettings["refine"]) =>
    jsonRequest<{ ok: true; provider: string; model: string; sample: string }>(
      "/api/settings/test-refine",
      {
        method: "POST",
        body: JSON.stringify({ refine }),
      },
    ),
  generate: (appId: string, params: Record<string, unknown>) =>
    jsonRequest<{ jobs: JobRecord[] }>("/api/generate", {
      method: "POST",
      body: JSON.stringify({ appId, params }),
    }),
  cancelJob: (jobId: string) =>
    jsonRequest<{ job: JobRecord }>(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, { method: "POST" }),
  retryJob: (jobId: string) =>
    jsonRequest<{ jobs: JobRecord[] }>(`/api/jobs/${encodeURIComponent(jobId)}/retry`, { method: "POST" }),
  deleteJob: (jobId: string) =>
    jsonRequest<{ deleted: string }>(`/api/jobs/${encodeURIComponent(jobId)}`, { method: "DELETE" }),
  setFavorite: (outputId: string, favorite: boolean) =>
    jsonRequest<{ output: OutputArtifact }>(`/api/outputs/${encodeURIComponent(outputId)}`, {
      method: "PATCH",
      body: JSON.stringify({ favorite }),
    }),
  deleteOutput: (outputId: string) =>
    jsonRequest<{ deleted: string }>(`/api/outputs/${encodeURIComponent(outputId)}`, {
      method: "DELETE",
    }),
  async extractVideoFrame(
    outputId: string,
    blob: Blob,
    label: string,
  ): Promise<{ output: OutputArtifact }> {
    const res = await fetch(`/api/outputs/${encodeURIComponent(outputId)}/frame`, {
      method: "POST",
      headers: {
        "Content-Type": blob.type || "image/png",
        "X-Frame-Label": encodeURIComponent(label),
      },
      body: blob,
    });
    const body = (await res.json()) as { output: OutputArtifact; error?: string };
    if (!res.ok) throw new Error(body?.error ?? `HTTP ${res.status}`);
    return body;
  },
  subscribeEvents(onEvent: (event: StudioEvent) => void, onReconnect?: () => void): () => void {
    const source = new EventSource("/api/events");
    let openedOnce = false;
    source.addEventListener("open", () => {
      if (openedOnce) onReconnect?.();
      openedOnce = true;
    });
    const types: StudioEvent["type"][] = [
      "job.updated",
      "job.removed",
      "output.created",
      "output.updated",
      "output.deleted",
      "comfy.status",
      "download.updated",
      "lora.favorites.updated",
      "prompts.updated",
      "recipes.updated",
      "apps.updated",
    ];
    for (const type of types) {
      source.addEventListener(type, (ev) => {
        try {
          onEvent(JSON.parse((ev as MessageEvent<string>).data) as StudioEvent);
        } catch {
          // ignore malformed SSE packet
        }
      });
    }
    return () => source.close();
  },
};
