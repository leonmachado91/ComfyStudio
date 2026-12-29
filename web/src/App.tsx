import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { AppEditModal } from "./components/AppEditModal";
import { Composer } from "./components/Composer";
import { GalleryByDate } from "./components/GalleryByDate";
import { PreviewModal } from "./components/PreviewModal";
import { QueueDock } from "./components/QueueDock";
import { Rail, type ActiveView } from "./components/Rail";
import { RecipeSaveModal, type RecipeSaveSeed } from "./components/RecipeSaveModal";
import { ExtensionErrorBoundary } from "./extensions/ExtensionErrorBoundary";
import { getAppUIExtension } from "./extensions/registry";
import { useEditWorkspace } from "./hooks/useEditWorkspace";
import { useStudioEvents } from "./hooks/useStudioEvents";
import { useUpscaleOutpaint } from "./hooks/useUpscaleOutpaint";
import { AppsCatalog } from "./pages/AppsCatalog";
import { EditWorkspace } from "./pages/EditWorkspace";
import { GeneralGallery } from "./pages/GeneralGallery";
import { HomePage } from "./pages/HomePage";
import { LorasPage } from "./pages/LorasPage";
import { OutpaintWorkspace } from "./pages/OutpaintWorkspace";
import { PresetMakerPage } from "./pages/PresetMakerPage";
import { PromptsPage } from "./pages/PromptsPage";
import { UpscaleWorkspace } from "./pages/UpscaleWorkspace";
import { SettingsModal, type SettingsTabId } from "./settings/SettingsModal";
import {
  isGroupView,
  mergeStyleRefsIntoMediaRefs,
  pickPreferredApp,
  sortAppsInGroup,
} from "./state/appOrdering";
import { defaultsForApp, transferDraft } from "./state/draftStore";
import { applyRecipeToAppState, isRecipeDirty } from "./state/recipeUtils";
import type {
  DownloadTask,
  GenerationRecipe,
  HealthInfo,
  JobRecord,
  LoraItem,
  MediaRef,
  OutputArtifact,
  PromptPreset,
  StudioApp,
} from "./types";

interface LastRunSnapshot {
  appId: string;
  values: Record<string, unknown>;
  draftPrompt?: string;
  mediaRefs: MediaRef[];
  baseUrl?: string;
  hadRandomSeed: boolean;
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
  const [lastRunByApp, setLastRunByApp] = useState<Record<string, LastRunSnapshot>>({});
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTabId>("refine");
  const [errorToast, setErrorToast] = useState<string | null>(null);

  const showError = useCallback((message: string) => {
    setErrorToast(message);
    setTimeout(() => setErrorToast((prev) => (prev === message ? null : prev)), 4500);
  }, []);

  const clearPreview = useCallback(() => setPreviewState(null), []);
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

  const appsById = useMemo(() => {
    const map: Record<string, StudioApp> = {};
    for (const app of apps) map[app.id] = app;
    return map;
  }, [apps]);

  const availableGroups = useMemo(() => new Set(apps.map((a) => a.group)), [apps]);
  const activeGroup = isGroupView(activeView) ? activeView : "image-gen";
  const siblingApps = useMemo(() => sortAppsInGroup(apps.filter((a) => a.group === activeGroup)), [apps, activeGroup]);

  const activeApp = useMemo(() => {
    const candidate = appsById[activeAppId];
    if (candidate && candidate.group === activeGroup) return candidate;
    return siblingApps[0];
  }, [appsById, activeAppId, activeGroup, siblingApps]);

  const edit = useEditWorkspace({
    apps,
    setValuesByApp,
    setDraftByApp,
    setActiveView,
    setActiveAppId,
    clearPreview,
    showError,
  });

  const mediaWs = useUpscaleOutpaint({
    apps,
    activeView,
    activeApp,
    setActiveView,
    setActiveAppId,
    setValuesByApp,
    clearPreview,
    showError,
  });

