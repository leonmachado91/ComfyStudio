import {
  ArrowUpCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Fingerprint,
  Heart,
  Info,
  Maximize2,
  MessageSquare,
  Pencil,
  RefreshCw,
  ThumbsUp,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import type { CivitaiModel, LoraCategory, LoraFavorite, LoraItem, LoraSampleMedia } from "../types";
import {
  CATEGORIES_LIST,
  CATEGORY_LABELS,
  FAMILIES_LIST,
  FAMILY_LABELS,
  civitaiThumbUrl,
  formatCompactNumber,
  formatFileSize,
  inferCategoryFromCivitaiTags,
  inferFamilyFromCivitaiBase,
  sanitizeRichHtml,
  stripHtmlPlain,
} from "./loraUtils";

export type LoraModalSelection =
  | { kind: "local"; item: LoraItem }
  | { kind: "civitai"; model: CivitaiModel; localMatch?: LoraItem };

interface LoraDetailModalProps {
  selection: LoraModalSelection;
  isFavorite?: boolean;
  onToggleFavorite?: (payload: Omit<Partial<LoraFavorite>, "createdAt"> & { label: string }) => void;
  onClose: () => void;
  onTagClick: (tag: string) => void;
  onRefreshLocal: (updatedItem?: LoraItem | null) => Promise<void>;
  onError: (msg: string) => void;
  onStartDownload: (payload: {
    modelId?: number;
    versionId?: number;
    fileName: string;
    downloadUrl: string;
    baseFamily?: string;
    category?: LoraCategory;
    replaceRelativeName?: string;
    previewUrl?: string | null;
    metadata?: Record<string, unknown>;
  }) => Promise<void>;
}

export function LoraDetailModal({
  selection,
  isFavorite = false,
  onToggleFavorite,
  onClose,
  onTagClick,
  onRefreshLocal,
  onError,
  onStartDownload,
}: LoraDetailModalProps) {
  const [detailModel, setDetailModel] = useState<CivitaiModel | null>(
    selection.kind === "civitai" ? selection.model : null,
  );
  const [detailLoading, setDetailLoading] = useState(false);
  const [selectedVersionIdx, setSelectedVersionIdx] = useState(0);
  const [mediaIdx, setMediaIdx] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [showMeta, setShowMeta] = useState(false);
  const [copiedWord, setCopiedWord] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [dlFamily, setDlFamily] = useState("krea2");
  const [dlCategory, setDlCategory] = useState<LoraCategory>("style");

  const [editingMode, setEditingMode] = useState(false);
  const [editLabel, setEditLabel] = useState("");
  const [editBaseModel, setEditBaseModel] = useState("");
  const [editFamily, setEditFamily] = useState("krea2");
  const [editCategory, setEditCategory] = useState<LoraCategory>("style");
  const [editHidden, setEditHidden] = useState(false);
  const [editWeight, setEditWeight] = useState("");
  const [editWords, setEditWords] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editCivitaiUrl, setEditCivitaiUrl] = useState("");
  const [editHfUrl, setEditHfUrl] = useState("");

  const modelId = selection.kind === "civitai" ? selection.model.id : selection.item.modelId ?? null;

  // Hydrate edit form and download defaults when selection changes
  useEffect(() => {
    setMediaIdx(0);
    setLightboxOpen(false);
    setShowMeta(false);
    setEditingMode(false);
    setSelectedVersionIdx(0);

    if (selection.kind === "local") {
      const it = selection.item;
      setEditLabel(it.label ?? it.fileName ?? it.name);
      setEditBaseModel(it.baseModel ?? "");
      setEditFamily(it.baseFamily ?? "krea2");
      setEditCategory(it.category ?? "style");
      setEditHidden(Boolean(it.catalogHidden));
      setEditWeight(it.recommendedWeight != null ? String(it.recommendedWeight) : "");
      setEditWords((it.trainedWords ?? []).join(", "));
      setEditDesc(stripHtmlPlain(it.description));
      setEditNotes(it.notes ?? "");
      setEditCivitaiUrl(it.civitaiUrl ?? "");
      setEditHfUrl(it.hfUrl ?? (it.hfRepo ? `https://huggingface.co/${it.hfRepo}` : ""));
      setDetailModel(null);
      setDlFamily(it.baseFamily ?? "krea2");
      setDlCategory(it.category ?? "style");
    } else {
      const m = selection.model;
      setDetailModel(m);
      setDlFamily(inferFamilyFromCivitaiBase(m.baseModel));
      setDlCategory(inferCategoryFromCivitaiTags(m.tags));
    }
  }, [selection]);

  // Fetch full live CivitAI model record (all versions, rich HTML, full media gallery)
  useEffect(() => {
    if (!modelId) return;
    let alive = true;
    setDetailLoading(true);
    api
      .civitaiModelDetail(modelId)
      .then((res) => {
        if (!alive) return;
        setDetailModel(res.model);
        if (selection.kind === "local" && selection.item.versionId) {
          const matchIdx = res.model.versions.findIndex((v) => v.id === selection.item.versionId);
          if (matchIdx >= 0) setSelectedVersionIdx(matchIdx);
        }
      })
      .catch(() => {
        // Keep cached sidecar/summary data if offline
      })
      .finally(() => {
        if (alive) setDetailLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [modelId, selection.kind, selection.kind === "local" ? selection.item.versionId : 0]);

  const activeVersion = useMemo(() => {
    if (!detailModel || detailModel.versions.length === 0) return null;
    return detailModel.versions[selectedVersionIdx] ?? detailModel.versions[0];
  }, [detailModel, selectedVersionIdx]);

  const gallery: LoraSampleMedia[] = useMemo(() => {
    const out: LoraSampleMedia[] = [];
    const seen = new Set<string>();
    const push = (m: LoraSampleMedia) => {
      if (!m.url || seen.has(m.url)) return;
      seen.add(m.url);
      out.push(m);
    };

    const remoteImgs = activeVersion?.images ?? [];
    if (remoteImgs.length > 0) {
      for (const sm of remoteImgs) push(sm);
      return out;
    }

    if (selection.kind === "local") {
      if (selection.item.previewUrl) {
        push({ url: selection.item.previewUrl, type: "image" });
      }
      for (const sm of selection.item.sampleMedia ?? []) push(sm);
      for (const u of selection.item.sampleUrls ?? []) {
        push({ url: u, type: /\.(mp4|webm)(\?|$)/i.test(u) ? "video" : "image" });
      }
    } else if (selection.model.previewUrl) {
      push({ url: selection.model.previewUrl, type: "image" });
    }
    return out;
  }, [selection, activeVersion]);

  const safeIdx = gallery.length > 0 ? Math.min(mediaIdx, gallery.length - 1) : 0;
  const currentMedia = gallery[safeIdx] ?? null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (lightboxOpen) setLightboxOpen(false);
        else onClose();
      } else if (e.key === "ArrowRight" && gallery.length > 1) {
        setMediaIdx((i) => (i + 1) % gallery.length);
      } else if (e.key === "ArrowLeft" && gallery.length > 1) {
        setMediaIdx((i) => (i - 1 + gallery.length) % gallery.length);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [gallery.length, lightboxOpen, onClose]);

  const title =
    selection.kind === "local"
      ? selection.item.label ?? selection.item.fileName ?? selection.item.name
      : detailModel?.name ?? selection.model.name;

  const creator =
    (selection.kind === "local" ? selection.item.creator : undefined) || detailModel?.creator;
  const downloads = detailModel?.downloads ?? (selection.kind === "local" ? selection.item.downloads : 0) ?? 0;
  const thumbsUp =
    detailModel?.thumbsUpCount ?? (selection.kind === "local" ? selection.item.thumbsUpCount : 0) ?? 0;
  const comments =
    detailModel?.commentCount ?? (selection.kind === "local" ? selection.item.commentCount : 0) ?? 0;
  const tags = (detailModel?.tags && detailModel.tags.length > 0
    ? detailModel.tags
    : selection.kind === "local"
      ? selection.item.tags ?? []
      : selection.model.tags) as string[];
  const triggers =
    activeVersion?.trainedWords && activeVersion.trainedWords.length > 0
      ? activeVersion.trainedWords
      : selection.kind === "local"
        ? selection.item.trainedWords ?? []
        : [];
  const rawHtml =
    activeVersion?.descriptionHtml ||
    detailModel?.descriptionHtml ||
    (selection.kind === "local" ? selection.item.descriptionHtml : "") ||
    "";
  const plainDesc =
    (selection.kind === "local" ? selection.item.description : detailModel?.description) || "";
  const sanitizedHtml = useMemo(() => (rawHtml ? sanitizeRichHtml(rawHtml) : ""), [rawHtml]);

  const copyTrigger = (word: string) => {
    navigator.clipboard?.writeText(word).catch(() => {});
    setCopiedWord(word);
    setTimeout(() => setCopiedWord((prev) => (prev === word ? null : prev)), 1400);
  };

  const handleSaveEdit = async () => {
    if (selection.kind !== "local") return;
    setBusyAction("save");
    try {
      const it = selection.item;
      let currentName = it.name;
      const familyChanged = (it.baseFamily ?? "misc") !== editFamily;
      const catChanged = (it.category ?? "style") !== editCategory;

      await api.updateLoraMeta({
        name: currentName,
        label: editLabel,
        description: editDesc,
        trainedWords: editWords
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        baseModel: editBaseModel,
        baseFamily: editFamily,
        category: editCategory,
        catalogHidden: editHidden,
        recommendedWeight: editWeight.trim() ? Number(editWeight) : null,
        notes: editNotes,
        civitaiUrl: editCivitaiUrl.trim() || null,
        hfUrl: editHfUrl.trim() || null,
      });

      let updated: LoraItem | null = null;
      if (familyChanged || catChanged) {
        const moved = await api.moveLora({
          name: currentName,
          baseFamily: editFamily,
          category: editCategory,
        });
        updated = moved.item;
      } else {
        const refreshed = await api.loras(true);
        updated = refreshed.loras.find((l) => l.name === currentName) ?? null;
      }
      setEditingMode(false);
      await onRefreshLocal(updated);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleIdentify = async () => {
    if (selection.kind !== "local") return;
    setBusyAction("identify");
    try {
      const res = await api.identifyLora(selection.item.name);
      if (!res.matched) {
        onError(
          "Hash não encontrado no CivitAI nem no Hugging Face — cole o link/repo do Hugging Face em Editar ou preencha manualmente.",
        );
      }
      await onRefreshLocal(res.item);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleCheckUpdate = async () => {
    if (selection.kind !== "local") return;
    setBusyAction("updates");
    try {
      const res = await api.checkLoraUpdates({
        name: selection.item.name,
        includeTechnical: true,
      });
      await onRefreshLocal(res.items[0] ?? selection.item);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleDelete = async () => {
    if (selection.kind !== "local") return;
    setBusyAction("delete");
    try {
      await api.deleteLora(selection.item.name);
      await onRefreshLocal(null);
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleInstallOrUpdateVersion = async () => {
    const model = detailModel ?? (selection.kind === "civitai" ? selection.model : null);
    if (activeVersion && activeVersion.downloadUrl && model) {
      const localMatch =
        selection.kind === "local" ? selection.item : selection.localMatch;
      const targetFamily = localMatch?.baseFamily ?? dlFamily;
      const targetCat = localMatch?.category ?? dlCategory;
      await onStartDownload({
        modelId: model.id,
        versionId: activeVersion.id,
        fileName: activeVersion.fileName || `${model.id}_${activeVersion.id}.safetensors`,
        downloadUrl: activeVersion.downloadUrl,
        baseFamily: targetFamily,
        category: targetCat,
        replaceRelativeName: localMatch?.name,
        previewUrl: activeVersion.images.find((i) => i.type !== "video")?.url ?? model.previewUrl,
        metadata: {
          model_name: localMatch?.label || model.name,
          base_model: activeVersion.baseModel || model.baseModel,
          base_family: targetFamily,
          category: targetCat,
          catalog_hidden: localMatch?.catalogHidden ?? targetCat === "technical",
          description: model.description,
          description_html: model.descriptionHtml,
          trained_words: activeVersion.trainedWords,
          recommended_weight: localMatch?.recommendedWeight ?? null,
          notes: localMatch?.notes ?? "",
          sample_urls: activeVersion.images.filter((i) => i.type !== "video").map((i) => i.url),
          sample_media: activeVersion.images,
          source: "civitai",
          civitai: {
            id: activeVersion.id,
            modelId: model.id,
            name: activeVersion.name,
            baseModel: activeVersion.baseModel,
            publishedAt: activeVersion.publishedAt ?? null,
            creator: model.creator,
            downloads: model.downloads,
            thumbsUpCount: model.thumbsUpCount,
            commentCount: model.commentCount,
            nsfw: model.nsfw,
            tags: model.tags,
            images: activeVersion.images,
            latestVersionId: model.versions[0]?.id ?? activeVersion.id,
            latestVersionName: model.versions[0]?.name ?? activeVersion.name,
            latestPublishedAt: model.versions[0]?.publishedAt ?? null,
            updateAvailable: false,
            url: `https://civitai.com/models/${model.id}?modelVersionId=${activeVersion.id}`,
          },
        },
      });
      return;
    }

    if (selection.kind === "local" && selection.item.latestDownloadUrl) {
      const it = selection.item;
      const dlUrl = it.latestDownloadUrl!;
      await onStartDownload({
        modelId: it.modelId ?? undefined,
        versionId: it.latestVersionId ?? undefined,
        fileName: it.latestFileName || it.fileName || `${it.label || "lora"}.safetensors`,
        downloadUrl: dlUrl,
        baseFamily: it.baseFamily ?? "krea2",
        category: it.category ?? "style",
        replaceRelativeName: it.name,
        previewUrl: it.sampleUrls?.[0] ?? null,
      });
    }
  };

  const handleLinkHf = async () => {
    if (selection.kind !== "local" || !editHfUrl.trim()) return;
    setBusyAction("link-hf");
    try {
      const res = await api.linkLoraHf({ name: selection.item.name, input: editHfUrl.trim() });
      await onRefreshLocal(res.item);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const localItem = selection.kind === "local" ? selection.item : selection.localMatch;
  const externalUrl =
    localItem?.civitaiUrl ||
    localItem?.hfUrl ||
    (modelId && activeVersion ? `https://civitai.com/models/${modelId}?modelVersionId=${activeVersion.id}` : null) ||
    (modelId ? `https://civitai.com/models/${modelId}` : null);
  const canInstallVersion = Boolean(
    activeVersion?.downloadUrl &&
      (!localItem || activeVersion.id !== localItem.versionId),
  );

  return createPortal(
    <>
      <div className="modal-backdrop lora-modal-backdrop" onClick={onClose}>
        <div
          className="lora-detail-modal surface"
          role="dialog"
          aria-modal="true"
          aria-label={title}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Left Stage: Large Interactive Media Gallery */}
          <div className="ldm-media">
            {currentMedia ? (
              <div className="ldm-stage">
                {currentMedia.type === "video" ? (
                  <video
                    key={currentMedia.url}
                    src={currentMedia.url}
                    controls
                    loop
                    autoPlay
                    muted
                    playsInline
                    className="ldm-main-media"
                  />
                ) : (
                  <img
                    src={currentMedia.url}
                    alt={title}
                    className="ldm-main-media is-zoomable"
                    onClick={() => setLightboxOpen(true)}
                  />
                )}

                {gallery.length > 1 && (
                  <>
                    <button
                      type="button"
                      className="ldm-nav prev"
                      aria-label="Imagem anterior"
                      onClick={() => setMediaIdx((i) => (i - 1 + gallery.length) % gallery.length)}
                    >
                      <ChevronLeft size={20} />
                    </button>
                    <button
                      type="button"
                      className="ldm-nav next"
                      aria-label="Próxima imagem"
                      onClick={() => setMediaIdx((i) => (i + 1) % gallery.length)}
                    >
                      <ChevronRight size={20} />
                    </button>
                  </>
                )}

                <div className="ldm-stage-bar">
                  <span className="lora-pill">
                    {safeIdx + 1} / {gallery.length}
                  </span>
                  <div style={{ display: "flex", gap: 6 }}>
                    {currentMedia.meta && Object.keys(currentMedia.meta).length > 0 && (
                      <button
                        type="button"
                        className={`icon-chip ${showMeta ? "active" : ""}`}
                        onClick={() => setShowMeta((v) => !v)}
                        title="Metadados de geração da imagem"
                        aria-label="Metadados da imagem"
                      >
                        <Info size={14} />
                      </button>
                    )}
                    {currentMedia.type !== "video" && (
                      <button
                        type="button"
                        className="icon-chip"
                        onClick={() => setLightboxOpen(true)}
                        title="Abrir imagem em tela cheia"
                        aria-label="Tela cheia"
                      >
                        <Maximize2 size={14} />
                      </button>
                    )}
                  </div>
                </div>

                {showMeta && currentMedia.meta && (
                  <div className="ldm-img-meta">
                    {typeof currentMedia.meta.prompt === "string" && (
                      <div>
                        <span className="meta-k">Prompt</span>
                        <p>{currentMedia.meta.prompt}</p>
                      </div>
                    )}
                    <div className="ldm-img-meta-row">
                      {currentMedia.meta.sampler != null && <span>Sampler: {String(currentMedia.meta.sampler)}</span>}
                      {currentMedia.meta.steps != null && <span>Steps: {String(currentMedia.meta.steps)}</span>}
                      {currentMedia.meta.cfgScale != null && <span>CFG: {String(currentMedia.meta.cfgScale)}</span>}
                      {currentMedia.meta.seed != null && <span>Seed: {String(currentMedia.meta.seed)}</span>}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="ldm-stage ldm-empty">
                <span>Sem preview disponível</span>
              </div>
            )}

            {gallery.length > 1 && (
              <div className="ldm-strip">
                {gallery.map((m, idx) => (
                  <button
                    key={m.url}
                    type="button"
                    className={`ldm-thumb ${idx === safeIdx ? "active" : ""}`}
                    onClick={() => setMediaIdx(idx)}
                    aria-label={`Ver mídia ${idx + 1}`}
                  >
                    {m.type === "video" ? (
                      <video src={`${m.url}#t=0.05`} muted preload="metadata" />
                    ) : (
                      <img src={civitaiThumbUrl(m.url, 240) ?? m.url} alt="" />
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Right Panel: Spacious CivitAI-style Details, Versions, Description & Actions */}
          <div className="ldm-info">
            <header className="ldm-head">
              <div className="ldm-head-text">
                <h2 className="ldm-title">{title}</h2>
                <div className="ldm-sub">
                  {creator && <span>@{creator}</span>}
                  {downloads > 0 && (
                    <span>
                      <Download size={12} /> {formatCompactNumber(downloads)}
                    </span>
                  )}
                  {thumbsUp > 0 && (
                    <span>
                      <ThumbsUp size={12} /> {formatCompactNumber(thumbsUp)}
                    </span>
                  )}
                  {comments > 0 && (
                    <span>
                      <MessageSquare size={12} /> {formatCompactNumber(comments)}
                    </span>
                  )}
                </div>
              </div>
              <div className="ldm-head-actions">
                {onToggleFavorite && (
                  <button
                    type="button"
                    className={`icon-chip ${isFavorite ? "active" : ""}`}
                    onClick={() => {
                      if (selection.kind === "local") {
                        const it = selection.item;
                        onToggleFavorite({
                          source: it.modelId ? "civitai" : it.hfRepo ? "huggingface" : "local",
                          modelId: it.modelId ?? null,
                          versionId: it.versionId ?? null,
                          hfRepo: it.hfRepo ?? null,
                          hfFilename: it.hfFilename ?? null,
                          localName: it.name,
                          label: it.label ?? it.fileName ?? it.name,
                          baseModel: it.baseModel ?? null,
                          baseFamily: it.baseFamily ?? null,
                          category: it.category ?? null,
                          creator: it.creator ?? null,
                          description: it.description ?? null,
                          trainedWords: it.trainedWords ?? [],
                          recommendedWeight: it.recommendedWeight ?? null,
                          previewUrl: it.sampleUrls?.[0] ?? activeVersion?.images?.[0]?.url ?? it.previewUrl ?? null,
                          sourceUrl: it.civitaiUrl ?? it.hfUrl ?? null,
                          downloadUrl: activeVersion?.downloadUrl ?? it.latestDownloadUrl ?? null,
                          fileName: activeVersion?.fileName ?? it.fileName ?? null,
                          fileSizeBytes: it.fileSizeBytes ?? null,
                          notes: it.notes ?? null,
                        });
                      } else {
                        const m = detailModel ?? selection.model;
                        const ver = activeVersion ?? m.versions[0];
                        onToggleFavorite({
                          source: "civitai",
                          modelId: m.id,
                          versionId: ver?.id ?? null,
                          localName: localItem?.name ?? null,
                          label: m.name,
                          baseModel: ver?.baseModel || m.baseModel || null,
                          baseFamily: localItem?.baseFamily ?? dlFamily,
                          category: localItem?.category ?? dlCategory,
                          creator: m.creator || null,
                          description: m.description || null,
                          trainedWords: ver?.trainedWords ?? [],
                          recommendedWeight: localItem?.recommendedWeight ?? null,
                          previewUrl: m.previewUrl ?? null,
                          sourceUrl: `https://civitai.com/models/${m.id}`,
                          downloadUrl: ver?.downloadUrl ?? null,
                          fileName: ver?.fileName ?? null,
                          fileSizeBytes: ver?.fileSizeKB ? ver.fileSizeKB * 1024 : null,
                        });
                      }
                    }}
                    title={isFavorite ? "Remover dos favoritos" : "Favoritar (mantém salvo mesmo se excluir do disco)"}
                    aria-label={isFavorite ? "Remover dos favoritos" : "Favoritar LoRA"}
                  >
                    <Heart size={14} fill={isFavorite ? "currentColor" : "none"} />
                  </button>
                )}
                {selection.kind === "local" && (
                  <>
                    <button
                      type="button"
                      className={`icon-chip ${editingMode ? "active" : ""}`}
                      onClick={() => setEditingMode((v) => !v)}
                      title="Editar metadados"
                      aria-label="Editar metadados"
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-chip"
                      onClick={() => void handleDelete()}
                      disabled={busyAction === "delete"}
                      title="Excluir LoRA"
                      aria-label="Excluir LoRA"
                    >
                      <Trash2 size={14} />
                    </button>
                  </>
                )}
                {externalUrl && (
                  <a
                    href={externalUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="icon-chip"
                    title="Abrir no CivitAI"
                    aria-label="Abrir no CivitAI"
                  >
                    <ExternalLink size={14} />
                  </a>
                )}
                <button type="button" className="icon-chip" onClick={onClose} aria-label="Fechar">
                  <X size={15} />
                </button>
              </div>
            </header>

            <div className="ldm-scroll">
              {!editingMode ? (
                <>
                  {/* Badges strip */}
                  <div className="lora-meta-strip">
                    {localItem && <span className="lora-pill is-local">Instalado</span>}
                    {localItem?.updateAvailable && <span className="lora-pill is-update">Atualização disponível</span>}
                    {localItem?.catalogHidden && <span className="lora-pill is-tech">Técnico (oculto)</span>}
                    <span className="pill pill-sm">
                      {activeVersion?.baseModel ||
                        (selection.kind === "local"
                          ? selection.item.baseModel || FAMILY_LABELS[selection.item.baseFamily ?? "misc"]
                          : selection.model.baseModel)}
                    </span>
                    {localItem?.category && (
                      <span className="pill pill-sm">{CATEGORY_LABELS[localItem.category]}</span>
                    )}
                    {detailModel?.type && <span className="pill pill-sm">{detailModel.type}</span>}
                    {localItem?.recommendedWeight != null && (
                      <span className="pill pill-sm">Peso {localItem.recommendedWeight.toFixed(2)}</span>
                    )}
                  </div>

                  {/* Version selector */}
                  {detailModel && detailModel.versions.length > 0 && (
                    <div className="ldm-section">
                      <div className="ldm-section-h">
                        <span className="meta-k">
                          Versões ({detailModel.versions.length})
                          {detailLoading ? " · carregando…" : ""}
                        </span>
                      </div>
                      <div className="ldm-versions">
                        {detailModel.versions.map((v, idx) => {
                          const isInstalledVer = localItem?.versionId === v.id;
                          return (
                            <button
                              key={v.id}
                              type="button"
                              className={`ldm-ver-pill ${idx === selectedVersionIdx ? "active" : ""}`}
                              onClick={() => {
                                setSelectedVersionIdx(idx);
                                setMediaIdx(0);
                              }}
                            >
                              <span>{v.name}</span>
                              <small>
                                {v.baseModel}
                                {v.fileSizeKB ? ` · ${formatFileSize(v.fileSizeKB, true)}` : ""}
                                {isInstalledVer ? " · atual" : ""}
                              </small>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Destination folder picker (when installing new remote model) */}
                  {!localItem && (
                    <div className="ldm-dest-grid">
                      <label className="field-row">
                        <span className="meta-k">Família</span>
                        <select className="text-input" value={dlFamily} onChange={(e) => setDlFamily(e.target.value)}>
                          {FAMILIES_LIST.map((f) => (
                            <option key={f.value} value={f.value}>
                              {f.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="field-row">
                        <span className="meta-k">Categoria</span>
                        <select
                          className="text-input"
                          value={dlCategory}
                          onChange={(e) => setDlCategory(e.target.value as LoraCategory)}
                        >
                          {CATEGORIES_LIST.map((c) => (
                            <option key={c.value} value={c.value}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  )}

                  {/* Trigger words */}
                  {triggers.length > 0 && (
                    <div className="ldm-section">
                      <span className="meta-k">Trigger words (clique para copiar)</span>
                      <div className="chip-list">
                        {triggers.map((w) => (
                          <button
                            key={w}
                            type="button"
                            className="pill pill-sm"
                            onClick={() => copyTrigger(w)}
                            title="Copiar trigger"
                          >
                            <span>{w}</span>
                            {copiedWord === w ? <Check size={11} /> : <Copy size={11} />}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Notes */}
                  {localItem?.notes && (
                    <div className="lora-notes-box">
                      <span className="meta-k">Notas pessoais</span>
                      <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--ink-bright)" }}>{localItem.notes}</p>
                    </div>
                  )}

                  {/* Rich HTML Description */}
                  <div className="ldm-section">
                    <span className="meta-k">Descrição</span>
                    {sanitizedHtml ? (
                      <div
                        className="ldm-richtext"
                        dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
                      />
                    ) : (
                      <p className="ldm-plaindesc">
                        {plainDesc || "Sem descrição disponível. Use Editar ou Identificar (CivitAI / Hugging Face) para preencher."}
                      </p>
                    )}
                  </div>

                  {/* Tags */}
                  {tags.length > 0 && (
                    <div className="ldm-section">
                      <span className="meta-k">Tags</span>
                      <div className="chip-list">
                        {tags.map((t) => (
                          <button
                            key={t}
                            type="button"
                            className="pill pill-sm"
                            onClick={() => {
                              onTagClick(t);
                              onClose();
                            }}
                          >
                            #{t}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Technical File Info */}
                  {localItem && (
                    <div className="ldm-file-meta">
                      <div>
                        <span className="meta-k">Arquivo:</span> {localItem.name}
                      </div>
                      {localItem.fileSizeBytes ? (
                        <div>
                          <span className="meta-k">Tamanho:</span> {formatFileSize(localItem.fileSizeBytes)}
                        </div>
                      ) : null}
                      {localItem.sha256 && (
                        <div style={{ fontFamily: "var(--font-mono)", fontSize: 10.5, opacity: 0.72 }}>
                          SHA-256: {localItem.sha256.slice(0, 16)}…
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <div className="lora-edit-form">
                  <label className="field-row">
                    <span className="meta-k">Nome</span>
                    <input className="text-input" value={editLabel} onChange={(e) => setEditLabel(e.target.value)} />
                  </label>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                    <label className="field-row">
                      <span className="meta-k">Família (pasta)</span>
                      <select className="text-input" value={editFamily} onChange={(e) => setEditFamily(e.target.value)}>
                        {FAMILIES_LIST.map((f) => (
                          <option key={f.value} value={f.value}>
                            {f.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field-row">
                      <span className="meta-k">Categoria</span>
                      <select
                        className="text-input"
                        value={editCategory}
                        onChange={(e) => {
                          const cat = e.target.value as LoraCategory;
                          setEditCategory(cat);
                          setEditHidden(cat === "technical");
                        }}
                      >
                        {CATEGORIES_LIST.map((c) => (
                          <option key={c.value} value={c.value}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 120px", gap: 10 }}>
                    <label className="field-row">
                      <span className="meta-k">Base model</span>
                      <input
                        className="text-input"
                        value={editBaseModel}
                        onChange={(e) => setEditBaseModel(e.target.value)}
                      />
                    </label>
                    <label className="field-row">
                      <span className="meta-k">Peso ideal</span>
                      <input
                        className="text-input"
                        type="number"
                        step="0.05"
                        min="-2"
                        max="2"
                        placeholder="0.80"
                        value={editWeight}
                        onChange={(e) => setEditWeight(e.target.value)}
                      />
                    </label>
                  </div>
                  <label className="field-row">
                    <span className="meta-k">Triggers (separados por vírgula)</span>
                    <input className="text-input" value={editWords} onChange={(e) => setEditWords(e.target.value)} />
                  </label>
                  <label className="field-row">
                    <span className="meta-k">URL CivitAI</span>
                    <input
                      className="text-input"
                      placeholder="https://civitai.com/models/..."
                      value={editCivitaiUrl}
                      onChange={(e) => setEditCivitaiUrl(e.target.value)}
                    />
                  </label>
                  <label className="field-row">
                    <span className="meta-k">Hugging Face (owner/repo ou URL)</span>
                    <div style={{ display: "flex", gap: 6 }}>
                      <input
                        className="text-input"
                        style={{ flex: 1 }}
                        placeholder="owner/repo ou https://huggingface.co/..."
                        value={editHfUrl}
                        onChange={(e) => setEditHfUrl(e.target.value)}
                      />
                      <button
                        type="button"
                        className="pill pill-sm"
                        disabled={!editHfUrl.trim() || busyAction === "link-hf"}
                        onClick={() => void handleLinkHf()}
                      >
                        {busyAction === "link-hf" ? "…" : "Puxar HF"}
                      </button>
                    </div>
                  </label>
                  <label className="field-row">
                    <span className="meta-k">Descrição</span>
                    <textarea className="text-input" rows={4} value={editDesc} onChange={(e) => setEditDesc(e.target.value)} />
                  </label>
                  <label className="field-row">
                    <span className="meta-k">Notas pessoais</span>
                    <textarea className="text-input" rows={2} value={editNotes} onChange={(e) => setEditNotes(e.target.value)} />
                  </label>
                  <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
                    <input
                      type="checkbox"
                      checked={editHidden}
                      onChange={(e) => setEditHidden(e.target.checked)}
                    />
                    <span>Ocultar do catálogo de criação</span>
                  </label>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button
                      type="button"
                      className="primary-btn"
                      style={{ flex: 1 }}
                      onClick={() => void handleSaveEdit()}
                      disabled={busyAction === "save"}
                    >
                      {busyAction === "save" ? "Salvando…" : "Salvar metadados"}
                    </button>
                    <button type="button" className="pill" onClick={() => setEditingMode(false)}>
                      Cancelar
                    </button>
                  </div>
                </div>
              )}
            </div>

            {!editingMode && (
              <footer className="ldm-foot">
                {(canInstallVersion || localItem?.updateAvailable) && (
                  <button
                    type="button"
                    className="primary-btn"
                    style={{ flex: 1 }}
                    onClick={() => void handleInstallOrUpdateVersion()}
                  >
                    {localItem ? <ArrowUpCircle size={15} /> : <Download size={15} />}
                    <span>
                      {localItem
                        ? `Baixar e substituir (${activeVersion?.name || localItem.latestVersionName || "nova"})`
                        : `Baixar para ${dlFamily}/${dlCategory}`}
                    </span>
                  </button>
                )}

                {selection.kind === "local" && (
                  <>
                    <button
                      type="button"
                      className="pill"
                      onClick={() => void handleIdentify()}
                      disabled={busyAction === "identify"}
                      title="Identificar por SHA-256 no CivitAI e Hugging Face"
                    >
                      <Fingerprint size={14} />
                      <span>{busyAction === "identify" ? "Buscando…" : "Identificar"}</span>
                    </button>
                    {(selection.item.modelId || selection.item.hfRepo) && (
                      <button
                        type="button"
                        className="icon-chip"
                        onClick={() => void handleCheckUpdate()}
                        disabled={busyAction === "updates"}
                        title="Verificar atualização"
                        aria-label="Verificar atualização"
                      >
                        <RefreshCw size={14} className={busyAction === "updates" ? "spin" : ""} />
                      </button>
                    )}
                  </>
                )}
              </footer>
            )}
          </div>
        </div>
      </div>

      {/* Fullscreen Image Lightbox */}
      {lightboxOpen && currentMedia && currentMedia.type !== "video" && (
        <div className="lora-lightbox" onClick={() => setLightboxOpen(false)}>
          <button
            type="button"
            className="icon-chip lora-lb-close"
            aria-label="Fechar visualização"
            onClick={() => setLightboxOpen(false)}
          >
            <X size={18} />
          </button>
          {gallery.length > 1 && (
            <>
              <button
                type="button"
                className="ldm-nav prev"
                aria-label="Anterior"
                onClick={(e) => {
                  e.stopPropagation();
                  setMediaIdx((i) => (i - 1 + gallery.length) % gallery.length);
                }}
              >
                <ChevronLeft size={24} />
              </button>
              <button
                type="button"
                className="ldm-nav next"
                aria-label="Próxima"
                onClick={(e) => {
                  e.stopPropagation();
                  setMediaIdx((i) => (i + 1) % gallery.length);
                }}
              >
                <ChevronRight size={24} />
              </button>
            </>
          )}
          <img
            src={currentMedia.url}
            alt={title}
            className="lora-lb-img"
            onClick={(e) => e.stopPropagation()}
          />
          <span className="lora-pill lora-lb-counter">
            {safeIdx + 1} / {gallery.length}
          </span>
        </div>
      )}
    </>,
    document.body,
  );
}
