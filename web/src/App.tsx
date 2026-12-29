import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { postMessageToParent } from "./utils/parentOrigin";
import { AppEditModal } from "./components/AppEditModal";
import { Composer } from "./components/Composer";
import type { MaskCanvasHandle } from "./components/edit/MaskCanvas";
import { GalleryByDate } from "./components/GalleryByDate";
import { PreviewModal } from "./components/PreviewModal";
import { QueueDock } from "./components/QueueDock";
import { Rail, type ActiveView } from "./components/Rail";
import { ExtensionErrorBoundary } from "./extensions/ExtensionErrorBoundary";
import { getAppUIExtension } from "./extensions/registry";
import { AppsCatalog } from "./pages/AppsCatalog";
import { EditWorkspace, type EditHistoryItem } from "./pages/EditWorkspace";
import { GeneralGallery } from "./pages/GeneralGallery";
import { HomePage } from "./pages/HomePage";
import { LorasPage } from "./pages/LorasPage";
import { OutpaintWorkspace, type OutpaintPads, type OutpaintSource } from "./pages/OutpaintWorkspace";
import { PromptsPage } from "./pages/PromptsPage";
import { PresetMakerPage } from "./pages/PresetMakerPage";
import { RecipeSaveModal, type RecipeSaveSeed } from "./components/RecipeSaveModal";
import { applyRecipeToAppState, isRecipeDirty } from "./state/recipeUtils";
import { UpscaleWorkspace, type UpscaleSource } from "./pages/UpscaleWorkspace";
import { SettingsModal, type SettingsTabId } from "./settings/SettingsModal";
import { defaultsForApp, transferDraft } from "./state/draftStore";
import type {
  DownloadTask,
  GenerationRecipe,
  HealthInfo,
  JobRecord,
  LatentCatalog,
  LoraItem,
  MediaRef,
  OutputArtifact,
  PromptPreset,
  StudioApp,
  StudioLatentEntry,
} from "./types";

function sortAppsInGroup(list: StudioApp[]): StudioApp[] {
  return [...list].sort((a, b) => {
    if (a.variant_order !== b.variant_order) return a.variant_order - b.variant_order;
    const fam = a.family_label.localeCompare(b.family_label);
    if (fam !== 0) return fam;
    return a.short_name.localeCompare(b.short_name);
  });
}

function pickPreferredApp(
  apps: StudioApp[],
  predicate: (app: StudioApp) => boolean,
): StudioApp | undefined {
  return sortAppsInGroup(apps.filter(predicate))[0];
}

interface LastRunSnapshot {
  appId: string;
  values: Record<string, unknown>;
  draftPrompt?: string;
  mediaRefs: MediaRef[];
  baseUrl?: string;
  hadRandomSeed: boolean;
}

function isGroupView(view: ActiveView): view is "image-gen" | "image-edit" | "image-upscale" | "image-outpaint" | "video" | "upscale" | "audio" | "standalone" {
  return (
    view !== "home" &&
    view !== "apps" &&
    view !== "gallery" &&
    view !== "loras" &&
    view !== "prompts" &&
    view !== "preset-maker"
  );
}