  useStudioEvents({
    onBootstrap: (data) => {
      setHealth(data.health);
      setApps(data.apps);
      setJobs(data.jobs);
      setOutputs(data.outputs);
      setDownloads(data.downloads);
      setPrompts(data.prompts);
      setRecipes(data.recipes);
      setGlobalRefMaxMp(data.refMaxMp);
      setAppCovers(data.appCovers);
      setLlmConfigured(data.llmConfigured);
      const first =
        pickPreferredApp(data.apps, (a) => a.group === "image-gen") ??
        sortAppsInGroup(data.apps)[0];
      if (first) {
        setActiveAppId(first.id);
        setValuesByApp({ [first.id]: defaultsForApp(first) });
      }
    },
    onLorasLoaded: setLoras,
    onJobUpdated: (updated) => {
      setJobs((prev) =>
        prev.some((j) => j.id === updated.id)
          ? prev.map((j) => (j.id === updated.id ? updated : j))
          : [updated, ...prev],
      );
    },
    onJobRemoved: (id) => setJobs((prev) => prev.filter((j) => j.id !== id)),
    onOutputCreated: (withUrl) => {
      setOutputs((prev) => (prev.some((o) => o.id === withUrl.id) ? prev : [withUrl, ...prev]));
      setPreviewState((prev) => (prev ? { ...prev, list: [withUrl, ...prev.list] } : prev));
      if (withUrl.appGroup === "image-edit") {
        edit.appendEditOutput(withUrl);
      } else if (withUrl.appGroup === "upscale" || withUrl.appGroup === "image-upscale") {
        mediaWs.setUpscaleResult(withUrl);
        mediaWs.setUpscaleCompareOpen(true);
      } else if (withUrl.appGroup === "image-outpaint") {
        mediaWs.setOutpaintResult(withUrl);
      }
    },
    onOutputUpdated: (withUrl) => {
      setOutputs((prev) => prev.map((o) => (o.id === withUrl.id ? withUrl : o)));
      setPreviewState((prev) =>
        prev
          ? {
              output: prev.output.id === withUrl.id ? withUrl : prev.output,
              list: prev.list.map((o) => (o.id === withUrl.id ? withUrl : o)),
            }
          : prev,
      );
    },
    onOutputDeleted: (deletedId) => {
      setOutputs((prev) => prev.filter((o) => o.id !== deletedId));
      setPreviewState((prev) => {
        if (!prev) return null;
        const nextList = prev.list.filter((o) => o.id !== deletedId);
        return prev.output.id !== deletedId ? { ...prev, list: nextList } : null;
      });
    },
    onDownloadUpdated: (task) => {
      setDownloads((prev) =>
        prev.some((d) => d.id === task.id)
          ? prev.map((d) => (d.id === task.id ? task : d))
          : [task, ...prev],
      );
      if (task.status === "succeeded") refreshLoras();
    },
    onPromptsUpdated: refreshPrompts,
    onRecipesUpdated: refreshRecipes,
    onAppsUpdated: refreshApps,
    onComfyStatus: (online) =>
      setHealth((prev) => (prev ? { ...prev, comfy: { ...prev.comfy, online } } : prev)),
    onResync: (nextJobs, nextOutputs) => {
      setJobs(nextJobs);
      setOutputs(nextOutputs);
    },
    onError: showError,
  });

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

  const currentValues = activeApp ? (valuesByApp[activeApp.id] ?? defaultsForApp(activeApp)) : {};
  const visibleOutputs = useMemo(() => outputs.filter((o) => o.appGroup === activeGroup), [outputs, activeGroup]);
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

  // Measure real floating composer height so workspaces never get covered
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

