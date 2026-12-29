import { useEffect, useRef } from "react";
import { api } from "../api";
import type {
  DownloadTask,
  GenerationRecipe,
  HealthInfo,
  JobRecord,
  LoraItem,
  OutputArtifact,
  PromptPreset,
  StudioApp,
} from "../types";
import { postMessageToParent } from "../utils/parentOrigin";

interface UseStudioEventsOptions {
  onBootstrap: (data: {
    health: HealthInfo;
    apps: StudioApp[];
    jobs: JobRecord[];
    outputs: OutputArtifact[];
    downloads: DownloadTask[];
    prompts: PromptPreset[];
    recipes: GenerationRecipe[];
    refMaxMp: number;
    appCovers: Record<string, string>;
    llmConfigured: boolean;
  }) => void;
  onLorasLoaded: (loras: LoraItem[]) => void;
  onJobUpdated: (job: JobRecord) => void;
  onJobRemoved: (id: string) => void;
  onOutputCreated: (output: OutputArtifact) => void;
  onOutputUpdated: (output: OutputArtifact) => void;
  onOutputDeleted: (id: string) => void;
  onDownloadUpdated: (task: DownloadTask) => void;
  onPromptsUpdated: () => void;
  onRecipesUpdated: () => void;
  onAppsUpdated: () => void;
  onComfyStatus: (online: boolean) => void;
  onResync: (jobs: JobRecord[], outputs: OutputArtifact[]) => void;
  onError: (msg: string) => void;
}

export function useStudioEvents(options: UseStudioEventsOptions): void {
  const cbRef = useRef(options);
  cbRef.current = options;

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [healthRes, appsRes, jobsRes, outputsRes, dlRes, settingsRes, promptsRes, recipesRes] =
          await Promise.all([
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
        const refCfg = settingsRes.settings.refine;
        cbRef.current.onBootstrap({
          health: healthRes,
          apps: appsRes.apps,
          jobs: jobsRes.jobs,
          outputs: outputsRes.outputs,
          downloads: dlRes.downloads,
          prompts: promptsRes.prompts,
          recipes: recipesRes.recipes,
          refMaxMp: settingsRes.settings.refMaxMp ?? 1.0,
          appCovers: settingsRes.settings.appCovers ?? {},
          llmConfigured: Boolean(
            refCfg?.provider === "openai_compatible"
              ? refCfg.openaiBaseUrl && refCfg.openaiModel
              : refCfg?.localBaseUrl && refCfg?.localModel,
          ),
        });
        api
          .loras()
          .then((r) => mounted && cbRef.current.onLorasLoaded(r.loras))
          .catch(() => {});
        if (window.parent !== window) {
          postMessageToParent({ type: "comfy-studio:ready" });
        }
      } catch (err) {
        if (mounted) cbRef.current.onError(err instanceof Error ? err.message : String(err));
      }
    })();

    const unsubscribe = api.subscribeEvents(
      (ev) => {
        const cb = cbRef.current;
        if (ev.type === "job.updated") {
          cb.onJobUpdated(ev.payload as JobRecord);
        } else if (ev.type === "job.removed") {
          cb.onJobRemoved((ev.payload as { id: string }).id);
        } else if (ev.type === "output.created") {
          const created = ev.payload as OutputArtifact;
          cb.onOutputCreated({ ...created, url: `/api/outputs/${created.id}/file` });
        } else if (ev.type === "output.updated") {
          const updated = ev.payload as OutputArtifact;
          cb.onOutputUpdated({ ...updated, url: `/api/outputs/${updated.id}/file` });
        } else if (ev.type === "output.deleted") {
          cb.onOutputDeleted((ev.payload as { id: string }).id);
        } else if (ev.type === "download.updated") {
          cb.onDownloadUpdated(ev.payload as DownloadTask);
        } else if (ev.type === "prompts.updated") {
          cb.onPromptsUpdated();
        } else if (ev.type === "recipes.updated") {
          cb.onRecipesUpdated();
        } else if (ev.type === "apps.updated") {
          cb.onAppsUpdated();
        } else if (ev.type === "comfy.status") {
          cb.onComfyStatus(Boolean((ev.payload as { online: boolean }).online));
        }
      },
      () => {
        Promise.all([api.jobs(80), api.outputs({ limit: 300 })])
          .then(([jobsRes, outputsRes]) => {
            if (mounted) cbRef.current.onResync(jobsRes.jobs, outputsRes.outputs);
          })
          .catch(() => {});
      },
    );

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);
}
