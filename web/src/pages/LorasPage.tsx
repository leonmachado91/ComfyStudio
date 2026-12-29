import {
  AlertTriangle,
  ArrowUpCircle,
  Download,
  EyeOff,
  Globe,
  Heart,
  Layers,
  Lock,
  MessageSquare,
  RefreshCw,
  Search,
  ThumbsUp,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { HfDetailModal } from "../components/HfDetailModal";
import { LoraDetailModal, type LoraModalSelection } from "../components/LoraDetailModal";
import {
  CATEGORY_LABELS,
  CIVITAI_BASE_FILTERS,
  CIVITAI_MODEL_TYPES,
  CIVITAI_PERIODS,
  CIVITAI_SORTS,
  FAMILY_LABELS,
  civitaiThumbUrl,
  formatCompactNumber,
  inferCategoryFromCivitaiTags,
  stripHtmlPlain,
} from "../components/loraUtils";
import type { CivitaiModel, DownloadTask, HfModelSummary, LoraCategory, LoraFavorite, LoraItem } from "../types";

interface LorasPageProps {
  loras: LoraItem[];
  downloads: DownloadTask[];
  onRefreshLoras: () => void;
  onError: (msg: string) => void;
  onOpenSettings?: () => void;
}

type SourceFilter = "all" | "local" | "favorites" | "civitai" | "hf" | "updates";
type CategoryFilter = "all" | LoraCategory;

export function LorasPage({
  loras,
  downloads,
  onRefreshLoras,
  onError,
  onOpenSettings,
}: LorasPageProps) {
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [baseKey, setBaseKey] = useState("all");
  const [query, setQuery] = useState("");
  const [activeTag, setActiveTag] = useState("");
  const [showTechnical, setShowTechnical] = useState(false);
  const [techLoras, setTechLoras] = useState<LoraItem[] | null>(null);
  const [favorites, setFavorites] = useState<LoraFavorite[]>([]);

  const [cSort, setCSort] = useState("Highest Rated");
  const [cPeriod, setCPeriod] = useState("Month");
  const [cType, setCType] = useState("all");
  const [cNsfw, setCNsfw] = useState(false);
  const [cItems, setCItems] = useState<CivitaiModel[]>([]);
  const [cCursor, setCCursor] = useState<string | null>(null);
  const [cLoading, setCLoading] = useState(false);
  const [cLoadingMore, setCLoadingMore] = useState(false);
  const [dismissedDlIds, setDismissedDlIds] = useState<Set<string>>(() => new Set());

  const [selection, setSelection] = useState<LoraModalSelection | null>(null);
  const [hfItems, setHfItems] = useState<HfModelSummary[]>([]);
  const [hfCursor, setHfCursor] = useState<string | null>(null);
  const [hfSort, setHfSort] = useState("downloads");
  const [hfLoading, setHfLoading] = useState(false);
  const [hfLoadingMore, setHfLoadingMore] = useState(false);
  const [selectedHfRepo, setSelectedHfRepo] = useState<HfModelSummary | null>(null);
  const [busyUpdates, setBusyUpdates] = useState(false);
  const prevDownloadsRef = useRef<Map<string, string>>(new Map());

  const loadFavorites = useCallback(async () => {
    try {
      const res = await api.loraFavorites();
      setFavorites(res.favorites);
    } catch {
      // keep existing list
    }
  }, []);

  useEffect(() => {
    void loadFavorites();
  }, [loadFavorites]);

  const favoriteById = useMemo(() => {
    const map = new Map<string, LoraFavorite>();
    for (const f of favorites) map.set(f.id, f);
    return map;
  }, [favorites]);

  const localFavId = (item: LoraItem) =>
    item.modelId
      ? `civitai:${item.modelId}`
      : item.hfRepo
        ? `hf:${item.hfRepo.toLowerCase()}`
        : `local:${item.name.replaceAll("/", "\\").toLowerCase()}`;

  const toggleFavorite = async (
    favId: string,
    payload: Omit<Partial<LoraFavorite>, "createdAt"> & { label: string },
  ) => {
    try {
      if (favoriteById.has(favId)) {
        await api.deleteLoraFavorite(favId);
      } else {
        await api.saveLoraFavorite({ ...payload, id: favId });
      }
      await loadFavorites();
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  };

  const activeLocalList = showTechnical && techLoras ? techLoras : loras;

  const localByModelId = useMemo(() => {
    const map = new Map<number, LoraItem>();
    for (const item of activeLocalList) {
      if (item.modelId) map.set(item.modelId, item);
    }
    return map;
  }, [activeLocalList]);

  const localByHfRepo = useMemo(() => {
    const map = new Map<string, LoraItem>();
    for (const item of activeLocalList) {
      if (item.hfRepo) map.set(item.hfRepo.toLowerCase(), item);
    }
    return map;
  }, [activeLocalList]);

  const activeBaseFilter = useMemo(
    () => CIVITAI_BASE_FILTERS.find((b) => b.key === baseKey) ?? CIVITAI_BASE_FILTERS[0],
    [baseKey],
  );

  const loadTechnicalIfNeeded = async (nextShow: boolean) => {
    setShowTechnical(nextShow);
    if (nextShow) {
      try {
        const res = await api.loras(true);
        setTechLoras(res.loras);
      } catch (err) {
        onError(err instanceof Error ? err.message : String(err));
      }
    } else if (categoryFilter === "technical") {
      setCategoryFilter("all");
    }
  };

  const refreshAllLocal = useCallback(
    async (updatedItem?: LoraItem | null) => {
      onRefreshLoras();
      if (showTechnical) {
        const res = await api.loras(true).catch(() => null);
        if (res) setTechLoras(res.loras);
      }
      if (updatedItem === null) {
        setSelection(null);
      } else if (updatedItem) {
        setSelection({ kind: "local", item: updatedItem });
      }
    },
    [onRefreshLoras, showTechnical],
  );

  useEffect(() => {
    const prev = prevDownloadsRef.current;
    let newlySucceeded = false;
    for (const dl of downloads) {
      const oldStatus = prev.get(dl.id);
      if (oldStatus === "downloading" && dl.status === "succeeded") {
        newlySucceeded = true;
      }
      prev.set(dl.id, dl.status);
    }
    if (newlySucceeded) {
      void refreshAllLocal();
    }
  }, [downloads, refreshAllLocal]);

  const fetchCivitai = useCallback(
    async (opts: { append?: boolean; cursor?: string | null; queryOverride?: string; tagOverride?: string } = {}) => {
      const append = Boolean(opts.append);
      if (append) setCLoadingMore(true);
      else setCLoading(true);
      try {
        const qVal = opts.queryOverride !== undefined ? opts.queryOverride : query;
        const tVal = opts.tagOverride !== undefined ? opts.tagOverride : activeTag;
        const types = cType === "all" ? [...CIVITAI_MODEL_TYPES] : [cType];
        const res = await api.searchCivitai({
          query: qVal.trim() || undefined,
          tag: tVal.trim() || undefined,
          baseModels: activeBaseFilter.apiValues.length > 0 ? activeBaseFilter.apiValues : undefined,
          types,
          sort: cSort,
          period: cPeriod,
          nsfw: cNsfw,
          limit: 24,
          cursor: append && opts.cursor ? opts.cursor : undefined,
        });
        setCItems((prev) => {
          if (!append) return res.items;
          const seen = new Set(prev.map((m) => m.id));
          return [...prev, ...res.items.filter((m) => !seen.has(m.id))];
        });
        setCCursor(res.metadata?.nextCursor ?? null);
      } catch (err) {
        onError(err instanceof Error ? err.message : String(err));
      } finally {
        if (append) setCLoadingMore(false);
        else setCLoading(false);
      }
    },
    [query, activeTag, activeBaseFilter, cType, cSort, cPeriod, cNsfw, onError],
  );

  const fetchHf = useCallback(
    async (opts: { append?: boolean; cursor?: string | null; queryOverride?: string } = {}) => {
      const append = Boolean(opts.append);
      if (append) setHfLoadingMore(true);
      else setHfLoading(true);
      try {
        const qVal = opts.queryOverride !== undefined ? opts.queryOverride : query;
        const baseTerm =
          baseKey === "all"
            ? undefined
            : baseKey === "krea2"
              ? "krea"
              : baseKey === "minimax-h3"
                ? "minimax h3"
                : baseKey === "ideogram-4.6"
                  ? "ideogram"
                  : baseKey === "qwen-image-2.1"
                    ? "qwen"
                    : baseKey === "flux3"
                      ? "flux"
                      : baseKey;
        const res = await api.searchHf({
          query: qVal.trim() || undefined,
          baseModel: baseTerm,
          sort: hfSort,
          limit: 24,
          cursor: append && opts.cursor ? opts.cursor : undefined,
        });
        setHfItems((prev) => {
          if (!append) return res.items;
          const seen = new Set(prev.map((m) => m.id));
          return [...prev, ...res.items.filter((m) => !seen.has(m.id))];
        });
        setHfCursor(res.metadata?.nextCursor ?? null);
      } catch (err) {
        onError(err instanceof Error ? err.message : String(err));
      } finally {
        if (append) setHfLoadingMore(false);
        else setHfLoading(false);
      }
    },
    [query, baseKey, hfSort, onError],
  );

  useEffect(() => {
    if (sourceFilter === "all" || sourceFilter === "civitai") {
      void fetchCivitai({ append: false });
    }
    if (sourceFilter === "hf") {
      void fetchHf({ append: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceFilter, baseKey, cSort, cPeriod, cType, cNsfw, activeTag, hfSort]);

  const updatesCount = useMemo(
    () => activeLocalList.filter((i) => i.updateAvailable && (!i.catalogHidden || showTechnical)).length,
    [activeLocalList, showTechnical],
  );

  const visibleLocalTotal = useMemo(
    () => activeLocalList.filter((i) => showTechnical || (!i.catalogHidden && i.category !== "technical")).length,
    [activeLocalList, showTechnical],
  );

  const filteredLocal = useMemo(() => {
    if (sourceFilter === "civitai" || sourceFilter === "hf" || sourceFilter === "favorites") return [];
    const q = query.trim().toLowerCase();
    const tagQ = activeTag.trim().toLowerCase();
    return activeLocalList.filter((item) => {
      if (!showTechnical && (item.catalogHidden || item.category === "technical")) return false;
      if (sourceFilter === "updates" && !item.updateAvailable) return false;
      if (categoryFilter !== "all" && item.category !== categoryFilter) return false;
      if (baseKey !== "all") {
        const fam = (item.baseFamily ?? "misc").toLowerCase();
        const bm = (item.baseModel ?? "").toLowerCase();
        const matchesFamily = activeBaseFilter.localFamily
          ? fam === activeBaseFilter.localFamily
          : activeBaseFilter.apiValues.some((v) => bm.includes(v.toLowerCase()));
        if (!matchesFamily) return false;
      }
      if (tagQ) {
        const tags = (item.tags ?? []).map((t) => t.toLowerCase());
        if (!tags.some((t) => t.includes(tagQ))) return false;
      }
      if (!q) return true;
      const hay = `${item.name} ${item.label ?? ""} ${item.creator ?? ""} ${(item.trainedWords ?? []).join(" ")} ${(item.tags ?? []).join(" ")}`.toLowerCase();
      return hay.includes(q);
    });
  }, [activeLocalList, sourceFilter, showTechnical, categoryFilter, baseKey, activeBaseFilter, activeTag, query]);

  const filteredRemote = useMemo(() => {
    if (sourceFilter === "local" || sourceFilter === "updates" || sourceFilter === "favorites") return [];
    return cItems.filter((model) => {
      if (categoryFilter !== "all" && inferCategoryFromCivitaiTags(model.tags) !== categoryFilter) {
        return false;
      }
      return true;
    });
  }, [cItems, sourceFilter, categoryFilter]);

  const filteredFavorites = useMemo(() => {
    const q = query.trim().toLowerCase();
    return favorites.filter((fav) => {
      if (categoryFilter !== "all" && fav.category && fav.category !== categoryFilter) return false;
      if (baseKey !== "all") {
        const fam = (fav.baseFamily ?? "").toLowerCase();
        const bm = (fav.baseModel ?? "").toLowerCase();
        const matchesFamily = activeBaseFilter.localFamily
          ? fam === activeBaseFilter.localFamily
          : activeBaseFilter.apiValues.some((v) => bm.includes(v.toLowerCase()));
        if (!matchesFamily) return false;
      }
      if (!q) return true;
      const hay = `${fav.label} ${fav.creator ?? ""} ${fav.hfRepo ?? ""} ${(fav.trainedWords ?? []).join(" ")}`.toLowerCase();
      return hay.includes(q);
    });
  }, [favorites, categoryFilter, baseKey, activeBaseFilter, query]);

  const handleCheckAllUpdates = async () => {
    setBusyUpdates(true);
    try {
      await api.checkLoraUpdates({ includeTechnical: showTechnical });
      await refreshAllLocal();
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyUpdates(false);
    }
  };

  const handleStartDownload = async (payload: {
    modelId?: number;
    versionId?: number;
    fileName: string;
    downloadUrl: string;
    baseFamily?: string;
    category?: LoraCategory;
    replaceRelativeName?: string;
    previewUrl?: string | null;
    metadata?: Record<string, unknown>;
  }) => {
    try {
      await api.startCivitaiDownload(payload);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  };

  const visibleDownloads = useMemo(
    () =>
      downloads.filter(
        (d) =>
          (d.status === "downloading" || d.status === "failed") &&
          !dismissedDlIds.has(d.id),
      ),
    [downloads, dismissedDlIds],
  );

  const hasAuthFailure = visibleDownloads.some(
    (d) => d.status === "failed" && /401|403|login|api key/i.test(d.error ?? ""),
  );

  const renderLocalCard = (item: LoraItem) => {
    const famLabel = FAMILY_LABELS[item.baseFamily ?? "misc"] ?? item.baseModel ?? "LoRA";
    const catLabel = CATEGORY_LABELS[item.category ?? "style"];
    const downloadsN = item.downloads ?? 0;
    const likesN = item.thumbsUpCount ?? 0;
    const commentsN = item.commentCount ?? 0;
    return (
      <article
        key={`local:${item.name}`}
        className="editorial-card grid-card lora-card"
        onClick={() => setSelection({ kind: "local", item })}
      >
        {item.previewUrl ? (
          <img
            src={item.previewUrl}
            alt={item.label ?? item.name}
            className="editorial-bg"
            loading="lazy"
          />
        ) : (
          <div className="lora-card-empty">
            <Layers size={28} />
          </div>
        )}
        <div className="editorial-scrim" />
        <div className="lora-badges">
          <span className="lora-pill is-local">Local</span>
          {item.source === "huggingface" && <span className="lora-pill is-hf">HF</span>}
          {item.updateAvailable && (
            <span className="lora-pill is-update" title={`Nova versão: ${item.latestVersionName ?? ""}`}>
              Atualização
            </span>
          )}
          {!item.modelId && !item.hfRepo && item.source !== "civitai" && item.source !== "huggingface" && (
            <span className="lora-pill is-manual">Sem ID</span>
          )}
          {item.catalogHidden && <span className="lora-pill is-tech">Técnico</span>}
        </div>
        <button
          type="button"
          className={`lora-fav-btn ${favoriteById.has(localFavId(item)) ? "active" : ""}`}
          title={favoriteById.has(localFavId(item)) ? "Remover dos favoritos" : "Favoritar LoRA"}
          aria-label={favoriteById.has(localFavId(item)) ? "Remover dos favoritos" : "Favoritar LoRA"}
          onClick={(e) => {
            e.stopPropagation();
            void toggleFavorite(localFavId(item), {
              source: item.modelId ? "civitai" : item.hfRepo ? "huggingface" : "local",
              modelId: item.modelId ?? null,
              versionId: item.versionId ?? null,
              hfRepo: item.hfRepo ?? null,
              hfFilename: item.hfFilename ?? null,
              localName: item.name,
              label: item.label ?? item.fileName ?? item.name,
              baseModel: item.baseModel ?? null,
              baseFamily: item.baseFamily ?? null,
              category: item.category ?? null,
              creator: item.creator ?? null,
              description: item.description ?? null,
              trainedWords: item.trainedWords ?? [],
              recommendedWeight: item.recommendedWeight ?? null,
              previewUrl: item.sampleUrls?.[0] ?? item.previewUrl ?? null,
              sourceUrl: item.civitaiUrl ?? item.hfUrl ?? null,
              downloadUrl: item.latestDownloadUrl ?? null,
              fileName: item.fileName ?? null,
              fileSizeBytes: item.fileSizeBytes ?? null,
              notes: item.notes ?? null,
            });
          }}
        >
          <Heart size={13} fill={favoriteById.has(localFavId(item)) ? "currentColor" : "none"} />
        </button>
        <div className="editorial-body">
          <div className="editorial-kicker">
            {famLabel} · {catLabel}
            {item.creator ? ` · @${item.creator}` : ""}
          </div>
          <h2 className="editorial-title">{item.label ?? item.fileName ?? item.name}</h2>
          {item.description ? (
            <p className="editorial-desc">{stripHtmlPlain(item.description).slice(0, 110)}</p>
          ) : null}
          {downloadsN > 0 || likesN > 0 || commentsN > 0 ? (
            <div className="civitai-stats">
              {downloadsN > 0 && (
                <span>
                  <Download size={11} /> {formatCompactNumber(downloadsN)}
                </span>
              )}
              {likesN > 0 && (
                <span>
                  <ThumbsUp size={11} /> {formatCompactNumber(likesN)}
                </span>
              )}
              {commentsN > 0 && (
                <span>
                  <MessageSquare size={11} /> {formatCompactNumber(commentsN)}
                </span>
              )}
            </div>
          ) : null}
        </div>
      </article>
    );
  };

  const renderRemoteCard = (model: CivitaiModel) => {
    const localMatch = localByModelId.get(model.id);
    const famLabel = model.baseModel || "LoRA";
    return (
      <article
        key={`civitai:${model.id}`}
        className="editorial-card grid-card lora-card"
        onClick={() => setSelection({ kind: "civitai", model, localMatch })}
      >
        {model.previewUrl ? (
          <img
            src={civitaiThumbUrl(model.previewUrl, 450) ?? model.previewUrl}
            alt={model.name}
            className="editorial-bg"
          />
        ) : (
          <div className="lora-card-empty">
            <Globe size={28} />
          </div>
        )}
        <div className="editorial-scrim" />
        <div className="lora-badges">
          {localMatch ? (
            localMatch.updateAvailable ? (
              <span className="lora-pill is-update">Atualização</span>
            ) : (
              <span className="lora-pill is-installed">Instalado</span>
            )
          ) : (
            <span className="lora-pill">{model.type || "LORA"}</span>
          )}
        </div>
        <button
          type="button"
          className={`lora-fav-btn ${favoriteById.has(`civitai:${model.id}`) ? "active" : ""}`}
          title={favoriteById.has(`civitai:${model.id}`) ? "Remover dos favoritos" : "Favoritar LoRA"}
          aria-label={favoriteById.has(`civitai:${model.id}`) ? "Remover dos favoritos" : "Favoritar LoRA"}
          onClick={(e) => {
            e.stopPropagation();
            const firstVer = model.versions[0];
            void toggleFavorite(`civitai:${model.id}`, {
              source: "civitai",
              modelId: model.id,
              versionId: firstVer?.id ?? null,
              localName: localMatch?.name ?? null,
              label: model.name,
              baseModel: model.baseModel || null,
              baseFamily: localMatch?.baseFamily ?? null,
              category: localMatch?.category ?? inferCategoryFromCivitaiTags(model.tags),
              creator: model.creator || null,
              description: model.description || null,
              trainedWords: firstVer?.trainedWords ?? [],
              recommendedWeight: localMatch?.recommendedWeight ?? null,
              previewUrl: model.previewUrl ?? null,
              sourceUrl: `https://civitai.com/models/${model.id}`,
              downloadUrl: firstVer?.downloadUrl ?? null,
              fileName: firstVer?.fileName ?? null,
              fileSizeBytes: firstVer?.fileSizeKB ? firstVer.fileSizeKB * 1024 : null,
            });
          }}
        >
          <Heart size={13} fill={favoriteById.has(`civitai:${model.id}`) ? "currentColor" : "none"} />
        </button>
        <div className="editorial-body">
          <div className="editorial-kicker">
            {famLabel}
            {model.creator ? ` · @${model.creator}` : ""}
          </div>
          <h2 className="editorial-title">{model.name}</h2>
          {model.description ? (
            <p className="editorial-desc">{stripHtmlPlain(model.description).slice(0, 110)}</p>
          ) : null}
          <div className="civitai-stats">
            <span>
              <Download size={11} /> {formatCompactNumber(model.downloads)}
            </span>
            <span>
              <ThumbsUp size={11} /> {formatCompactNumber(model.thumbsUpCount)}
            </span>
            {model.commentCount > 0 && (
              <span>
                <MessageSquare size={11} /> {formatCompactNumber(model.commentCount)}
              </span>
            )}
          </div>
        </div>
      </article>
    );
  };

  const renderHfCard = (repo: HfModelSummary) => {
    const localMatch = localByHfRepo.get(repo.id.toLowerCase());
    return (
      <article
        key={`hf:${repo.id}`}
        className="editorial-card grid-card lora-card"
        onClick={() => setSelectedHfRepo(repo)}
      >
        {repo.previewUrl ? (
          <img src={repo.previewUrl} alt={repo.id} className="editorial-bg" loading="lazy" />
        ) : (
          <div className="lora-card-empty">
            <Layers size={28} />
          </div>
        )}
        <div className="editorial-scrim" />
        <div className="lora-badges">
          {localMatch ? (
            localMatch.updateAvailable ? (
              <span className="lora-pill is-update">Atualização</span>
            ) : (
              <span className="lora-pill is-installed">Instalado</span>
            )
          ) : (
            <span className="lora-pill is-hf">HF</span>
          )}
          {repo.gated && (
            <span className="lora-pill is-manual">
              <Lock size={9} />
            </span>
          )}
        </div>
        <button
          type="button"
          className={`lora-fav-btn ${favoriteById.has(`hf:${repo.id.toLowerCase()}`) ? "active" : ""}`}
          title={favoriteById.has(`hf:${repo.id.toLowerCase()}`) ? "Remover dos favoritos" : "Favoritar LoRA"}
          aria-label={favoriteById.has(`hf:${repo.id.toLowerCase()}`) ? "Remover dos favoritos" : "Favoritar LoRA"}
          onClick={(e) => {
            e.stopPropagation();
            void toggleFavorite(`hf:${repo.id.toLowerCase()}`, {
              source: "huggingface",
              hfRepo: repo.id,
              localName: localMatch?.name ?? null,
              label: repo.id.split("/")[1] || repo.id,
              baseModel: repo.baseModel || null,
              baseFamily: localMatch?.baseFamily ?? null,
              category: localMatch?.category ?? "style",
              creator: repo.author || null,
              previewUrl: repo.previewUrl ?? null,
              sourceUrl: `https://huggingface.co/${repo.id}`,
            });
          }}
        >
          <Heart size={13} fill={favoriteById.has(`hf:${repo.id.toLowerCase()}`) ? "currentColor" : "none"} />
        </button>
        <div className="editorial-body">
          <div className="editorial-kicker">
            {repo.baseModel || "Hugging Face"} · @{repo.author}
          </div>
          <h2 className="editorial-title">{repo.id.split("/")[1] || repo.id}</h2>
          <p className="editorial-desc">
            {repo.safetensorsCount} arquivo{repo.safetensorsCount === 1 ? "" : "s"} safetensors
          </p>
          <div className="civitai-stats">
            <span>
              <Download size={11} /> {formatCompactNumber(repo.downloads)}
            </span>
            <span>
              <Heart size={11} /> {formatCompactNumber(repo.likes)}
            </span>
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className="editorial-page lora-page">
      <div className="lora-toolbar">
        <div className="lora-toolbar-top">
          <div className="lora-seg-group">
            <button
              type="button"
              className={`pill ${sourceFilter === "all" ? "active" : ""}`}
              onClick={() => setSourceFilter("all")}
            >
              <Layers size={13} />
              <span>Todos</span>
            </button>
            <button
              type="button"
              className={`pill ${sourceFilter === "local" ? "active" : ""}`}
              onClick={() => setSourceFilter("local")}
            >
              <span>Locais ({visibleLocalTotal})</span>
            </button>
            <button
              type="button"
              className={`pill ${sourceFilter === "favorites" ? "active" : ""}`}
              onClick={() => setSourceFilter("favorites")}
            >
              <Heart size={12} fill={sourceFilter === "favorites" ? "currentColor" : "none"} />
              <span>Favoritos ({favorites.length})</span>
            </button>
            <button
              type="button"
              className={`pill ${sourceFilter === "civitai" ? "active" : ""}`}
              onClick={() => setSourceFilter("civitai")}
            >
              <Globe size={13} />
              <span>CivitAI</span>
            </button>
            <button
              type="button"
              className={`pill ${sourceFilter === "hf" ? "active" : ""}`}
              onClick={() => setSourceFilter("hf")}
            >
              <span>Hugging Face</span>
            </button>
            {updatesCount > 0 && (
              <button
                type="button"
                className={`pill lora-upd-tab ${sourceFilter === "updates" ? "active" : ""}`}
                onClick={() => setSourceFilter("updates")}
              >
                <ArrowUpCircle size={13} />
                <span>Updates ({updatesCount})</span>
              </button>
            )}
          </div>

          <form
            className="search-inline lora-search"
            onSubmit={(e) => {
              e.preventDefault();
              if (sourceFilter === "all" || sourceFilter === "civitai") {
                void fetchCivitai({ append: false });
              } else if (sourceFilter === "hf") {
                void fetchHf({ append: false });
              }
            }}
          >
            <Search size={14} />
            <input
              placeholder={sourceFilter === "hf" ? "Buscar repo no Hugging Face…" : "Buscar estilo, trigger, @autor…"}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                className="lora-clear-q"
                aria-label="Limpar busca"
                onClick={() => {
                  setQuery("");
                  if (sourceFilter === "all" || sourceFilter === "civitai") {
                    void fetchCivitai({ append: false, queryOverride: "" });
                  } else if (sourceFilter === "hf") {
                    void fetchHf({ append: false, queryOverride: "" });
                  }
                }}
              >
                <X size={12} />
              </button>
            )}
          </form>

          <div className="lora-toolbar-actions">
            <button
              type="button"
              className={`icon-chip ${showTechnical ? "active" : ""}`}
              onClick={() => void loadTechnicalIfNeeded(!showTechnical)}
              title={showTechnical ? "Ocultar LoRAs técnicos" : "Mostrar LoRAs técnicos internos"}
              aria-label="Alternar LoRAs técnicos"
            >
              <EyeOff size={14} />
            </button>

            <button
              type="button"
              className="icon-chip"
              onClick={() => void handleCheckAllUpdates()}
              disabled={busyUpdates}
              title="Verificar atualizações no CivitAI"
              aria-label="Verificar atualizações"
            >
              <RefreshCw size={14} className={busyUpdates ? "spin" : ""} />
            </button>
          </div>
        </div>

        <div className="lora-filters-row">
          <select
            className="select-pill"
            value={baseKey}
            aria-label="Modelo base"
            onChange={(e) => setBaseKey(e.target.value)}
          >
            {CIVITAI_BASE_FILTERS.map((b) => (
              <option key={b.key} value={b.key}>
                {b.label}
              </option>
            ))}
          </select>

          <select
            className="select-pill"
            value={categoryFilter}
            aria-label="Categoria"
            onChange={(e) => setCategoryFilter(e.target.value as CategoryFilter)}
          >
            <option value="all">Categoria: Todas</option>
            <option value="style">Estilos</option>
            <option value="concept">Conceitos</option>
            <option value="utility">Utilitários</option>
            <option value="motion">Movimento</option>
            {showTechnical && <option value="technical">Técnicos</option>}
          </select>

          {(sourceFilter === "all" || sourceFilter === "civitai") && (
            <>
              <select
                className="select-pill"
                value={cType}
                aria-label="Tipo"
                onChange={(e) => setCType(e.target.value)}
              >
                <option value="all">Tipo: Todos</option>
                {CIVITAI_MODEL_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>

              <select
                className="select-pill"
                value={cSort}
                aria-label="Ordenar por"
                onChange={(e) => setCSort(e.target.value)}
              >
                {CIVITAI_SORTS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>

              <select
                className="select-pill"
                value={cPeriod}
                aria-label="Período"
                onChange={(e) => setCPeriod(e.target.value)}
              >
                {CIVITAI_PERIODS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>

              <button
                type="button"
                className={`pill ${cNsfw ? "active" : ""}`}
                onClick={() => setCNsfw((v) => !v)}
              >
                {cNsfw ? "NSFW" : "SFW"}
              </button>
            </>
          )}
          {sourceFilter === "hf" && (
            <select
              className="select-pill"
              value={hfSort}
              aria-label="Ordenar Hugging Face"
              onChange={(e) => setHfSort(e.target.value)}
            >
              <option value="downloads">Mais baixados</option>
              <option value="likes">Mais curtidos</option>
              <option value="lastModified">Atualizados</option>
              <option value="trendingScore">Em alta</option>
            </select>
          )}
        </div>
      </div>

      {activeTag && (
        <div className="lora-active-tag">
          <span className="pill pill-sm active">
            #{activeTag}
            <button
              type="button"
              className="lora-clear-q"
              aria-label="Limpar tag"
              onClick={() => setActiveTag("")}
            >
              <X size={11} />
            </button>
          </span>
        </div>
      )}

      {visibleDownloads.length > 0 && (
        <div className={`dl-banner ${hasAuthFailure ? "is-error" : ""}`}>
          {visibleDownloads.map((dl) => (
            <div className="dl-row" key={dl.id}>
              {dl.status === "failed" && <AlertTriangle size={14} className="dl-err-ic" />}
              <span className="dl-name">{dl.fileName}</span>
              {dl.status === "downloading" ? (
                <span className="field-val">{Math.round(dl.progress * 100)}%</span>
              ) : (
                <span className="dl-err-msg">{dl.error || "Falha no download"}</span>
              )}
              <button
                type="button"
                className="icon-chip"
                onClick={() => {
                  if (dl.status === "downloading") {
                    api.cancelDownload(dl.id).catch(() => {});
                  } else {
                    setDismissedDlIds((prev) => new Set(prev).add(dl.id));
                  }
                }}
                title={dl.status === "downloading" ? "Cancelar" : "Dispensar"}
                aria-label={dl.status === "downloading" ? "Cancelar" : "Dispensar"}
              >
                <X size={12} />
              </button>
            </div>
          ))}
          {hasAuthFailure && onOpenSettings && (
            <button type="button" className="pill pill-sm active" onClick={onOpenSettings}>
              Abrir Configurações → Integrações
            </button>
          )}
        </div>
      )}

      {sourceFilter === "all" && (
        <>
          <section className="lora-grid-section">
            <div className="lora-section-bar">
              <h3>Descobrir no CivitAI</h3>
              <button type="button" className="lora-link-btn" onClick={() => setSourceFilter("civitai")}>
                Ver todos
              </button>
            </div>
            {cLoading ? (
              <div className="queue-sub">Consultando CivitAI…</div>
            ) : (
              <div className="editorial-grid">{filteredRemote.slice(0, 12).map(renderRemoteCard)}</div>
            )}
          </section>

          <section className="lora-grid-section">
            <div className="lora-section-bar">
              <h3>Instalados ({filteredLocal.length})</h3>
              <button type="button" className="lora-link-btn" onClick={() => setSourceFilter("local")}>
                Gerenciar locais
              </button>
            </div>
            {filteredLocal.length === 0 ? (
              <div className="queue-sub">Nenhum LoRA local corresponde aos filtros.</div>
            ) : (
              <div className="editorial-grid">{filteredLocal.map(renderLocalCard)}</div>
            )}
          </section>
        </>
      )}

      {(sourceFilter === "local" || sourceFilter === "updates") && (
        <section className="lora-grid-section">
          {filteredLocal.length === 0 ? (
            <div className="queue-sub">
              {sourceFilter === "updates"
                ? "Todos os LoRAs estão atualizados."
                : "Nenhum LoRA local encontrado com esses filtros."}
            </div>
          ) : (
            <div className="editorial-grid">{filteredLocal.map(renderLocalCard)}</div>
          )}
        </section>
      )}

      {sourceFilter === "favorites" && (
        <section className="lora-grid-section">
          {filteredFavorites.length === 0 ? (
            <div className="queue-sub">
              Nenhum LoRA favoritado ainda. Use o ícone de coração em qualquer LoRA local, do CivitAI ou Hugging Face para guardá-lo aqui — mesmo depois de remover do disco.
            </div>
          ) : (
            <div className="editorial-grid">
              {filteredFavorites.map((fav) => {
                const localMatch =
                  (fav.modelId ? localByModelId.get(fav.modelId) : undefined) ??
                  (fav.hfRepo ? localByHfRepo.get(fav.hfRepo.toLowerCase()) : undefined) ??
                  (fav.localName ? activeLocalList.find((l) => l.name === fav.localName) : undefined);
                const isInstalled = Boolean(localMatch);
                return (
                  <article
                    key={`fav:${fav.id}`}
                    className="editorial-card grid-card lora-card"
                    onClick={() => {
                      if (localMatch) {
                        setSelection({ kind: "local", item: localMatch });
                      } else if (fav.modelId) {
                        setSelection({
                          kind: "civitai",
                          model: {
                            id: fav.modelId,
                            name: fav.label,
                            type: "LORA",
                            creator: fav.creator ?? "",
                            description: fav.description ?? "",
                            downloads: 0,
                            thumbsUpCount: 0,
                            commentCount: 0,
                            nsfw: false,
                            tags: [],
                            baseModel: fav.baseModel ?? "",
                            previewUrl: fav.previewUrl ?? null,
                            versions: fav.downloadUrl
                              ? [
                                  {
                                    id: fav.versionId ?? fav.modelId,
                                    name: "Favorito",
                                    baseModel: fav.baseModel ?? "",
                                    trainedWords: fav.trainedWords ?? [],
                                    fileSizeKB: fav.fileSizeBytes ? Math.round(fav.fileSizeBytes / 1024) : 0,
                                    fileName: fav.fileName ?? `${fav.modelId}.safetensors`,
                                    downloadUrl: fav.downloadUrl,
                                    images: fav.previewUrl ? [{ url: fav.previewUrl, type: "image" }] : [],
                                  },
                                ]
                              : [],
                          },
                        });
                      } else if (fav.hfRepo) {
                        setSelectedHfRepo({
                          id: fav.hfRepo,
                          author: fav.creator ?? fav.hfRepo.split("/")[0] ?? "",
                          downloads: 0,
                          likes: 0,
                          gated: false,
                          lastModified: fav.createdAt,
                          tags: [],
                          baseModel: fav.baseModel ?? "",
                          safetensorsCount: 1,
                          previewUrl: fav.previewUrl ?? null,
                        });
                      }
                    }}
                  >
                    {fav.previewUrl ? (
                      <img src={fav.previewUrl} alt={fav.label} className="editorial-bg" loading="lazy" />
                    ) : (
                      <div className="lora-card-empty">
                        <Layers size={28} />
                      </div>
                    )}
                    <div className="editorial-scrim" />
                    <div className="lora-badges">
                      {isInstalled ? (
                        <span className="lora-pill is-local">Baixado</span>
                      ) : (
                        <span className="lora-pill is-manual">Na nuvem</span>
                      )}
                      {fav.source === "huggingface" && <span className="lora-pill is-hf">HF</span>}
                    </div>
                    <button
                      type="button"
                      className="lora-fav-btn active"
                      title="Remover dos favoritos"
                      aria-label="Remover dos favoritos"
                      onClick={(e) => {
                        e.stopPropagation();
                        void toggleFavorite(fav.id, { label: fav.label });
                      }}
                    >
                      <Heart size={13} fill="currentColor" />
                    </button>
                    <div className="editorial-body">
                      <div className="editorial-kicker">
                        {FAMILY_LABELS[fav.baseFamily ?? ""] ?? fav.baseModel ?? "LoRA"}
                        {fav.creator ? ` · @${fav.creator}` : ""}
                      </div>
                      <h2 className="editorial-title">{fav.label}</h2>
                      {fav.description ? (
                        <p className="editorial-desc">{stripHtmlPlain(fav.description).slice(0, 110)}</p>
                      ) : null}
                      {!isInstalled && fav.downloadUrl && (
                        <div className="civitai-stats">
                          <button
                            type="button"
                            className="pill pill-sm active"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleStartDownload({
                                modelId: fav.modelId ?? undefined,
                                versionId: fav.versionId ?? undefined,
                                fileName: fav.fileName ?? `${fav.label.replace(/[^a-zA-Z0-9._-]+/g, "_")}.safetensors`,
                                downloadUrl: fav.downloadUrl!,
                                baseFamily: fav.baseFamily ?? "krea2",
                                category: fav.category ?? "style",
                                previewUrl: fav.previewUrl,
                                metadata: {
                                  model_name: fav.label,
                                  base_model: fav.baseModel ?? "",
                                  base_family: fav.baseFamily ?? "krea2",
                                  category: fav.category ?? "style",
                                  trained_words: fav.trainedWords ?? [],
                                  recommended_weight: fav.recommendedWeight ?? null,
                                  notes: fav.notes ?? "",
                                  source: fav.source === "huggingface" ? "huggingface" : "civitai",
                                },
                              });
                            }}
                          >
                            <Download size={11} />
                            <span>Baixar novamente</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {sourceFilter === "civitai" && (
        <section className="lora-grid-section">
          {cLoading ? (
            <div className="queue-sub">Consultando CivitAI…</div>
          ) : filteredRemote.length === 0 ? (
            <div className="queue-sub">Nenhum modelo encontrado no CivitAI para estes filtros.</div>
          ) : (
            <>
              <div className="editorial-grid">{filteredRemote.map(renderRemoteCard)}</div>
              {cCursor && (
                <div className="lora-load-more">
                  <button
                    type="button"
                    className="pill"
                    disabled={cLoadingMore}
                    onClick={() => void fetchCivitai({ append: true, cursor: cCursor })}
                  >
                    {cLoadingMore ? "Carregando…" : "Carregar mais do CivitAI"}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {sourceFilter === "hf" && (
        <section className="lora-grid-section">
          {hfLoading ? (
            <div className="queue-sub">Consultando Hugging Face…</div>
          ) : hfItems.length === 0 ? (
            <div className="queue-sub">Nenhum repositório LoRA encontrado no Hugging Face.</div>
          ) : (
            <>
              <div className="editorial-grid">{hfItems.map(renderHfCard)}</div>
              {hfCursor && (
                <div className="lora-load-more">
                  <button
                    type="button"
                    className="pill"
                    disabled={hfLoadingMore}
                    onClick={() => void fetchHf({ append: true, cursor: hfCursor })}
                  >
                    {hfLoadingMore ? "Carregando…" : "Carregar mais do Hugging Face"}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {selectedHfRepo && (
        <HfDetailModal
          repo={selectedHfRepo}
          localMatch={localByHfRepo.get(selectedHfRepo.id.toLowerCase())}
          isFavorite={favoriteById.has(`hf:${selectedHfRepo.id.toLowerCase()}`)}
          onToggleFavorite={(payload) => void toggleFavorite(`hf:${selectedHfRepo.id.toLowerCase()}`, payload)}
          onClose={() => setSelectedHfRepo(null)}
          onError={onError}
          onStartDownload={handleStartDownload}
        />
      )}

      {selection && (
        <LoraDetailModal
          selection={selection}
          isFavorite={favoriteById.has(
            selection.kind === "local"
              ? localFavId(selection.item)
              : `civitai:${selection.model.id}`,
          )}
          onToggleFavorite={(payload) =>
            void toggleFavorite(
              selection.kind === "local"
                ? localFavId(selection.item)
                : `civitai:${selection.model.id}`,
              payload,
            )
          }
          onClose={() => setSelection(null)}
          onTagClick={(tag) => {
            setActiveTag(tag);
            setSourceFilter("civitai");
          }}
          onRefreshLocal={refreshAllLocal}
          onError={onError}
          onStartDownload={handleStartDownload}
        />
      )}
    </div>
  );
}