export function App() {
  const [apps, setApps] = useState<StudioApp[]>([]);
  const [activeView, setActiveView] = useState<ActiveView>("home");
  const [activeAppId, setActiveAppId] = useState<string>("");
  const [valuesByApp, setValuesByApp] = useState<Record<string, Record<string, unknown>>>({});
  const [loras, setLoras] = useState<LoraItem[]>([]);
  const [downloads, setDownloads] = useState<DownloadTask[]>([]);
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [outputs, setOutputs] = useState<OutputArtifact[]>([]);
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [globalRefMaxMp, setGlobalRefMaxMp] = useState(1.0);
  const [appCovers, setAppCovers] = useState<Record<string, string>>({});
  const [previewState, setPreviewState] = useState<{
    output: OutputArtifact;
    list: OutputArtifact[];
  } | null>(null);
  const [autoRefine, setAutoRefine] = useState(false);
  const [refining, setRefining] = useState(false);
  const [refineFlash, setRefineFlash] = useState(false);
  const [draftByApp, setDraftByApp] = useState<Record<string, { draft: string; refined: string }>>({});
  const [editHistory, setEditHistory] = useState<EditHistoryItem[]>([]);
  const [editSelectedId, setEditSelectedId] = useState<string | null>(null);
  const [editCompareOpen, setEditCompareOpen] = useState(false);
  const [editHasMask, setEditHasMask] = useState(false);
  const [editPendingMaskUrl, setEditPendingMaskUrl] = useState<string | null>(null);
  const [upscaleSource, setUpscaleSource] = useState<UpscaleSource | null>(null);
  const [upscaleResult, setUpscaleResult] = useState<OutputArtifact | null>(null);
  const [upscaleCompareOpen, setUpscaleCompareOpen] = useState(true);
  const [outpaintSource, setOutpaintSource] = useState<OutpaintSource | null>(null);
  const [outpaintPads, setOutpaintPads] = useState<OutpaintPads>({
    padLeft: 0,
    padRight: 0,
    padTop: 0,
    padBottom: 0,
    rotateDeg: 0,
  });
  const [outpaintResult, setOutpaintResult] = useState<OutputArtifact | null>(null);
  const [prompts, setPrompts] = useState<PromptPreset[]>([]);
  const [promptPresetsByApp, setPromptPresetsByApp] = useState<Record<string, string[]>>({});
  const [disabledStyleRefByApp, setDisabledStyleRefByApp] = useState<Record<string, string[]>>({});
  const [recipes, setRecipes] = useState<GenerationRecipe[]>([]);
  const [appliedRecipeByApp, setAppliedRecipeByApp] = useState<Record<string, string | null>>({});
  const [recipeModalSeed, setRecipeModalSeed] = useState<RecipeSaveSeed | null>(null);
  const [llmConfigured, setLlmConfigured] = useState(false);
  const [editingApp, setEditingApp] = useState<StudioApp | null>(null);
  const lastAppByGroupRef = useRef<Record<string, string>>({});
  const lastMediaByGroupRef = useRef<Record<string, MediaRef[]>>({});
  const lastMediaSourceAppByGroupRef = useRef<Record<string, StudioApp>>({});
  const [latentCatalog, setLatentCatalog] = useState<LatentCatalog>({ studioOutputs: [], comfyFiles: [] });
  const [lastRunByApp, setLastRunByApp] = useState<Record<string, LastRunSnapshot>>({});
  const editParentUrlByJobIdRef = useRef<Map<string, string>>(new Map());
  const prevActiveEditIdRef = useRef<string | null>(null);
  const maskCanvasRef = useRef<MaskCanvasHandle | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTabId>("refine");
  const [errorToast, setErrorToast] = useState<string | null>(null);

  const showError = useCallback((message: string) => {
    setErrorToast(message);
    setTimeout(() => setErrorToast((prev) => (prev === message ? null : prev)), 4500);
  }, []);

  const refreshLoras = useCallback(() => {
    api.loras().then((r) => setLoras(r.loras)).catch(() => {});
  }, []);

  const refreshPrompts = useCallback(() => {
    api.prompts().then((r) => setPrompts(r.prompts)).catch(() => {});
  }, []);

  const refreshRecipes = useCallback(() => {
    api.listRecipes().then((r) => setRecipes(r.recipes)).catch(() => {});
  }, []);

  const refreshApps = useCallback(() => {
    api.apps().then((r) => setApps(r.apps)).catch(() => {});
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [healthRes, appsRes, jobsRes, outputsRes, dlRes, settingsRes, promptsRes, recipesRes] = await Promise.all([
          api.health(),
          api.apps(),
          api.jobs(80),
          api.outputs({ limit: 300 }),
          api.downloads(),
          api.settings(),
          api.prompts().catch(() => ({ prompts: [] as PromptPreset[] })),
          api.listRecipes().catch(() => ({ recipes: [] as GenerationRecipe[] })),
        ]);
        if (!mounted) return;
        setHealth(healthRes);
        setApps(appsRes.apps);
        setJobs(jobsRes.jobs);
        setOutputs(outputsRes.outputs);
        setDownloads(dlRes.downloads);
        setPrompts(promptsRes.prompts);
        setRecipes(recipesRes.recipes);
        setGlobalRefMaxMp(settingsRes.settings.refMaxMp ?? 1.0);
        setAppCovers(settingsRes.settings.appCovers ?? {});
        const refCfg = settingsRes.settings.refine;
        setLlmConfigured(
          Boolean(
            refCfg?.provider === "openai_compatible"
              ? refCfg.openaiBaseUrl && refCfg.openaiModel
              : refCfg?.localBaseUrl && refCfg?.localModel,
          ),
        );
        const first =
          pickPreferredApp(appsRes.apps, (a) => a.group === "image-gen") ??
          sortAppsInGroup(appsRes.apps)[0];
        if (first) {
          setActiveAppId(first.id);
          setValuesByApp({ [first.id]: defaultsForApp(first) });
        }
        api.loras().then((r) => mounted && setLoras(r.loras)).catch(() => {});
        if (window.parent !== window) {
          postMessageToParent({ type: "comfy-studio:ready" });
        }
      } catch (err) {
        if (mounted) showError(err instanceof Error ? err.message : String(err));
      }
    })();

    const unsubscribe = api.subscribeEvents((ev) => {
      if (ev.type === "job.updated") {
        const updated = ev.payload as JobRecord;
        setJobs((prev) => {
          const exists = prev.some((j) => j.id === updated.id);
          if (!exists) return [updated, ...prev];
          return prev.map((j) => (j.id === updated.id ? updated : j));
        });
      } else if (ev.type === "job.removed") {
        const removedId = (ev.payload as { id: string }).id;
        setJobs((prev) => prev.filter((j) => j.id !== removedId));
      } else if (ev.type === "output.created") {
        const created = ev.payload as OutputArtifact;
        const withUrl: OutputArtifact = { ...created, url: `/api/outputs/${created.id}/file` };
        setOutputs((prev) => (prev.some((o) => o.id === created.id) ? prev : [withUrl, ...prev]));
        setPreviewState((prev) =>
          prev ? { ...prev, list: [withUrl, ...prev.list] } : prev,
        );
        if (withUrl.appGroup === "image-edit") {
          const parentUrl = editParentUrlByJobIdRef.current.get(withUrl.jobId);
          editParentUrlByJobIdRef.current.delete(withUrl.jobId);
          setEditHistory((prev) => {
            if (prev.some((h) => h.id === withUrl.id)) return prev;
            const editCount = prev.filter((h) => h.kind === "result").length + 1;
            const fallbackParent = prev[prev.length - 1]?.url;
            return [
              ...prev,
              {
                id: withUrl.id,
                kind: "result",
                label: `#${editCount}`,
                url: withUrl.url,
                fileName: withUrl.fileName,
                mimeType: withUrl.mimeType,
                output: withUrl,
                width: withUrl.width,
                height: withUrl.height,
                parentUrl: parentUrl ?? fallbackParent,
              },
            ];
          });
          setEditSelectedId(withUrl.id);
          setEditCompareOpen(true);
        } else if (withUrl.appGroup === "upscale" || withUrl.appGroup === "image-upscale") {
          setUpscaleResult(withUrl);
          setUpscaleCompareOpen(true);
        } else if (withUrl.appGroup === "image-outpaint") {
          setOutpaintResult(withUrl);
        }
      } else if (ev.type === "output.updated") {
        const updated = ev.payload as OutputArtifact;
        const withUrl: OutputArtifact = { ...updated, url: `/api/outputs/${updated.id}/file` };
        setOutputs((prev) => prev.map((o) => (o.id === updated.id ? withUrl : o)));
        setPreviewState((prev) =>
          prev
            ? {
                output: prev.output.id === updated.id ? withUrl : prev.output,
                list: prev.list.map((o) => (o.id === updated.id ? withUrl : o)),
              }
            : prev,
        );
      } else if (ev.type === "output.deleted") {
        const deletedId = (ev.payload as { id: string }).id;
        setOutputs((prev) => prev.filter((o) => o.id !== deletedId));
        setPreviewState((prev) => {
          if (!prev) return null;
          const nextList = prev.list.filter((o) => o.id !== deletedId);
          if (prev.output.id !== deletedId) return { ...prev, list: nextList };
          return null;
        });
      } else if (ev.type === "download.updated") {
        const task = ev.payload as DownloadTask;
        setDownloads((prev) => {
          const exists = prev.some((d) => d.id === task.id);
          if (!exists) return [task, ...prev];
          return prev.map((d) => (d.id === task.id ? task : d));
        });
        if (task.status === "succeeded") {
          refreshLoras();
        }
      } else if (ev.type === "prompts.updated") {
        refreshPrompts();
      } else if (ev.type === "recipes.updated") {
        refreshRecipes();
      } else if (ev.type === "apps.updated") {
        refreshApps();
      } else if (ev.type === "comfy.status") {
        const online = Boolean((ev.payload as { online: boolean }).online);
        setHealth((prev) => (prev ? { ...prev, comfy: { ...prev.comfy, online } } : prev));
      }
    }, () => {
      // Re-sync after SSE reconnect so no job stays visually frozen on a missed event
      Promise.all([api.jobs(80), api.outputs({ limit: 300 })])
        .then(([jobsRes, outputsRes]) => {
          if (!mounted) return;
          setJobs(jobsRes.jobs);
          setOutputs(outputsRes.outputs);
        })
        .catch(() => {});
    });

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [showError, refreshLoras, refreshPrompts, refreshRecipes, refreshApps]);

  const appsById = useMemo(() => {
    const map: Record<string, StudioApp> = {};
    for (const app of apps) map[app.id] = app;
    return map;
  }, [apps]);

  const availableGroups = useMemo(() => new Set(apps.map((a) => a.group)), [apps]);

  const activeGroup = isGroupView(activeView) ? activeView : "image-gen";

  const siblingApps = useMemo(() => {
    return sortAppsInGroup(apps.filter((a) => a.group === activeGroup));
  }, [apps, activeGroup]);

  const activeApp = useMemo(() => {
    const candidate = appsById[activeAppId];
    if (candidate && candidate.group === activeGroup) return candidate;
    return siblingApps[0];
  }, [appsById, activeAppId, activeGroup, siblingApps]);

  const activeAppExt = useMemo(() => getAppUIExtension(activeApp?.id), [activeApp?.id]);
  const isWorkspaceExtActive =
    isGroupView(activeView) &&
    activeView !== "image-edit" &&
    activeView !== "image-upscale" &&
    activeView !== "image-outpaint" &&
    activeView !== "upscale" &&
    Boolean(activeAppExt?.Workspace);
  const hideComposerForExt = isWorkspaceExtActive && Boolean(activeAppExt?.hideDefaultComposer);
  const isFullBleedStage =
    activeView === "image-edit" ||
    activeView === "image-upscale" ||
    activeView === "image-outpaint" ||
    activeView === "upscale" ||
    (isWorkspaceExtActive && activeApp?.extension?.layout === "bespoke") ||
    hideComposerForExt;

  const currentValues = activeApp
    ? (valuesByApp[activeApp.id] ?? defaultsForApp(activeApp))
    : {};

  const visibleOutputs = useMemo(
    () => outputs.filter((o) => o.appGroup === activeGroup),
    [outputs, activeGroup],
  );

  const visibleActiveJobs = useMemo(
    () => jobs.filter((j) => (j.status === "running" || j.status === "queued") && j.appGroup === activeGroup),
    [jobs, activeGroup],
  );

  const allActiveJobs = useMemo(
    () => jobs.filter((j) => j.status === "running" || j.status === "queued"),
    [jobs],
  );

  const failedJobs = useMemo(
    () => jobs.filter((j) => j.status === "failed" && j.appGroup === activeGroup).slice(0, 4),
    [jobs, activeGroup],
  );

  const triggerRefineFlash = () => {
    setRefineFlash(true);
    setTimeout(() => setRefineFlash(false), 680);
  };

  const handleSelectView = (view: ActiveView) => {
    setActiveView(view);
    if (isGroupView(view)) {
      const remembered = lastAppByGroupRef.current[view];
      if (remembered && appsById[remembered]?.group === view) {
        setActiveAppId(remembered);
        return;
      }
      const candidates = sortAppsInGroup(apps.filter((a) => a.group === view));
      if (candidates[0]) {
        lastAppByGroupRef.current[view] = candidates[0].id;
        setActiveAppId(candidates[0].id);
      }
    }
  };

  const handleOpenApp = (app: StudioApp) => {
    lastAppByGroupRef.current[app.group] = app.id;
    setActiveView(app.group);
    setActiveAppId(app.id);
    setValuesByApp((prev) => ({
      ...prev,
      [app.id]: prev[app.id] ?? defaultsForApp(app),
    }));
  };

  const rememberGroupMedia = (app: StudioApp, refs: MediaRef[]) => {
    if (refs.length > 0 && (app.has_media_refs || app.has_keyframes)) {
      lastMediaByGroupRef.current[app.group] = refs;
      lastMediaSourceAppByGroupRef.current[app.group] = app;
    } else if (refs.length === 0 && (app.has_media_refs || app.has_keyframes)) {
      delete lastMediaByGroupRef.current[app.group];
      delete lastMediaSourceAppByGroupRef.current[app.group];
    }
  };

  const handleParamChange = (key: string, value: unknown) => {
    if (!activeApp) return;
    if (key === "media_refs" && Array.isArray(value)) {
      rememberGroupMedia(activeApp, value as MediaRef[]);
    }
    if (key === "prompt") {
      const nextPrompt = String(value ?? "");
      setDraftByApp((prev) => {
        const entry = prev[activeApp.id];
        if (!entry || nextPrompt !== entry.refined) {
          const next = { ...prev };
          delete next[activeApp.id];
          return next;
        }
        return prev;
      });
    }
    setValuesByApp((prev) => ({
      ...prev,
      [activeApp.id]: {
        ...(prev[activeApp.id] ?? defaultsForApp(activeApp)),
        [key]: value,
      },
    }));
  };

  const handleSelectApp = (nextId: string) => {
    const nextApp = appsById[nextId];
    if (!nextApp || nextId === activeApp?.id) return;
    lastAppByGroupRef.current[nextApp.group] = nextId;
    setActiveAppId(nextId);
    setValuesByApp((prev) => {
      const curVals = activeApp ? prev[activeApp.id] : undefined;
      const curHasMedia =
        Array.isArray(curVals?.media_refs) && (curVals!.media_refs as MediaRef[]).length > 0;
      const curRefs = curHasMedia ? (curVals!.media_refs as MediaRef[]) : [];
      if (activeApp && curRefs.length > 0) {
        rememberGroupMedia(activeApp, curRefs);
      }

      // If coming from a non-media app (e.g. T2V) into I2V/Ref2VA, recover last media attached in this group.
      const fallbackSrcApp = lastMediaSourceAppByGroupRef.current[nextApp.group];
      const fallbackRefs = lastMediaByGroupRef.current[nextApp.group];
      let transferred = transferDraft(activeApp, curVals, nextApp, prev[nextId]);
      const nextSupportsMedia = nextApp.has_media_refs || nextApp.has_keyframes;
      const activeHasMediaParam = Boolean(activeApp?.params.some((p) => p.draft_key === "media_refs"));
      if (
        nextSupportsMedia &&
        !activeHasMediaParam &&
        fallbackSrcApp &&
        fallbackRefs &&
        fallbackRefs.length > 0
      ) {
        const recovered = transferDraft(
          fallbackSrcApp,
          { media_refs: fallbackRefs },
          nextApp,
          transferred,
        );
        transferred = recovered;
      }
      if (Array.isArray(transferred.media_refs) && transferred.media_refs.length > 0) {
        rememberGroupMedia(nextApp, transferred.media_refs as MediaRef[]);
      }
      return {
        ...prev,
        [nextId]: transferred,
      };
    });
    if (activeApp && activeApp.modules.some((m) => m.kind === "prompt") && nextApp.modules.some((m) => m.kind === "prompt")) {
      setPromptPresetsByApp((prev) => {
        const incoming = prev[activeApp.id];
        if (!incoming) return prev;
        return { ...prev, [nextId]: incoming };
      });
    }
  };

  const handleUploadFile = async (file: File) => {
    if (!activeApp) return;
    try {
      const { upload } = await api.uploadFile(file, file.name, file.type || "image/png");
      setValuesByApp((prev) => {
        const current = prev[activeApp.id] ?? defaultsForApp(activeApp);
        const mod = activeApp.modules.find((m) => m.kind === "media_refs");
        const maxRefs = typeof mod?.options?.max === "number" ? mod.options.max : 4;
        const existing = Array.isArray(current.media_refs)
          ? (current.media_refs as MediaRef[])
          : [];
        const nextRefs = [...existing.slice(0, Math.max(0, maxRefs - 1)), upload];
        rememberGroupMedia(activeApp, nextRefs);
        return {
          ...prev,
          [activeApp.id]: {
            ...current,
            media_refs: nextRefs,
          },
        };
      });
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const activeEditItem = useMemo(() => {
    if (editHistory.length === 0) return null;
    return editHistory.find((h) => h.id === editSelectedId) ?? editHistory[editHistory.length - 1];
  }, [editHistory, editSelectedId]);

  const activeEditBaseRef: MediaRef | null = useMemo(() => {
    if (!activeEditItem) return null;
    // Keep logical mention id pinned to activeEditItem.id so chips never flicker to "ref" when uploadRef materializes
    return {
      id: activeEditItem.id,
      fileName: activeEditItem.uploadRef?.fileName ?? activeEditItem.fileName,
      mimeType: activeEditItem.uploadRef?.mimeType ?? activeEditItem.mimeType,
      width: activeEditItem.uploadRef?.width ?? activeEditItem.width,
      height: activeEditItem.uploadRef?.height ?? activeEditItem.height,
      role: "source",
      url: activeEditItem.url,
    };
  }, [activeEditItem]);

  // Keep prompt source mentions pointing at the active history item when switching Base/#1/#2
  useEffect(() => {
    const nextId = activeEditItem?.id ?? null;
    const prevId = prevActiveEditIdRef.current;
    prevActiveEditIdRef.current = nextId;
    if (!nextId || !prevId || prevId === nextId) return;
    const oldToken = `[[ref:${prevId}]]`;
    const newToken = `[[ref:${nextId}]]`;
    const editIds = apps.filter((a) => a.group === "image-edit").map((a) => a.id);
    if (editIds.length === 0) return;
    setValuesByApp((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const id of editIds) {
        const entry = next[id];
        const prompt = typeof entry?.prompt === "string" ? entry.prompt : "";
        if (prompt.includes(oldToken)) {
          next[id] = { ...entry, prompt: prompt.replaceAll(oldToken, newToken) };
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    setDraftByApp((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const id of editIds) {
        const entry = next[id];
        if (!entry) continue;
        if (entry.draft.includes(oldToken) || entry.refined.includes(oldToken)) {
          next[id] = {
            draft: entry.draft.replaceAll(oldToken, newToken),
            refined: entry.refined.replaceAll(oldToken, newToken),
          };
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [activeEditItem?.id, apps]);

  const resetEditDraftForApps = useCallback((appsList: StudioApp[]) => {
    const editIds = appsList.filter((a) => a.group === "image-edit").map((a) => a.id);
    if (editIds.length === 0) return;
    setValuesByApp((prev) => {
      const next = { ...prev };
      for (const id of editIds) {
        const app = appsList.find((a) => a.id === id);
        const cur = next[id] ?? (app ? defaultsForApp(app) : {});
        next[id] = { ...cur, prompt: "", media_refs: [] };
      }
      return next;
    });
    setDraftByApp((prev) => {
      const next = { ...prev };
      for (const id of editIds) delete next[id];
      return next;
    });
  }, []);

  const startEditSessionWithUpload = (upload: MediaRef, options?: { clearDraft?: boolean }) => {
    const sourceRef: MediaRef = { ...upload, role: "source" };
    setEditHistory([
      {
        id: upload.id,
        kind: "initial",
        label: "Base",
        url: upload.url ?? `/api/uploads/${upload.id}/file`,
        fileName: upload.fileName,
        mimeType: upload.mimeType,
        uploadRef: sourceRef,
        width: upload.width,
        height: upload.height,
      },
    ]);
    setEditSelectedId(upload.id);
    prevActiveEditIdRef.current = upload.id;
    setEditCompareOpen(false);
    setEditHasMask(false);
    setEditPendingMaskUrl(null);
    if (options?.clearDraft !== false) {
      resetEditDraftForApps(apps);
    }
  };

  const clearEditSession = () => {
    setEditHistory([]);
    setEditSelectedId(null);
    setEditCompareOpen(false);
    setEditHasMask(false);
    setEditPendingMaskUrl(null);
    resetEditDraftForApps(apps);
  };

  const ensureEditItemUploadRef = async (item: EditHistoryItem): Promise<MediaRef> => {
    if (item.uploadRef) return { ...item.uploadRef, role: "source" };
    const res = await fetch(item.url);
    const blob = await res.blob();
    const { upload } = await api.uploadFile(blob, item.fileName, item.mimeType);
    const sourceRef: MediaRef = { ...upload, role: "source" };
    setEditHistory((prev) =>
      prev.map((h) => (h.id === item.id ? { ...h, uploadRef: sourceRef } : h)),
    );
    return sourceRef;
  };

  const handleEditOutput = async (output: OutputArtifact) => {
    const editApp = apps.find((a) => a.group === "image-edit");
    if (!editApp) {
      showError("Nenhum app de edição está ativo.");
      return;
    }
    try {
      const res = await fetch(output.url);
      const blob = await res.blob();
      const { upload } = await api.uploadFile(blob, output.fileName, output.mimeType);
      setPreviewState(null);
      startEditSessionWithUpload(upload, { clearDraft: true });
      setActiveView("image-edit");
      setActiveAppId(editApp.id);
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleUploadEditSource = async (file: File) => {
    try {
      const { upload } = await api.uploadFile(file, file.name, file.type || "image/png");
      startEditSessionWithUpload(upload);
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleUploadKeyframe = async (file: File, role: "first_frame" | "last_frame") => {
    if (!activeApp) return;
    try {
      const { upload } = await api.uploadFile(file, file.name, file.type || "image/png");
      const tagged: MediaRef = { ...upload, role };
      setValuesByApp((prev) => {
        const base = prev[activeApp.id] ?? defaultsForApp(activeApp);
        const existing = Array.isArray(base.media_refs) ? (base.media_refs as MediaRef[]) : [];
        const withoutRole = existing.filter((r) => r.role !== role);
        const nextRefs = [...withoutRole, tagged];
        rememberGroupMedia(activeApp, nextRefs);
        return {
          ...prev,
          [activeApp.id]: {
            ...base,
            media_refs: nextRefs,
          },
        };
      });
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const refreshLatents = useCallback(() => {
    api.latents().then(setLatentCatalog).catch(() => {});
  }, []);

  useEffect(() => {
    if (activeView === "upscale") refreshLatents();
  }, [activeView, refreshLatents]);

  // Measure real floating composer height so workspaces (especially Upscale timeline) never get covered
  useEffect(() => {
    const updateReserve = () => {
      const wrap = document.querySelector(".composer-wrap") as HTMLElement | null;
      if (!wrap) {
        document.documentElement.style.setProperty("--composer-reserve", "112px");
        return;
      }
      const rect = wrap.getBoundingClientRect();
      const reserve = Math.max(108, Math.ceil(window.innerHeight - rect.top + 18));
      document.documentElement.style.setProperty("--composer-reserve", `${reserve}px`);
    };
    updateReserve();
    const wrap = document.querySelector(".composer-wrap") as HTMLElement | null;
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateReserve) : null;
    if (wrap && ro) ro.observe(wrap);
    window.addEventListener("resize", updateReserve);
    const t = window.setTimeout(updateReserve, 80);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", updateReserve);
      window.clearTimeout(t);
    };
  }, [activeView, activeAppId, currentValues.prompt, currentValues.media_refs]);

  const handlePickUploadEditSource = (upload: MediaRef) => {
    startEditSessionWithUpload(upload, { clearDraft: true });
    setActiveView("image-edit");
  };

  const handlePickUploadUpscaleVideo = (upload: MediaRef) => {
    setUpscaleSource({
      kind: "video",
      id: upload.id,
      label: upload.fileName,
      videoUrl: upload.url ?? `/api/uploads/${upload.id}/file`,
      fileName: upload.fileName,
      mimeType: upload.mimeType,
      width: upload.width,
      height: upload.height,
    });
    setUpscaleResult(null);
    if (activeApp && activeApp.has_upscale_latent) {
      const videoUpApp = pickPreferredApp(apps, (a) => Boolean(a.has_upscale_video));
      if (videoUpApp) setActiveAppId(videoUpApp.id);
    }
  };

  const handleSetAppCover = async (output: OutputArtifact) => {
    const next = { ...appCovers };
    if (next[output.appId] === output.id) {
      delete next[output.appId];
    } else {
      next[output.appId] = output.id;
    }
    setAppCovers(next);
    try {
      const res = await api.saveSettings({ appCovers: next });
      setAppCovers(res.settings.appCovers ?? next);
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleUploadUpscaleVideo = async (file: File) => {
    try {
      const { upload } = await api.uploadFile(file, file.name, file.type || "video/mp4");
      setUpscaleSource({
        kind: "video",
        id: upload.id,
        label: file.name,
        videoUrl: upload.url ?? `/api/uploads/${upload.id}/file`,
        fileName: upload.fileName,
        mimeType: upload.mimeType,
        width: upload.width,
        height: upload.height,
        uploadFile: file,
      });
      setUpscaleResult(null);
      if (activeApp && activeApp.has_upscale_latent) {
        const videoUpApp = pickPreferredApp(apps, (a) => Boolean(a.has_upscale_video));
        if (videoUpApp) setActiveAppId(videoUpApp.id);
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePickUploadUpscaleImage = (upload: MediaRef) => {
    setUpscaleSource({
      kind: "image",
      id: upload.id,
      label: upload.fileName,
      imageUrl: upload.url ?? `/api/uploads/${upload.id}/file`,
      fileName: upload.fileName,
      mimeType: upload.mimeType,
      width: upload.width,
      height: upload.height,
    });
    setUpscaleResult(null);
    if (activeApp && !activeApp.has_upscale_image) {
      const imgUpApp = pickPreferredApp(apps, (a) => Boolean(a.has_upscale_image));
      if (imgUpApp) setActiveAppId(imgUpApp.id);
    }
  };

  const handleUploadUpscaleImage = async (file: File) => {
    try {
      const { upload } = await api.uploadFile(file, file.name, file.type || "image/png");
      setUpscaleSource({
        kind: "image",
        id: upload.id,
        label: file.name,
        imageUrl: upload.url ?? `/api/uploads/${upload.id}/file`,
        fileName: upload.fileName,
        mimeType: upload.mimeType,
        width: upload.width,
        height: upload.height,
        uploadFile: file,
      });
      setUpscaleResult(null);
      if (activeApp && !activeApp.has_upscale_image) {
        const imgUpApp = pickPreferredApp(apps, (a) => Boolean(a.has_upscale_image));
        if (imgUpApp) setActiveAppId(imgUpApp.id);
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSendToUpscale = async (output: OutputArtifact, mode: "video" | "latent" | "image") => {
    setPreviewState(null);
    setUpscaleResult(null);
    if (mode === "image") {
      try {
        const res = await fetch(output.url);
        const blob = await res.blob();
        const { upload } = await api.uploadFile(blob, output.fileName, output.mimeType || "image/png");
        setUpscaleSource({
          kind: "image",
          id: upload.id,
          label: output.fileName,
          imageUrl: output.url,
          fileName: upload.fileName,
          mimeType: upload.mimeType,
          width: output.width,
          height: output.height,
        });
        const imgApp =
          (activeApp?.group === "image-upscale" ? activeApp : undefined) ??
          pickPreferredApp(apps, (a) => Boolean(a.has_upscale_image));
        if (imgApp) setActiveAppId(imgApp.id);
        setActiveView("image-upscale");
      } catch (err) {
        showError(err instanceof Error ? err.message : String(err));
      }
      return;
    }
    if (mode === "latent" && output.latentRef) {
      setUpscaleSource({
        kind: "latent",
        id: output.id,
        label: output.latentRef,
        latentRef: output.latentRef,
        videoUrl: output.url,
        width: output.width,
        height: output.height,
      });
      const latApp =
        (activeApp?.has_upscale_latent ? activeApp : undefined) ??
        pickPreferredApp(apps, (a) => Boolean(a.has_upscale_latent));
      if (latApp) {
        setActiveAppId(latApp.id);
        setValuesByApp((prev) => ({
          ...prev,
          [latApp.id]: { ...(prev[latApp.id] ?? defaultsForApp(latApp)), latent_ref: output.latentRef },
        }));
      }
      setActiveView("upscale");
      return;
    }
    try {
      const res = await fetch(output.url);
      const blob = await res.blob();
      const { upload } = await api.uploadFile(blob, output.fileName, output.mimeType);
      setUpscaleSource({
        kind: "video",
        id: upload.id,
        label: output.fileName,
        videoUrl: output.url,
        fileName: upload.fileName,
        mimeType: upload.mimeType,
        width: output.width,
        height: output.height,
      });
      const vidApp =
        (activeApp?.has_upscale_video ? activeApp : undefined) ??
        pickPreferredApp(apps, (a) => Boolean(a.has_upscale_video));
      if (vidApp) setActiveAppId(vidApp.id);
      setActiveView("upscale");
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePickLatentEntry = (entry: StudioLatentEntry) => {
    setUpscaleSource({
      kind: "latent",
      id: entry.outputId,
      label: entry.latentRef,
      latentRef: entry.latentRef,
      videoUrl: entry.videoUrl,
      width: entry.width,
      height: entry.height,
    });
    setUpscaleResult(null);
    if (activeApp?.has_upscale_latent) {
      handleParamChange("latent_ref", entry.latentRef);
    }
  };

  const handlePickComfyLatent = (latentRef: string) => {
    setUpscaleSource({
      kind: "latent",
      id: latentRef,
      label: latentRef,
      latentRef,
    });
    setUpscaleResult(null);
    if (activeApp?.has_upscale_latent) {
      handleParamChange("latent_ref", latentRef);
    }
  };

  const applyOutpaintAspect = (targetRatio: number) => {
    if (!outpaintSource) return;
    const deg = Math.abs(outpaintPads.rotateDeg);
    const rad = (deg * Math.PI) / 180;
    const rotW = deg < 0.01
      ? outpaintSource.width
      : Math.ceil(outpaintSource.width * Math.cos(rad) + outpaintSource.height * Math.sin(rad));
    const rotH = deg < 0.01
      ? outpaintSource.height
      : Math.ceil(outpaintSource.width * Math.sin(rad) + outpaintSource.height * Math.cos(rad));
    const curRatio = rotW / rotH;
    let targetW = rotW;
    let targetH = rotH;
    if (targetRatio > curRatio) {
      targetW = Math.ceil(rotH * targetRatio);
    } else {
      targetH = Math.ceil(rotW / targetRatio);
    }
    const extraX = Math.max(0, targetW - rotW);
    const extraY = Math.max(0, targetH - rotH);
    const left = Math.round(extraX / 2);
    const top = Math.round(extraY / 2);
    setOutpaintPads((prev) => ({
      ...prev,
      padLeft: left,
      padRight: extraX - left,
      padTop: top,
      padBottom: extraY - top,
    }));
    setOutpaintResult(null);
  };

  const applyOutpaintUniformPct = (pct: number) => {
    if (!outpaintSource) return;
    const frac = Math.max(0, pct) / 100;
    const addX = Math.round(outpaintSource.width * frac * 0.5);
    const addY = Math.round(outpaintSource.height * frac * 0.5);
    setOutpaintPads((prev) => ({
      ...prev,
      padLeft: addX,
      padRight: addX,
      padTop: addY,
      padBottom: addY,
    }));
    setOutpaintResult(null);
  };

  const resetOutpaintFrame = () => {
    setOutpaintPads({ padLeft: 0, padRight: 0, padTop: 0, padBottom: 0, rotateDeg: 0 });
    setOutpaintResult(null);
  };

  const loadOutpaintDims = (url: string, fallbackW = 1024, fallbackH = 1024) =>
    new Promise<{ width: number; height: number }>((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ width: img.naturalWidth || fallbackW, height: img.naturalHeight || fallbackH });
      img.onerror = () => resolve({ width: fallbackW, height: fallbackH });
      img.src = url;
    });

  const handleUploadOutpaintImage = async (file: File) => {
    try {
      const { upload } = await api.uploadFile(file, file.name, file.type || "image/png");
      const url = upload.url ?? `/api/uploads/${upload.id}/file`;
      const dims = upload.width && upload.height ? { width: upload.width, height: upload.height } : await loadOutpaintDims(url);
      setOutpaintSource({
        id: upload.id,
        label: upload.fileName,
        imageUrl: url,
        fileName: upload.fileName,
        mimeType: upload.mimeType,
        width: dims.width,
        height: dims.height,
      });
      resetOutpaintFrame();
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePickUploadOutpaintImage = async (upload: MediaRef) => {
    const url = upload.url ?? `/api/uploads/${upload.id}/file`;
    const dims = upload.width && upload.height ? { width: upload.width, height: upload.height } : await loadOutpaintDims(url);
    setOutpaintSource({
      id: upload.id,
      label: upload.fileName,
      imageUrl: url,
      fileName: upload.fileName,
      mimeType: upload.mimeType,
      width: dims.width,
      height: dims.height,
    });
    resetOutpaintFrame();
  };

  const handleSendToOutpaint = async (output: OutputArtifact) => {
    setPreviewState(null);
    try {
      const res = await fetch(output.url);
      const blob = await res.blob();
      const { upload } = await api.uploadFile(blob, output.fileName, output.mimeType || "image/png");
      const dims =
        output.width && output.height
          ? { width: output.width, height: output.height }
          : await loadOutpaintDims(output.url);
      setOutpaintSource({
        id: upload.id,
        label: output.fileName,
        imageUrl: output.url,
        fileName: upload.fileName,
        mimeType: upload.mimeType,
        width: dims.width,
        height: dims.height,
      });
      resetOutpaintFrame();
      const outApp = pickPreferredApp(apps, (a) => Boolean(a.has_outpaint));
      if (outApp) setActiveAppId(outApp.id);
      setActiveView("image-outpaint");
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleClearAll = () => {
    if (!activeApp) return;
    if (activeApp.group === "image-edit") {
      clearEditSession();
      return;
    }
    if (activeApp.group === "image-outpaint") {
      setOutpaintSource(null);
      resetOutpaintFrame();
      return;
    }
    if (activeApp.group === "upscale" || activeApp.group === "image-upscale") {
      setUpscaleSource(null);
      setUpscaleResult(null);
      return;
    }
    setValuesByApp((prev) => ({
      ...prev,
      [activeApp.id]: defaultsForApp(activeApp),
    }));
    setPromptPresetsByApp((prev) => ({ ...prev, [activeApp.id]: [] }));
    rememberGroupMedia(activeApp, []);
    setDraftByApp((prev) => {
      if (!(activeApp.id in prev)) return prev;
      const next = { ...prev };
      delete next[activeApp.id];
      return next;
    });
  };

  const handleCaptureFrame = async (output: OutputArtifact, blob: Blob, label: string) => {
    await api.extractVideoFrame(output.id, blob, label);
  };

  const handleUseIn = async (
    output: OutputArtifact,
    targetAppId: string,
    role?: "first_frame" | "last_frame",
  ) => {
    let targetApp = appsById[targetAppId];
    if (!targetApp || (!targetApp.has_media_refs && !targetApp.has_keyframes)) {
      targetApp = apps.find((a) => a.has_media_refs || a.has_keyframes) ?? targetApp;
    }
    if (!targetApp) {
      showError("Nenhum app com suporte a referências disponível.");
      return;
    }
    try {
      const res = await fetch(output.url);
      const blob = await res.blob();
      const { upload } = await api.uploadFile(blob, output.fileName, output.mimeType);
      setPreviewState(null);
      if (targetApp.group === "image-edit") {
        startEditSessionWithUpload(upload, { clearDraft: true });
      }
      setActiveView(targetApp.group);
      setActiveAppId(targetApp.id);
      setValuesByApp((prev) => {
        const base = prev[targetApp.id] ?? defaultsForApp(targetApp);
        if (targetApp.has_keyframes) {
          const kfRole = role ?? "first_frame";
          const existing = Array.isArray(base.media_refs) ? (base.media_refs as MediaRef[]) : [];
          return {
            ...prev,
            [targetApp.id]: {
              ...base,
              media_refs: [...existing.filter((r) => r.role !== kfRole), { ...upload, role: kfRole }],
            },
          };
        }
        return {
          ...prev,
          [targetApp.id]: {
            ...base,
            ...(targetApp.group === "image-edit" ? { prompt: "", media_refs: [] } : { media_refs: [upload] }),
          },
        };
      });
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleOpenJob = (job: JobRecord) => {
    setActiveView(job.appGroup);
    if (appsById[job.appId]) {
      setActiveAppId(job.appId);
    }
  };

  const resolveRequestMediaRefs = async (
    targetApp: StudioApp,
    values: Record<string, unknown>,
    options: { allowMask: boolean },
  ): Promise<{ mediaRefs: MediaRef[]; baseUrl?: string; rewritePrompt: (prompt: string) => string }> => {
    const rawRefs = Array.isArray(values.media_refs) ? (values.media_refs as MediaRef[]) : [];
    if (targetApp.group !== "image-edit" || !activeEditItem) {
      return { mediaRefs: rawRefs, rewritePrompt: (p) => p };
    }
    const sourceRef = await ensureEditItemUploadRef(activeEditItem);
    const extraRefs = rawRefs.filter((r) => r.role !== "source" && r.role !== "mask");
    const extraIds = new Set(extraRefs.map((r) => r.id));
    const sourceAliases = new Set<string>([activeEditItem.id]);
    for (const h of editHistory) {
      if (!extraIds.has(h.id)) sourceAliases.add(h.id);
      if (h.uploadRef?.id && !extraIds.has(h.uploadRef.id)) sourceAliases.add(h.uploadRef.id);
    }
    const rewritePrompt = (p: string) => {
      let out = p;
      for (const alias of sourceAliases) {
        if (alias !== sourceRef.id) {
          out = out.replaceAll(`[[ref:${alias}]]`, `[[ref:${sourceRef.id}]]`);
        }
      }
      return out;
    };
    let maskRef: MediaRef | null = null;
    if (options.allowMask && editHasMask && maskCanvasRef.current) {
      const blob = await maskCanvasRef.current.exportMaskBlob();
      if (blob) {
        const { upload } = await api.uploadFile(blob, `mask_${Date.now()}.png`, "image/png");
        maskRef = { ...upload, role: "mask" };
      }
    }
    return {
      mediaRefs: [sourceRef, ...extraRefs, ...(maskRef ? [maskRef] : [])],
      baseUrl: activeEditItem.url,
      rewritePrompt,
    };
  };

  const mergeStyleRefsIntoMediaRefs = (currentRefs: MediaRef[], styleRefs: MediaRef[]): MediaRef[] => {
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
  };

  const handleRefineNow = async () => {
    if (!activeApp || refining || autoRefine) return;
    const rawPrompt = String(currentValues.prompt ?? "").trim();
    const activePresetIds = promptPresetsByApp[activeApp.id] ?? [];
    const activeDisabledStyleIds = disabledStyleRefByApp[activeApp.id] ?? [];
    if (!rawPrompt && activePresetIds.length === 0) return;
    setRefining(true);
    try {
      const { mediaRefs, rewritePrompt } = await resolveRequestMediaRefs(activeApp, currentValues, { allowMask: true });
      const res = await api.refine({
        appId: activeApp.id,
        prompt: rewritePrompt(rawPrompt),
        presetIds: activePresetIds,
        styleRefDisabledIds: activeDisabledStyleIds,
        mediaRefs,
      });
      const existingDraft = draftByApp[activeApp.id];
      const originalDraft =
        existingDraft && existingDraft.refined === rawPrompt ? existingDraft.draft : rawPrompt;
      setDraftByApp((prev) => ({
        ...prev,
        [activeApp.id]: { draft: originalDraft, refined: res.refinedPrompt },
      }));
      setValuesByApp((prev) => {
        const prevApp = prev[activeApp.id] ?? defaultsForApp(activeApp);
        const curMedia = Array.isArray(prevApp.media_refs) ? (prevApp.media_refs as MediaRef[]) : [];
        const nextMedia =
          Array.isArray(res.styleRefs) && res.styleRefs.length > 0
            ? mergeStyleRefsIntoMediaRefs(curMedia, res.styleRefs)
            : curMedia;
        return {
          ...prev,
          [activeApp.id]: {
            ...prevApp,
            prompt: res.refinedPrompt,
            ...(Array.isArray(res.styleRefs) && res.styleRefs.length > 0 ? { media_refs: nextMedia } : {}),
          },
        };
      });
      // Reset preset stack after baking into the prompt field to prevent duplication on Generate.
      // Any promoted style_ref images survive inside media_refs at the end of the reference strip.
      setPromptPresetsByApp((prev) => ({ ...prev, [activeApp.id]: [] }));
      setDisabledStyleRefByApp((prev) => ({ ...prev, [activeApp.id]: [] }));
      if (res.styleRefWarnings && res.styleRefWarnings.length > 0) {
        showError(res.styleRefWarnings.join(" "));
      }
      triggerRefineFlash();
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    } finally {
      setRefining(false);
    }
  };

  const handleGenerate = async () => {
    if (!activeApp) return;
    try {
      const isEditMode = activeApp.group === "image-edit";
      const isUpscaleMode = activeApp.group === "upscale" || activeApp.group === "image-upscale";
      const isOutpaintMode = activeApp.group === "image-outpaint";
      if (isEditMode && !activeEditItem) {
        showError("Envie uma imagem para editar antes de gerar.");
        return;
      }
      if (isOutpaintMode && !outpaintSource) {
        showError("Escolha uma imagem antes de executar o outpainting.");
        return;
      }
      if (isUpscaleMode) {
        if (!upscaleSource) {
          showError(
            activeApp.has_upscale_image
              ? "Escolha uma imagem antes de executar o upscale."
              : "Escolha um vídeo ou latent antes de executar o upscale.",
          );
          return;
        }
        if (activeApp.has_upscale_latent && !upscaleSource.latentRef) {
          showError("Este app exige um arquivo .avlatent. Use H3 Video ou ReCaVSR para vídeos.");
          return;
        }
        if (activeApp.has_upscale_image && !upscaleSource.imageUrl) {
          showError("Escolha uma imagem para usar este app de upscale.");
          return;
        }
        if (activeApp.has_upscale_video && !upscaleSource.videoUrl) {
          showError("Envie um arquivo de vídeo para usar este app de upscale.");
          return;
        }
      }

      const resolvedMedia = await resolveRequestMediaRefs(
        activeApp,
        currentValues,
        { allowMask: true },
      );
      let mediaRefsToSend = resolvedMedia.mediaRefs;
      const { baseUrl, rewritePrompt } = resolvedMedia;

      if (isUpscaleMode && activeApp.has_upscale_video && upscaleSource) {
        mediaRefsToSend.unshift({
          id: upscaleSource.id,
          fileName: upscaleSource.fileName ?? "source.mp4",
          mimeType: upscaleSource.mimeType ?? "video/mp4",
          width: upscaleSource.width,
          height: upscaleSource.height,
          role: "source",
          url: upscaleSource.videoUrl,
        });
      }
      if (isUpscaleMode && activeApp.has_upscale_image && upscaleSource) {
        mediaRefsToSend.unshift({
          id: upscaleSource.id,
          fileName: upscaleSource.fileName ?? "source.png",
          mimeType: upscaleSource.mimeType ?? "image/png",
          width: upscaleSource.width,
          height: upscaleSource.height,
          role: "source",
          url: upscaleSource.imageUrl,
        });
      }
      if (isOutpaintMode && outpaintSource) {
        mediaRefsToSend.unshift({
          id: outpaintSource.id,
          fileName: outpaintSource.fileName,
          mimeType: outpaintSource.mimeType,
          width: outpaintSource.width,
          height: outpaintSource.height,
          role: "source",
          url: outpaintSource.imageUrl,
        });
      }

      let valuesToSend: Record<string, unknown> = {
        ...currentValues,
        ...(isOutpaintMode
          ? {
              pad_left: outpaintPads.padLeft,
              pad_right: outpaintPads.padRight,
              pad_top: outpaintPads.padTop,
              pad_bottom: outpaintPads.padBottom,
              rotate_deg: outpaintPads.rotateDeg,
            }
          : {}),
        prompt: rewritePrompt(String(currentValues.prompt ?? "")),
      };
      if (isUpscaleMode && activeApp.has_upscale_latent && upscaleSource?.latentRef) {
        valuesToSend.latent_ref = upscaleSource.latentRef;
      }
      const rawPrompt = String(currentValues.prompt ?? "").trim();
      const activePresetIds = promptPresetsByApp[activeApp.id] ?? [];
      const tracked = draftByApp[activeApp.id];
      let draftPrompt =
        tracked && tracked.refined === rawPrompt ? rewritePrompt(tracked.draft) : undefined;
      let presetsForSend = activePresetIds;

      if (autoRefine && (rawPrompt || activePresetIds.length > 0)) {
        setRefining(true);
        try {
          const activeDisabledStyleIds = disabledStyleRefByApp[activeApp.id] ?? [];
          const res = await api.refine({
            appId: activeApp.id,
            prompt: rewritePrompt(rawPrompt),
            presetIds: activePresetIds,
            styleRefDisabledIds: activeDisabledStyleIds,
            mediaRefs: mediaRefsToSend,
          });
          draftPrompt = draftPrompt ?? rewritePrompt(rawPrompt);
          setDraftByApp((prev) => ({
            ...prev,
            [activeApp.id]: { draft: draftPrompt!, refined: res.refinedPrompt },
          }));
          const promotedStyleRefs = Array.isArray(res.styleRefs) ? res.styleRefs : [];
          setValuesByApp((prev) => {
            const prevApp = prev[activeApp.id] ?? defaultsForApp(activeApp);
            const curMedia = Array.isArray(prevApp.media_refs) ? (prevApp.media_refs as MediaRef[]) : [];
            const nextMedia =
              promotedStyleRefs.length > 0
                ? mergeStyleRefsIntoMediaRefs(curMedia, promotedStyleRefs)
                : curMedia;
            return {
              ...prev,
              [activeApp.id]: {
                ...prevApp,
                prompt: res.refinedPrompt,
                ...(promotedStyleRefs.length > 0 ? { media_refs: nextMedia } : {}),
              },
            };
          });
          if (promotedStyleRefs.length > 0) {
            const sourcePart = mediaRefsToSend.filter((r) => r.role === "source");
            const maskPart = mediaRefsToSend.filter((r) => r.role === "mask");
            const bodyPart = mediaRefsToSend.filter(
              (r) => r.role !== "source" && r.role !== "mask",
            );
            mediaRefsToSend = [
              ...sourcePart,
              ...mergeStyleRefsIntoMediaRefs(bodyPart, promotedStyleRefs),
              ...maskPart,
            ];
          }
          // Presets are now baked into res.refinedPrompt — clear stack and send empty list.
          // Promoted style_ref images remain attached in media_refs for this job and subsequent edits.
          setPromptPresetsByApp((prev) => ({ ...prev, [activeApp.id]: [] }));
          setDisabledStyleRefByApp((prev) => ({ ...prev, [activeApp.id]: [] }));
          presetsForSend = [];
          if (res.styleRefWarnings && res.styleRefWarnings.length > 0) {
            showError(res.styleRefWarnings.join(" "));
          }
          triggerRefineFlash();
          valuesToSend = { ...valuesToSend, prompt: rewritePrompt(res.refinedPrompt) };
        } finally {
          setRefining(false);
        }
      }

      const baseMaxMpParam = isEditMode ? Number(valuesToSend.base_max_mp ?? 0) : undefined;
      const hadRandomSeed = Number(valuesToSend.seed ?? -1) < 0;
      const payloadParams: Record<string, unknown> = {
        ...valuesToSend,
        media_refs: mediaRefsToSend,
        draft_prompt: draftPrompt,
        prompt_presets: presetsForSend,
        style_ref_disabled_ids: disabledStyleRefByApp[activeApp.id] ?? [],
        base_max_mp: baseMaxMpParam,
        ref_max_mp:
          valuesToSend.ref_max_mp !== undefined ? valuesToSend.ref_max_mp : globalRefMaxMp,
      };
      setLastRunByApp((prev) => ({
        ...prev,
        [activeApp.id]: {
          appId: activeApp.id,
          values: payloadParams,
          draftPrompt,
          mediaRefs: mediaRefsToSend,
          baseUrl,
          hadRandomSeed,
        },
      }));
      const { jobs: createdJobs } = await api.generate(activeApp.id, payloadParams);
      if (isEditMode && baseUrl) {
        for (const j of createdJobs) {
          editParentUrlByJobIdRef.current.set(j.id, baseUrl);
        }
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRepeatLast = async () => {
    if (!activeApp) return;
    const snap = lastRunByApp[activeApp.id];
    if (!snap) return;
    try {
      const { jobs: createdJobs } = await api.generate(activeApp.id, {
        ...snap.values,
        media_refs: snap.mediaRefs,
        draft_prompt: snap.draftPrompt,
        seed: snap.hadRandomSeed ? -1 : snap.values.seed,
        quantity: 1,
      });
      if (activeApp.group === "image-edit" && snap.baseUrl) {
        for (const j of createdJobs) {
          editParentUrlByJobIdRef.current.set(j.id, snap.baseUrl);
        }
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCancelJob = async (jobId: string) => {
    try {
      await api.cancelJob(jobId);
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRetryJob = async (jobId: string) => {
    try {
      await api.retryJob(jobId);
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteJob = async (jobId: string) => {
    try {
      await api.deleteJob(jobId);
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePickMediaRef = (
    mediaRef: MediaRef,
    role: "reference" | "first_frame" | "last_frame" = "reference",
  ) => {
    if (!activeApp) return;
    setValuesByApp((prev) => {
      const current = prev[activeApp.id] ?? defaultsForApp(activeApp);
      const existing = Array.isArray(current.media_refs) ? (current.media_refs as MediaRef[]) : [];
      if (role === "first_frame" || role === "last_frame") {
        const filtered = existing.filter((r) => r.role !== role);
        const nextRefs = [...filtered, { ...mediaRef, role }];
        rememberGroupMedia(activeApp, nextRefs);
        return {
          ...prev,
          [activeApp.id]: { ...current, media_refs: nextRefs },
        };
      }
      const mod = activeApp.modules.find((m) => m.kind === "media_refs");
      const maxRefs = typeof mod?.options?.max === "number" ? mod.options.max : 4;
      const nextRefs = [...existing.slice(0, Math.max(0, maxRefs - 1)), { ...mediaRef, role: "reference" as const }];
      rememberGroupMedia(activeApp, nextRefs);
      return {
        ...prev,
        [activeApp.id]: {
          ...current,
          media_refs: nextRefs,
        },
      };
    });
  };

  const handlePickMediaRefsBatch = (mediaRefs: MediaRef[]) => {
    if (!activeApp || mediaRefs.length === 0) return;
    setValuesByApp((prev) => {
      const current = prev[activeApp.id] ?? defaultsForApp(activeApp);
      const existing = Array.isArray(current.media_refs) ? (current.media_refs as MediaRef[]) : [];
      const mod = activeApp.modules.find((m) => m.kind === "media_refs");
      const maxRefs = typeof mod?.options?.max === "number" ? mod.options.max : 4;
      const merged = [
        ...existing,
        ...mediaRefs.map((r) => ({ ...r, role: "reference" as const })),
      ].slice(-maxRefs);
      rememberGroupMedia(activeApp, merged);
      return {
        ...prev,
        [activeApp.id]: { ...current, media_refs: merged },
      };
    });
  };

  const handlePickGalleryRef = async (
    output: OutputArtifact,
    role: "reference" | "first_frame" | "last_frame" = "reference",
  ) => {
    try {
      const res = await fetch(output.url);
      const blob = await res.blob();
      const { upload } = await api.uploadFile(blob, output.fileName, output.mimeType || "image/png");
      handlePickMediaRef(upload, role);
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePickGalleryRefsBatch = async (outs: OutputArtifact[]) => {
    if (outs.length === 0) return;
    try {
      const uploaded: MediaRef[] = [];
      for (const output of outs) {
        const res = await fetch(output.url);
        const blob = await res.blob();
        const { upload } = await api.uploadFile(blob, output.fileName, output.mimeType || "image/png");
        uploaded.push(upload);
      }
      handlePickMediaRefsBatch(uploaded);
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleToggleFavorite = async (output: OutputArtifact) => {
    try {
      await api.setFavorite(output.id, !output.favorite);
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteOutput = async (output: OutputArtifact) => {
    try {
      await api.deleteOutput(output.id);
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRecreate = (output: OutputArtifact) => {
    const targetApp = appsById[output.appId];
    if (!targetApp) {
      showError(`App '${output.appId}' não está ativo no momento.`);
      return;
    }
    const allRefs = output.mediaRefs ?? [];
    const sourceRef = allRefs.find((r) => r.role === "source");
    const maskRef = allRefs.find((r) => r.role === "mask");
    const extraRefs = allRefs.filter((r) => r.role !== "source" && r.role !== "mask");

        if (targetApp.group === "image-upscale" && sourceRef) {
          setUpscaleSource({
            kind: "image",
            id: sourceRef.id,
            label: sourceRef.fileName,
            imageUrl: sourceRef.url ?? `/api/uploads/${sourceRef.id}/file`,
            fileName: sourceRef.fileName,
            mimeType: sourceRef.mimeType,
            width: sourceRef.width,
            height: sourceRef.height,
          });
          setUpscaleResult(output);
          setUpscaleCompareOpen(true);
        } else if (targetApp.group === "upscale" && sourceRef) {
          setUpscaleSource({
            kind: "video",
            id: sourceRef.id,
            label: sourceRef.fileName,
            videoUrl: sourceRef.url ?? `/api/uploads/${sourceRef.id}/file`,
            fileName: sourceRef.fileName,
            mimeType: sourceRef.mimeType,
            width: sourceRef.width,
            height: sourceRef.height,
          });
          setUpscaleResult(output);
          setUpscaleCompareOpen(true);
        }

        if (targetApp.group === "image-edit" && sourceRef) {
      const sameSource = editHistory[0]?.id === sourceRef.id || editSelectedId === sourceRef.id;
      startEditSessionWithUpload(sourceRef, { clearDraft: false });
      const maskUrl = maskRef ? (maskRef.url ?? `/api/uploads/${maskRef.id}/file`) : null;
      if (maskUrl) {
        setEditPendingMaskUrl(maskUrl);
        if (sameSource) {
          setTimeout(() => {
            maskCanvasRef.current?.loadMaskFromUrl(maskUrl).catch(() => {});
          }, 80);
        }
      }
    }

    lastAppByGroupRef.current[targetApp.group] = targetApp.id;
    setActiveView(targetApp.group);
    setActiveAppId(targetApp.id);
    const validPresetIds = (output.promptPresets ?? [])
      .map((p) => p.id)
      .filter((id) => prompts.some((existing) => existing.id === id));
    const restoreWithPresets = validPresetIds.length > 0;
    if (restoreWithPresets) {
      setPromptPresetsByApp((prev) => ({ ...prev, [targetApp.id]: validPresetIds }));
    } else if (output.draftPrompt && output.draftPrompt !== output.prompt) {
      setDraftByApp((prev) => ({
        ...prev,
        [targetApp.id]: { draft: output.draftPrompt!, refined: output.prompt },
      }));
    }
    setValuesByApp((prev) => ({
      ...prev,
      [targetApp.id]: {
        ...defaultsForApp(targetApp),
        ...output.params,
        prompt: restoreWithPresets ? (output.draftPrompt ?? "") : output.prompt,
        loras: output.loras,
        media_refs:
          targetApp.group === "image-edit"
            ? extraRefs
            : targetApp.group === "image-upscale" || targetApp.group === "upscale"
              ? []
              : allRefs,
        seed: output.seed,
        quantity: 1,
      },
    }));
    setPreviewState(null);
  };

  return (
    <div className={`studio-root ${allActiveJobs.length > 0 ? "is-generating" : ""}`}>
      <div className="aurora-layer" aria-hidden="true">
        <div className="aurora-tr" />
        <div className="aurora-bl" />
        <div className="aurora-core" />
      </div>
      <div className="grain-layer" aria-hidden="true" />

      <Rail
        activeView={activeView}
        availableGroups={availableGroups}
        comfyOnline={health?.comfy.online ?? false}
        comfyUrl={health?.comfy.url ?? "http://127.0.0.1:8190"}
        settingsOpen={settingsOpen}
        onSelectView={handleSelectView}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <main
        className={`stage-scroll ${isFullBleedStage ? "edit-mode-scroll" : ""} ${hideComposerForExt ? "no-composer-scroll" : ""}`}
      >
        {activeView === "home" ? (
          <HomePage
            apps={apps}
            outputs={outputs}
            jobs={jobs}
            loraCount={loras.length}
            promptCount={prompts.length}
            appCovers={appCovers}
            availableGroups={availableGroups}
            onOpenApp={handleOpenApp}
            onSelectView={handleSelectView}
            onSelectOutput={(output, list) => setPreviewState({ output, list })}
            onToggleFavorite={handleToggleFavorite}
            onDeleteOutput={handleDeleteOutput}
            onEdit={availableGroups.has("image-edit") ? handleEditOutput : undefined}
          />
        ) : activeView === "apps" ? (
          <AppsCatalog
            apps={apps}
            outputs={outputs}
            appCovers={appCovers}
            onOpenApp={handleOpenApp}
            onEditApp={(app) => setEditingApp(app)}
          />
        ) : activeView === "prompts" ? (
          <PromptsPage
            prompts={prompts}
            outputs={outputs}
            onRefreshPrompts={refreshPrompts}
            onOpenPresetMaker={() => setActiveView("preset-maker")}
            onError={showError}
          />
        ) : activeView === "preset-maker" ? (
          <PresetMakerPage
            outputs={outputs}
            llmConfigured={llmConfigured}
            onOpenLlmSettings={() => {
              setSettingsTab("refine");
              setSettingsOpen(true);
            }}
            onPresetSaved={() => refreshPrompts()}
            onOpenLibrary={() => setActiveView("prompts")}
            onNotify={showError}
            onError={showError}
          />
        ) : activeView === "gallery" ? (
          <GeneralGallery
            outputs={outputs}
            appsById={appsById}
            onSelectOutput={(output, list) => setPreviewState({ output, list })}
            onToggleFavorite={handleToggleFavorite}
            onDeleteOutput={handleDeleteOutput}
            onUseIn={handleUseIn}
            onEdit={availableGroups.has("image-edit") ? handleEditOutput : undefined}
          />
        ) : activeView === "loras" ? (
          <LorasPage
            loras={loras}
            downloads={downloads}
            onRefreshLoras={refreshLoras}
            onError={showError}
            onOpenSettings={() => {
              setSettingsTab("civitai");
              setSettingsOpen(true);
            }}
          />
        ) : activeView === "image-edit" ? (
          <EditWorkspace
            activeAppId={activeApp?.id}
            history={editHistory}
            galleryOutputs={outputs}
            selectedId={editSelectedId}
            initialMaskUrl={editPendingMaskUrl}
            activeJob={visibleActiveJobs[0] ?? null}
            baseMaxMp={Number(currentValues.base_max_mp ?? 0)}
            compareOpen={editCompareOpen}
            maskCanvasRef={maskCanvasRef}
            onUploadSource={handleUploadEditSource}
            onPickGalleryOutput={handleEditOutput}
            onPickUploadSource={handlePickUploadEditSource}
            onClearSession={clearEditSession}
            onSelectHistoryItem={(id) => {
              setEditSelectedId(id);
            }}
            onToggleCompare={setEditCompareOpen}
            onMaskChange={setEditHasMask}
            onInitialMaskLoaded={() => setEditPendingMaskUrl(null)}
            onQuickBaseMp={(mp) => handleParamChange("base_max_mp", mp)}
            onCancelJob={handleCancelJob}
          />
        ) : (activeView === "upscale" || activeView === "image-upscale") && activeApp ? (
          <UpscaleWorkspace
            activeApp={activeApp}
            source={upscaleSource}
            resultOutput={upscaleResult}
            activeJob={visibleActiveJobs[0] ?? null}
            videoOutputs={outputs.filter((o) => o.kind === "video")}
            imageOutputs={outputs.filter((o) => o.kind === "image")}
            latentCatalog={latentCatalog}
            compareOpen={upscaleCompareOpen}
            onToggleCompare={setUpscaleCompareOpen}
            onUploadVideoFile={handleUploadUpscaleVideo}
            onUploadImageFile={handleUploadUpscaleImage}
            onPickGalleryVideo={(out) => void handleSendToUpscale(out, "video")}
            onPickGalleryImage={(out) => void handleSendToUpscale(out, "image")}
            onPickUploadVideo={handlePickUploadUpscaleVideo}
            onPickUploadImage={handlePickUploadUpscaleImage}
            onPickLatentEntry={handlePickLatentEntry}
            onPickComfyLatent={handlePickComfyLatent}
            onClearSource={() => {
              setUpscaleSource(null);
              setUpscaleResult(null);
            }}
            onCancelJob={handleCancelJob}
            onInspectOutput={(output) =>
              setPreviewState({
                output,
                list: outputs.filter((o) => o.kind === output.kind),
              })
            }
          />
        ) : activeView === "image-outpaint" && activeApp ? (
          <OutpaintWorkspace
            activeApp={activeApp}
            source={outpaintSource}
            pads={outpaintPads}
            maxMp={
              currentValues.outpaint_max_mp !== undefined
                ? Number(currentValues.outpaint_max_mp)
                : Number(activeApp.params.find((p) => p.key === "outpaint_max_mp")?.default ?? 0)
            }
            resultOutput={outpaintResult}
            historyOutputs={outputs.filter((o) => o.appGroup === "image-outpaint")}
            failedJobs={failedJobs}
            activeJob={visibleActiveJobs[0] ?? null}
            imageOutputs={outputs.filter((o) => o.kind === "image")}
            onChangePads={(next) => setOutpaintPads((prev) => ({ ...prev, ...next }))}
            onUploadImageFile={(file) => void handleUploadOutpaintImage(file)}
            onPickGalleryImage={(out) => void handleSendToOutpaint(out)}
            onPickUploadImage={(upload) => void handlePickUploadOutpaintImage(upload)}
            onClearSource={() => {
              setOutpaintSource(null);
              resetOutpaintFrame();
            }}
            onCancelJob={handleCancelJob}
            onRetryJob={handleRetryJob}
            onDeleteJob={handleDeleteJob}
            onDeleteOutput={(output) => {
              handleDeleteOutput(output);
              if (outpaintResult?.id === output.id) {
                setOutpaintResult(null);
              }
            }}
            onSelectHistory={(out) => setOutpaintResult(out)}
            onInspectOutput={(output) =>
              setPreviewState({
                output,
                list: outputs.filter((o) => o.kind === output.kind),
              })
            }
          />
        ) : activeApp && activeAppExt?.Workspace ? (
          <ExtensionErrorBoundary
            appId={activeApp.id}
            slot="workspace"
            comfyUrl={health?.comfy.url}
          >
            <activeAppExt.Workspace
              app={activeApp}
              appsById={appsById}
              outputs={visibleOutputs}
              allOutputs={outputs}
              activeJobs={visibleActiveJobs}
              failedJobs={failedJobs}
              values={currentValues}
              onChange={handleParamChange}
              onGenerate={handleGenerate}
              onCancelJob={handleCancelJob}
              onRetryJob={handleRetryJob}
              onUploadFile={handleUploadFile}
              onOpenPreview={(output, list) =>
                setPreviewState({ output, list: list ?? visibleOutputs })
              }
              onToggleFavorite={handleToggleFavorite}
              onError={showError}
            />
          </ExtensionErrorBoundary>
        ) : (
          <GalleryByDate
            outputs={visibleOutputs}
            activeJobs={visibleActiveJobs}
            failedJobs={failedJobs}
            appsById={appsById}
            emptyTitle={activeApp?.name ?? "ComfyStudio"}
            emptyText={activeApp?.description ?? "Escreva um prompt abaixo para começar."}
            onSelectOutput={(output) => setPreviewState({ output, list: visibleOutputs })}
            onToggleFavorite={handleToggleFavorite}
            onDeleteOutput={handleDeleteOutput}
            onUseIn={handleUseIn}
            onEdit={availableGroups.has("image-edit") ? handleEditOutput : undefined}
            onCancelJob={handleCancelJob}
            onRetryJob={handleRetryJob}
            onDeleteJob={handleDeleteJob}
          />
        )}
      </main>

      {isGroupView(activeView) && activeApp && !hideComposerForExt && (
        <Composer
          app={activeApp}
          siblingApps={siblingApps}
          appsById={appsById}
          values={currentValues}
          availableLoras={loras}
          promptPresets={prompts}
          activePromptPresetIds={promptPresetsByApp[activeApp.id] ?? []}
          disabledStyleRefIds={disabledStyleRefByApp[activeApp.id] ?? []}
          recipes={recipes}
          appliedRecipeId={appliedRecipeByApp[activeApp.id] ?? null}
          appliedRecipeDirty={(() => {
            const recId = appliedRecipeByApp[activeApp.id];
            const rec = recId ? recipes.find((r) => r.id === recId) : null;
            if (!rec) return false;
            return isRecipeDirty({
              recipe: rec,
              app: activeApp,
              values: currentValues,
              activePresetIds: promptPresetsByApp[activeApp.id] ?? [],
              disabledStyleRefIds: disabledStyleRefByApp[activeApp.id] ?? [],
            });
          })()}
          galleryOutputs={outputs}
          activeJobs={allActiveJobs}
          autoRefine={autoRefine}
          refining={refining}
          refineFlash={refineFlash}
          globalRefMaxMp={globalRefMaxMp}
          mode={activeView === "image-edit" ? "edit" : "generate"}
          hasMask={activeView === "image-edit" && editHasMask}
          hasBaseSource={Boolean(activeEditItem)}
          baseSourceRef={activeView === "image-edit" ? activeEditBaseRef : null}
          hasUpscaleSource={
            (activeView === "upscale" || activeView === "image-upscale") && activeApp
              ? activeApp.has_upscale_latent
                ? Boolean(upscaleSource?.latentRef)
                : activeApp.has_upscale_image
                  ? Boolean(upscaleSource?.imageUrl)
                  : Boolean(upscaleSource?.videoUrl)
              : false
          }
          hasOutpaintSource={activeView === "image-outpaint" && Boolean(outpaintSource)}
          outpaintControls={
            activeView === "image-outpaint" && outpaintSource
              ? {
                  sourceWidth: outpaintSource.width,
                  sourceHeight: outpaintSource.height,
                  padLeft: outpaintPads.padLeft,
                  padRight: outpaintPads.padRight,
                  padTop: outpaintPads.padTop,
                  padBottom: outpaintPads.padBottom,
                  rotateDeg: outpaintPads.rotateDeg,
                  onApplyAspect: applyOutpaintAspect,
                  onExpandUniform: applyOutpaintUniformPct,
                  onChangeRotate: (deg) => {
                    setOutpaintPads((prev) => ({ ...prev, rotateDeg: deg }));
                    setOutpaintResult(null);
                  },
                  onResetFrame: resetOutpaintFrame,
                }
              : null
          }
          canRepeatLast={Boolean(activeApp && lastRunByApp[activeApp.id])}
          comfyUrl={health?.comfy.url}
          composerSlot={activeAppExt?.ComposerSlot}
          inspectorSlot={activeAppExt?.InspectorSlot}
          onSelectApp={handleSelectApp}
          onChange={handleParamChange}
          onUploadFile={handleUploadFile}
          onPickMediaRef={handlePickMediaRef}
          onPickMediaRefs={handlePickMediaRefsBatch}
          onPickGalleryRef={handlePickGalleryRef}
          onPickGalleryRefs={handlePickGalleryRefsBatch}
          onUploadKeyframe={handleUploadKeyframe}
          onUnsupportedDrop={() => showError("Este modelo não aceita imagens de referência.")}
          onToggleAutoRefine={() => setAutoRefine((v) => !v)}
          onRefineNow={handleRefineNow}
          onChangePromptPresetIds={(updater) =>
            setPromptPresetsByApp((prev) => {
              const current = prev[activeApp.id] ?? [];
              const next = typeof updater === "function" ? updater(current) : updater;
              setDisabledStyleRefByApp((dPrev) => ({
                ...dPrev,
                [activeApp.id]: (dPrev[activeApp.id] ?? []).filter((id) => next.includes(id)),
              }));
              return { ...prev, [activeApp.id]: next };
            })
          }
          onToggleStyleRef={(presetId) =>
            setDisabledStyleRefByApp((prev) => {
              const cur = prev[activeApp.id] ?? [];
              const next = cur.includes(presetId)
                ? cur.filter((x) => x !== presetId)
                : [...cur, presetId];
              return { ...prev, [activeApp.id]: next };
            })
          }
          onOpenPromptsLibrary={() => setActiveView("prompts")}
          onApplyRecipe={(recipe) => {
            const res = applyRecipeToAppState({
              recipe,
              app: activeApp,
              currentValues,
              availableLoraNames: new Set(loras.map((l) => l.name)),
              availablePresetIds: new Set(prompts.map((p) => p.id)),
            });
            setValuesByApp((prev) => ({ ...prev, [activeApp.id]: res.values }));
            if (res.promptPresetIds !== null) {
              setPromptPresetsByApp((prev) => ({ ...prev, [activeApp.id]: res.promptPresetIds! }));
            }
            if (res.styleRefDisabledIds !== null) {
              setDisabledStyleRefByApp((prev) => ({
                ...prev,
                [activeApp.id]: res.styleRefDisabledIds!,
              }));
            }
            setAppliedRecipeByApp((prev) => ({ ...prev, [activeApp.id]: recipe.id }));
            showError(
              res.warnings.length > 0
                ? `Receita "${recipe.name}" aplicada (${res.warnings.join(" ")})`
                : `Receita "${recipe.name}" aplicada.`,
            );
          }}
          onSaveNewRecipe={() =>
            setRecipeModalSeed({
              sourceApp: activeApp,
              loras: Array.isArray(currentValues.loras) ? (currentValues.loras as never) : [],
              speedProfile:
                typeof currentValues.speed_profile === "string"
                  ? currentValues.speed_profile
                  : null,
              params: currentValues,
              promptPresetIds: promptPresetsByApp[activeApp.id] ?? [],
              styleRefDisabledIds: disabledStyleRefByApp[activeApp.id] ?? [],
            })
          }
          onUpdateAppliedRecipe={(recipe) => {
            void api
              .updateRecipe(recipe.id, {
                loras: Array.isArray(currentValues.loras) ? (currentValues.loras as never) : [],
                speedProfile:
                  typeof currentValues.speed_profile === "string"
                    ? currentValues.speed_profile
                    : null,
                params: currentValues,
                promptPresetIds: promptPresetsByApp[activeApp.id] ?? [],
                styleRefDisabledIds: disabledStyleRefByApp[activeApp.id] ?? [],
              })
              .then(() => {
                refreshRecipes();
                showError(`Receita "${recipe.name}" atualizada.`);
              })
              .catch((err) => showError(err instanceof Error ? err.message : String(err)));
          }}
          onEditRecipe={(recipe) => {
            const srcApp = appsById[recipe.sourceAppId] ?? activeApp;
            setRecipeModalSeed({
              recipe,
              sourceApp: srcApp,
              loras: recipe.loras,
              speedProfile: recipe.speedProfile,
              params: recipe.params,
              promptPresetIds: recipe.promptPresetIds,
              styleRefDisabledIds: recipe.styleRefDisabledIds,
            });
          }}
          onToggleRecipeFavorite={(recipe) => {
            void api
              .updateRecipe(recipe.id, { favorite: !recipe.favorite })
              .then(() => refreshRecipes())
              .catch((err) => showError(err instanceof Error ? err.message : String(err)));
          }}
          onDeleteRecipe={(recipe) => {
            void api
              .deleteRecipe(recipe.id)
              .then(() => {
                refreshRecipes();
                setAppliedRecipeByApp((prev) =>
                  prev[activeApp.id] === recipe.id ? { ...prev, [activeApp.id]: null } : prev,
                );
              })
              .catch((err) => showError(err instanceof Error ? err.message : String(err)));
          }}
          onToggleOutputFavorite={handleToggleFavorite}
          onDeleteOutput={handleDeleteOutput}
          onRepeatLast={handleRepeatLast}
          onClearAll={handleClearAll}
          onGenerate={handleGenerate}
          onCancelJob={handleCancelJob}
        />
      )}

      <QueueDock
        jobs={jobs}
        appsById={appsById}
        onOpenJob={handleOpenJob}
        onCancelJob={handleCancelJob}
      />

      {previewState && (
        <PreviewModal
          output={previewState.output}
          items={previewState.list}
          galleryOutputs={outputs}
          apps={apps}
          appCovers={appCovers}
          availableLoras={loras}
          onClose={() => setPreviewState(null)}
          onNavigate={(next) => setPreviewState((prev) => (prev ? { ...prev, output: next } : prev))}
          onToggleFavorite={handleToggleFavorite}
          onSetAppCover={handleSetAppCover}
          onDelete={handleDeleteOutput}
          onRecreate={handleRecreate}
          onSaveRecipe={(out) => {
            const srcApp = appsById[out.appId] ?? activeApp;
            if (!srcApp) return;
            setRecipeModalSeed({
              sourceApp: srcApp,
              loras: out.loras ?? [],
              speedProfile:
                typeof out.params?.speed_profile === "string"
                  ? out.params.speed_profile
                  : null,
              params: out.params ?? {},
              promptPresetIds: (out.promptPresets ?? []).map((p) => p.id),
              styleRefDisabledIds: (out.promptPresets ?? [])
                .filter((p) => p.styleRefUploadId && !p.styleRefAttached)
                .map((p) => p.id),
              coverOutputId: out.kind === "image" ? out.id : null,
              coverPreviewUrl: out.kind === "image" ? out.url : null,
            });
          }}
          onUseIn={handleUseIn}
          onUpscale={availableGroups.has("upscale") || availableGroups.has("image-upscale") ? handleSendToUpscale : undefined}
          onOutpaint={availableGroups.has("image-outpaint") ? handleSendToOutpaint : undefined}
          onCaptureFrame={handleCaptureFrame}
          onEdit={availableGroups.has("image-edit") ? handleEditOutput : undefined}
          comfyUrl={health?.comfy.url}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          health={health}
          apps={apps}
          initialTab={settingsTab}
          onClose={() => {
            setSettingsOpen(false);
            setSettingsTab("refine");
          }}
          onAppsUpdated={setApps}
          onEditApp={(app) => setEditingApp(app)}
          onSettingsSaved={(s) => {
            setGlobalRefMaxMp(s.refMaxMp ?? 1.0);
            const refCfg = s.refine;
            setLlmConfigured(
              Boolean(
                refCfg?.provider === "openai_compatible"
                  ? refCfg.openaiBaseUrl && refCfg.openaiModel
                  : refCfg?.localBaseUrl && refCfg?.localModel,
              ),
            );
            setHealth((prev) =>
              prev ? { ...prev, comfy: { ...prev.comfy, url: s.comfyUrl } } : prev,
            );
          }}
        />
      )}

      {recipeModalSeed && (
        <RecipeSaveModal
          seed={recipeModalSeed}
          outputs={outputs}
          onSaved={(saved) => {
            refreshRecipes();
            showError(`Receita "${saved.name}" salva.`);
          }}
          onDeleted={(deletedId) => {
            refreshRecipes();
            setAppliedRecipeByApp((prev) => {
              const next = { ...prev };
              for (const k of Object.keys(next)) {
                if (next[k] === deletedId) next[k] = null;
              }
              return next;
            });
          }}
          onClose={() => setRecipeModalSeed(null)}
          onError={showError}
        />
      )}

      {editingApp && (
        <AppEditModal
          app={editingApp}
          onSaved={(updated) => {
            setApps((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
            setEditingApp(updated);
          }}
          onClose={() => setEditingApp(null)}
          onError={showError}
        />
      )}

      {errorToast && (
        <div className="toast" role="alert">
          {errorToast}
        </div>
      )}
    </div>
  );
}