  const triggerRefineFlash = () => {
    setRefineFlash(true);
    setTimeout(() => setRefineFlash(false), 680);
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
      [activeApp.id]: { ...(prev[activeApp.id] ?? defaultsForApp(activeApp)), [key]: value },
    }));
  };

  const handleSelectApp = (nextId: string) => {
    const nextApp = appsById[nextId];
    if (!nextApp || nextId === activeApp?.id) return;
    lastAppByGroupRef.current[nextApp.group] = nextId;
    setActiveAppId(nextId);
    setValuesByApp((prev) => {
      const curVals = activeApp ? prev[activeApp.id] : undefined;
      const curRefs = Array.isArray(curVals?.media_refs) ? (curVals!.media_refs as MediaRef[]) : [];
      if (activeApp && curRefs.length > 0) rememberGroupMedia(activeApp, curRefs);

      const fallbackSrcApp = lastMediaSourceAppByGroupRef.current[nextApp.group];
      const fallbackRefs = lastMediaByGroupRef.current[nextApp.group];
      let transferred = transferDraft(activeApp, curVals, nextApp, prev[nextId]);
      const nextSupportsMedia = nextApp.has_media_refs || nextApp.has_keyframes;
      const activeHasMediaParam = Boolean(activeApp?.params.some((p) => p.draft_key === "media_refs"));
      if (nextSupportsMedia && !activeHasMediaParam && fallbackSrcApp && fallbackRefs?.length) {
        transferred = transferDraft(fallbackSrcApp, { media_refs: fallbackRefs }, nextApp, transferred);
      }
      if (Array.isArray(transferred.media_refs) && transferred.media_refs.length > 0) {
        rememberGroupMedia(nextApp, transferred.media_refs as MediaRef[]);
      }
      return { ...prev, [nextId]: transferred };
    });
    if (activeApp?.modules.some((m) => m.kind === "prompt") && nextApp.modules.some((m) => m.kind === "prompt")) {
      setPromptPresetsByApp((prev) => {
        const incoming = prev[activeApp.id];
        return incoming ? { ...prev, [nextId]: incoming } : prev;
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
        const existing = Array.isArray(current.media_refs) ? (current.media_refs as MediaRef[]) : [];
        const nextRefs = [...existing.slice(0, Math.max(0, maxRefs - 1)), upload];
        rememberGroupMedia(activeApp, nextRefs);
        return { ...prev, [activeApp.id]: { ...current, media_refs: nextRefs } };
      });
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
        const nextRefs = [...existing.filter((r) => r.role !== role), tagged];
        rememberGroupMedia(activeApp, nextRefs);
        return { ...prev, [activeApp.id]: { ...base, media_refs: nextRefs } };
      });
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSetAppCover = async (output: OutputArtifact) => {
    const next = { ...appCovers };
    if (next[output.appId] === output.id) delete next[output.appId];
    else next[output.appId] = output.id;
    setAppCovers(next);
    try {
      const res = await api.saveSettings({ appCovers: next });
      setAppCovers(res.settings.appCovers ?? next);
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleClearAll = () => {
    if (!activeApp) return;
    if (activeApp.group === "image-edit") {
      edit.clearEditSession();
      return;
    }
    if (activeApp.group === "image-outpaint") {
      mediaWs.setOutpaintSource(null);
      mediaWs.resetOutpaintFrame();
      return;
    }
    if (activeApp.group === "upscale" || activeApp.group === "image-upscale") {
      mediaWs.setUpscaleSource(null);
      mediaWs.setUpscaleResult(null);
      return;
    }
    setValuesByApp((prev) => ({ ...prev, [activeApp.id]: defaultsForApp(activeApp) }));
    setPromptPresetsByApp((prev) => ({ ...prev, [activeApp.id]: [] }));
    rememberGroupMedia(activeApp, []);
    setDraftByApp((prev) => {
      if (!(activeApp.id in prev)) return prev;
      const next = { ...prev };
      delete next[activeApp.id];
      return next;
    });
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
        edit.startEditSessionWithUpload(upload, { clearDraft: true });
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

  const resolveRequestMediaRefs = async (
    targetApp: StudioApp,
    values: Record<string, unknown>,
    options: { allowMask: boolean },
  ): Promise<{ mediaRefs: MediaRef[]; baseUrl?: string; rewritePrompt: (prompt: string) => string }> => {
    const rawRefs = Array.isArray(values.media_refs) ? (values.media_refs as MediaRef[]) : [];
    if (targetApp.group !== "image-edit" || !edit.activeEditItem) {
      return { mediaRefs: rawRefs, rewritePrompt: (p) => p };
    }
    const sourceRef = await edit.ensureEditItemUploadRef(edit.activeEditItem);
    const extraRefs = rawRefs.filter((r) => r.role !== "source" && r.role !== "mask");
    const extraIds = new Set(extraRefs.map((r) => r.id));
    const sourceAliases = new Set<string>([edit.activeEditItem.id]);
    for (const h of edit.editHistory) {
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
    if (options.allowMask && edit.editHasMask && edit.maskCanvasRef.current) {
      const blob = await edit.maskCanvasRef.current.exportMaskBlob();
      if (blob) {
        const { upload } = await api.uploadFile(blob, `mask_${Date.now()}.png`, "image/png");
        maskRef = { ...upload, role: "mask" };
      }
    }
    return {
      mediaRefs: [sourceRef, ...extraRefs, ...(maskRef ? [maskRef] : [])],
      baseUrl: edit.activeEditItem.url,
      rewritePrompt,
    };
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
      setPromptPresetsByApp((prev) => ({ ...prev, [activeApp.id]: [] }));
      setDisabledStyleRefByApp((prev) => ({ ...prev, [activeApp.id]: [] }));
      if (res.styleRefWarnings?.length) showError(res.styleRefWarnings.join(" "));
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
      if (isEditMode && !edit.activeEditItem) {
        showError("Envie uma imagem para editar antes de gerar.");
        return;
      }
      if (isOutpaintMode && !mediaWs.outpaintSource) {
        showError("Escolha uma imagem antes de executar o outpainting.");
        return;
      }
      if (isUpscaleMode) {
        if (!mediaWs.upscaleSource) {
          showError(
            activeApp.has_upscale_image
              ? "Escolha uma imagem antes de executar o upscale."
              : "Escolha um vídeo ou latent antes de executar o upscale.",
          );
          return;
        }
        if (activeApp.has_upscale_latent && !mediaWs.upscaleSource.latentRef) {
          showError("Este app exige um arquivo .avlatent.");
          return;
        }
        if (activeApp.has_upscale_image && !mediaWs.upscaleSource.imageUrl) {
          showError("Escolha uma imagem para usar este app de upscale.");
          return;
        }
        if (activeApp.has_upscale_video && !mediaWs.upscaleSource.videoUrl) {
          showError("Envie um arquivo de vídeo para usar este app de upscale.");
          return;
        }
      }

      const resolvedMedia = await resolveRequestMediaRefs(activeApp, currentValues, { allowMask: true });
      let mediaRefsToSend = resolvedMedia.mediaRefs;
      const { baseUrl, rewritePrompt } = resolvedMedia;

      if (isUpscaleMode && activeApp.has_upscale_video && mediaWs.upscaleSource) {
        mediaRefsToSend.unshift({
          id: mediaWs.upscaleSource.id,
          fileName: mediaWs.upscaleSource.fileName ?? "source.mp4",
          mimeType: mediaWs.upscaleSource.mimeType ?? "video/mp4",
          width: mediaWs.upscaleSource.width,
          height: mediaWs.upscaleSource.height,
          role: "source",
          url: mediaWs.upscaleSource.videoUrl,
        });
      }
      if (isUpscaleMode && activeApp.has_upscale_image && mediaWs.upscaleSource) {
        mediaRefsToSend.unshift({
          id: mediaWs.upscaleSource.id,
          fileName: mediaWs.upscaleSource.fileName ?? "source.png",
          mimeType: mediaWs.upscaleSource.mimeType ?? "image/png",
          width: mediaWs.upscaleSource.width,
          height: mediaWs.upscaleSource.height,
          role: "source",
          url: mediaWs.upscaleSource.imageUrl,
        });
      }
      if (isOutpaintMode && mediaWs.outpaintSource) {
        mediaRefsToSend.unshift({
          id: mediaWs.outpaintSource.id,
          fileName: mediaWs.outpaintSource.fileName,
          mimeType: mediaWs.outpaintSource.mimeType,
          width: mediaWs.outpaintSource.width,
          height: mediaWs.outpaintSource.height,
          role: "source",
          url: mediaWs.outpaintSource.imageUrl,
        });
      }

      let valuesToSend: Record<string, unknown> = {
        ...currentValues,
        ...(isOutpaintMode
          ? {
              pad_left: mediaWs.outpaintPads.padLeft,
              pad_right: mediaWs.outpaintPads.padRight,
              pad_top: mediaWs.outpaintPads.padTop,
              pad_bottom: mediaWs.outpaintPads.padBottom,
              rotate_deg: mediaWs.outpaintPads.rotateDeg,
            }
          : {}),
        prompt: rewritePrompt(String(currentValues.prompt ?? "")),
      };
      if (isUpscaleMode && activeApp.has_upscale_latent && mediaWs.upscaleSource?.latentRef) {
        valuesToSend.latent_ref = mediaWs.upscaleSource.latentRef;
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
            const bodyPart = mediaRefsToSend.filter((r) => r.role !== "source" && r.role !== "mask");
            mediaRefsToSend = [
              ...sourcePart,
              ...mergeStyleRefsIntoMediaRefs(bodyPart, promotedStyleRefs),
              ...maskPart,
            ];
          }
          setPromptPresetsByApp((prev) => ({ ...prev, [activeApp.id]: [] }));
          setDisabledStyleRefByApp((prev) => ({ ...prev, [activeApp.id]: [] }));
          presetsForSend = [];
          if (res.styleRefWarnings?.length) showError(res.styleRefWarnings.join(" "));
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
        ref_max_mp: valuesToSend.ref_max_mp !== undefined ? valuesToSend.ref_max_mp : globalRefMaxMp,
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
        for (const j of createdJobs) edit.editParentUrlByJobIdRef.current.set(j.id, baseUrl);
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
        for (const j of createdJobs) edit.editParentUrlByJobIdRef.current.set(j.id, snap.baseUrl);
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
        const nextRefs = [...existing.filter((r) => r.role !== role), { ...mediaRef, role }];
        rememberGroupMedia(activeApp, nextRefs);
        return { ...prev, [activeApp.id]: { ...current, media_refs: nextRefs } };
      }
      const mod = activeApp.modules.find((m) => m.kind === "media_refs");
      const maxRefs = typeof mod?.options?.max === "number" ? mod.options.max : 4;
      const nextRefs = [...existing.slice(0, Math.max(0, maxRefs - 1)), { ...mediaRef, role: "reference" as const }];
      rememberGroupMedia(activeApp, nextRefs);
      return { ...prev, [activeApp.id]: { ...current, media_refs: nextRefs } };
    });
  };

  const handlePickMediaRefsBatch = (mediaRefs: MediaRef[]) => {
    if (!activeApp || mediaRefs.length === 0) return;
    setValuesByApp((prev) => {
      const current = prev[activeApp.id] ?? defaultsForApp(activeApp);
      const existing = Array.isArray(current.media_refs) ? (current.media_refs as MediaRef[]) : [];
      const mod = activeApp.modules.find((m) => m.kind === "media_refs");
      const maxRefs = typeof mod?.options?.max === "number" ? mod.options.max : 4;
      const merged = [...existing, ...mediaRefs.map((r) => ({ ...r, role: "reference" as const }))].slice(-maxRefs);
      rememberGroupMedia(activeApp, merged);
      return { ...prev, [activeApp.id]: { ...current, media_refs: merged } };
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
      mediaWs.setUpscaleSource({
        kind: "image",
        id: sourceRef.id,
        label: sourceRef.fileName,
        imageUrl: sourceRef.url ?? `/api/uploads/${sourceRef.id}/file`,
        fileName: sourceRef.fileName,
        mimeType: sourceRef.mimeType,
        width: sourceRef.width,
        height: sourceRef.height,
      });
      mediaWs.setUpscaleResult(output);
      mediaWs.setUpscaleCompareOpen(true);
    } else if (targetApp.group === "upscale" && sourceRef) {
      mediaWs.setUpscaleSource({
        kind: "video",
        id: sourceRef.id,
        label: sourceRef.fileName,
        videoUrl: sourceRef.url ?? `/api/uploads/${sourceRef.id}/file`,
        fileName: sourceRef.fileName,
        mimeType: sourceRef.mimeType,
        width: sourceRef.width,
        height: sourceRef.height,
      });
      mediaWs.setUpscaleResult(output);
      mediaWs.setUpscaleCompareOpen(true);
    }

    if (targetApp.group === "image-edit" && sourceRef) {
      const sameSource = edit.editHistory[0]?.id === sourceRef.id || edit.editSelectedId === sourceRef.id;
      edit.startEditSessionWithUpload(sourceRef, { clearDraft: false });
      const maskUrl = maskRef ? (maskRef.url ?? `/api/uploads/${maskRef.id}/file`) : null;
      if (maskUrl) {
        edit.setEditPendingMaskUrl(maskUrl);
        if (sameSource) {
          setTimeout(() => {
            edit.maskCanvasRef.current?.loadMaskFromUrl(maskUrl).catch(() => {});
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
            onEdit={availableGroups.has("image-edit") ? edit.handleEditOutput : undefined}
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
            onEdit={availableGroups.has("image-edit") ? edit.handleEditOutput : undefined}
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
            history={edit.editHistory}
            galleryOutputs={outputs}
            selectedId={edit.editSelectedId}
            initialMaskUrl={edit.editPendingMaskUrl}
            activeJob={visibleActiveJobs[0] ?? null}
            baseMaxMp={Number(currentValues.base_max_mp ?? 0)}
            compareOpen={edit.editCompareOpen}
            maskCanvasRef={edit.maskCanvasRef}
            onUploadSource={edit.handleUploadEditSource}
            onPickGalleryOutput={edit.handleEditOutput}
            onPickUploadSource={edit.handlePickUploadEditSource}
            onClearSession={edit.clearEditSession}
            onSelectHistoryItem={(id) => edit.setEditSelectedId(id)}
            onToggleCompare={edit.setEditCompareOpen}
            onMaskChange={edit.setEditHasMask}
            onInitialMaskLoaded={() => edit.setEditPendingMaskUrl(null)}
            onQuickBaseMp={(mp) => handleParamChange("base_max_mp", mp)}
            onCancelJob={handleCancelJob}
          />
        ) : (activeView === "upscale" || activeView === "image-upscale") && activeApp ? (
          <UpscaleWorkspace
            activeApp={activeApp}
            source={mediaWs.upscaleSource}
            resultOutput={mediaWs.upscaleResult}
            activeJob={visibleActiveJobs[0] ?? null}
            videoOutputs={outputs.filter((o) => o.kind === "video")}
            imageOutputs={outputs.filter((o) => o.kind === "image")}
            latentCatalog={mediaWs.latentCatalog}
            compareOpen={mediaWs.upscaleCompareOpen}
            onToggleCompare={mediaWs.setUpscaleCompareOpen}
            onUploadVideoFile={mediaWs.handleUploadUpscaleVideo}
            onUploadImageFile={mediaWs.handleUploadUpscaleImage}
            onPickGalleryVideo={(out) => void mediaWs.handleSendToUpscale(out, "video")}
            onPickGalleryImage={(out) => void mediaWs.handleSendToUpscale(out, "image")}
            onPickUploadVideo={mediaWs.handlePickUploadUpscaleVideo}
            onPickUploadImage={mediaWs.handlePickUploadUpscaleImage}
            onPickLatentEntry={mediaWs.handlePickLatentEntry}
            onPickComfyLatent={mediaWs.handlePickComfyLatent}
            onClearSource={() => {
              mediaWs.setUpscaleSource(null);
              mediaWs.setUpscaleResult(null);
            }}
            onCancelJob={handleCancelJob}
            onInspectOutput={(output) =>
              setPreviewState({ output, list: outputs.filter((o) => o.kind === output.kind) })
            }
          />
        ) : activeView === "image-outpaint" && activeApp ? (
          <OutpaintWorkspace
            activeApp={activeApp}
            source={mediaWs.outpaintSource}
            pads={mediaWs.outpaintPads}
            maxMp={
              currentValues.outpaint_max_mp !== undefined
                ? Number(currentValues.outpaint_max_mp)
                : Number(activeApp.params.find((p) => p.key === "outpaint_max_mp")?.default ?? 0)
            }
            resultOutput={mediaWs.outpaintResult}
            historyOutputs={outputs.filter((o) => o.appGroup === "image-outpaint")}
            failedJobs={failedJobs}
            activeJob={visibleActiveJobs[0] ?? null}
            imageOutputs={outputs.filter((o) => o.kind === "image")}
            onChangePads={(next) => mediaWs.setOutpaintPads((prev) => ({ ...prev, ...next }))}
            onUploadImageFile={(file) => void mediaWs.handleUploadOutpaintImage(file)}
            onPickGalleryImage={(out) => void mediaWs.handleSendToOutpaint(out)}
            onPickUploadImage={(upload) => void mediaWs.handlePickUploadOutpaintImage(upload)}
            onClearSource={() => {
              mediaWs.setOutpaintSource(null);
              mediaWs.resetOutpaintFrame();
            }}
            onCancelJob={handleCancelJob}
            onRetryJob={handleRetryJob}
            onDeleteJob={handleDeleteJob}
            onDeleteOutput={(output) => {
              handleDeleteOutput(output);
              if (mediaWs.outpaintResult?.id === output.id) mediaWs.setOutpaintResult(null);
            }}
            onSelectHistory={(out) => mediaWs.setOutpaintResult(out)}
            onInspectOutput={(output) =>
              setPreviewState({ output, list: outputs.filter((o) => o.kind === output.kind) })
            }
          />
        ) : activeApp && activeAppExt?.Workspace ? (
          <ExtensionErrorBoundary appId={activeApp.id} slot="workspace" comfyUrl={health?.comfy.url}>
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
              onOpenPreview={(output, list) => setPreviewState({ output, list: list ?? visibleOutputs })}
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
            onEdit={availableGroups.has("image-edit") ? edit.handleEditOutput : undefined}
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
            return rec
              ? isRecipeDirty({
                  recipe: rec,
                  app: activeApp,
                  values: currentValues,
                  activePresetIds: promptPresetsByApp[activeApp.id] ?? [],
                  disabledStyleRefIds: disabledStyleRefByApp[activeApp.id] ?? [],
                })
              : false;
          })()}
          galleryOutputs={outputs}
          activeJobs={allActiveJobs}
          autoRefine={autoRefine}
          refining={refining}
          refineFlash={refineFlash}
          globalRefMaxMp={globalRefMaxMp}
          mode={activeView === "image-edit" ? "edit" : "generate"}
          hasMask={activeView === "image-edit" && edit.editHasMask}
          hasBaseSource={Boolean(edit.activeEditItem)}
          baseSourceRef={activeView === "image-edit" ? edit.activeEditBaseRef : null}
          hasUpscaleSource={
            (activeView === "upscale" || activeView === "image-upscale") && activeApp
              ? activeApp.has_upscale_latent
                ? Boolean(mediaWs.upscaleSource?.latentRef)
                : activeApp.has_upscale_image
                  ? Boolean(mediaWs.upscaleSource?.imageUrl)
                  : Boolean(mediaWs.upscaleSource?.videoUrl)
              : false
          }
          hasOutpaintSource={activeView === "image-outpaint" && Boolean(mediaWs.outpaintSource)}
          outpaintControls={
            activeView === "image-outpaint" && mediaWs.outpaintSource
              ? {
                  sourceWidth: mediaWs.outpaintSource.width,
                  sourceHeight: mediaWs.outpaintSource.height,
                  padLeft: mediaWs.outpaintPads.padLeft,
                  padRight: mediaWs.outpaintPads.padRight,
                  padTop: mediaWs.outpaintPads.padTop,
                  padBottom: mediaWs.outpaintPads.padBottom,
                  rotateDeg: mediaWs.outpaintPads.rotateDeg,
                  onApplyAspect: mediaWs.applyOutpaintAspect,
                  onExpandUniform: mediaWs.applyOutpaintUniformPct,
                  onChangeRotate: (deg) => {
                    mediaWs.setOutpaintPads((prev) => ({ ...prev, rotateDeg: deg }));
                    mediaWs.setOutpaintResult(null);
                  },
                  onResetFrame: mediaWs.resetOutpaintFrame,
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
              return {
                ...prev,
                [activeApp.id]: cur.includes(presetId) ? cur.filter((x) => x !== presetId) : [...cur, presetId],
              };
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
              setDisabledStyleRefByApp((prev) => ({ ...prev, [activeApp.id]: res.styleRefDisabledIds! }));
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
              speedProfile: typeof currentValues.speed_profile === "string" ? currentValues.speed_profile : null,
              params: currentValues,
              promptPresetIds: promptPresetsByApp[activeApp.id] ?? [],
              styleRefDisabledIds: disabledStyleRefByApp[activeApp.id] ?? [],
            })
          }
          onUpdateAppliedRecipe={(recipe) => {
            void api
              .updateRecipe(recipe.id, {
                loras: Array.isArray(currentValues.loras) ? (currentValues.loras as never) : [],
                speedProfile: typeof currentValues.speed_profile === "string" ? currentValues.speed_profile : null,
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
          onEditRecipe={(recipe) =>
            setRecipeModalSeed({
              recipe,
              sourceApp: appsById[recipe.sourceAppId] ?? activeApp,
              loras: recipe.loras,
              speedProfile: recipe.speedProfile,
              params: recipe.params,
              promptPresetIds: recipe.promptPresetIds,
              styleRefDisabledIds: recipe.styleRefDisabledIds,
            })
          }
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
        onOpenJob={(job) => {
          setActiveView(job.appGroup);
          if (appsById[job.appId]) setActiveAppId(job.appId);
        }}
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
          onClose={clearPreview}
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
              speedProfile: typeof out.params?.speed_profile === "string" ? out.params.speed_profile : null,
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
          onUpscale={
            availableGroups.has("upscale") || availableGroups.has("image-upscale")
              ? mediaWs.handleSendToUpscale
              : undefined
          }
          onOutpaint={availableGroups.has("image-outpaint") ? mediaWs.handleSendToOutpaint : undefined}
          onCaptureFrame={async (out, blob, label) => {
            await api.extractVideoFrame(out.id, blob, label);
          }}
          onEdit={availableGroups.has("image-edit") ? edit.handleEditOutput : undefined}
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
            setHealth((prev) => (prev ? { ...prev, comfy: { ...prev.comfy, url: s.comfyUrl } } : prev));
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
