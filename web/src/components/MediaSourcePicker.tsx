import {
  Check,
  Database,
  Eye,
  Film,
  FolderOpen,
  Heart,
  Image as ImageIcon,
  Images,
  Search,
  Trash2,
  Upload,
  Volume2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "../api";
import type { LatentCatalog, MediaRef, OutputArtifact, StudioApp, StudioLatentEntry } from "../types";
import { buildJustifiedRows } from "./justifiedLayout";
import { RefLightbox } from "./RefLightbox";
import { VideoThumb } from "./VideoThumb";

export type MediaPickerKind = "image" | "video" | "audio" | "any" | "latent";

interface MediaSourcePickerProps {
  kind: MediaPickerKind;
  inline?: boolean;
  title?: string;
  outputs: OutputArtifact[];
  preferredAppId?: string;
  appsById?: Record<string, StudioApp>;
  latentCatalog?: LatentCatalog;
  multiple?: boolean;
  maxSelection?: number;
  extraHeaderAction?: ReactNode;
  onUploadFile?: (file: File) => void;
  onPickOutput?: (output: OutputArtifact) => void;
  onPickOutputs?: (outputs: OutputArtifact[]) => void;
  onPickUpload?: (upload: MediaRef) => void;
  onPickUploads?: (uploads: MediaRef[]) => void;
  onToggleFavorite?: (output: OutputArtifact) => void;
  onDeleteOutput?: (output: OutputArtifact) => void;
  onPickLatentEntry?: (entry: StudioLatentEntry) => void;
  onPickComfyLatent?: (latentRef: string) => void;
  onClose?: () => void;
}

type SourceTab = "gallery" | "favorites" | "uploads" | "files";
type TypeFilter = "all" | "image" | "video" | "audio";

function ratioOf(w?: number, h?: number, fallback = 1): number {
  if (w && h && h > 0) return Math.max(0.45, Math.min(2.6, w / h));
  return fallback;
}

function uploadKindOf(u: MediaRef): "image" | "video" | "audio" {
  const mime = (u.mimeType ?? "").toLowerCase();
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "image";
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function MediaSourcePicker({
  kind,
  inline = false,
  title,
  outputs,
  preferredAppId,
  appsById,
  latentCatalog,
  multiple = false,
  maxSelection = 9,
  extraHeaderAction,
  onUploadFile,
  onPickOutput,
  onPickOutputs,
  onPickUpload,
  onPickUploads,
  onToggleFavorite,
  onDeleteOutput,
  onPickLatentEntry,
  onPickComfyLatent,
  onClose,
}: MediaSourcePickerProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(920);
  const [tab, setTab] = useState<SourceTab>("gallery");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [appFilter, setAppFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [uploads, setUploads] = useState<MediaRef[]>([]);
  const [loadingUploads, setLoadingUploads] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [previewItem, setPreviewItem] = useState<{ ref: MediaRef; label: string } | null>(null);
  const [confirmDeleteUploadId, setConfirmDeleteUploadId] = useState<string | null>(null);
  const [confirmDeleteOutputId, setConfirmDeleteOutputId] = useState<string | null>(null);
  const [selectedOutputs, setSelectedOutputs] = useState<string[]>([]);
  const [selectedUploads, setSelectedUploads] = useState<string[]>([]);

  const accept =
    kind === "image"
      ? "image/*"
      : kind === "video"
        ? "video/*"
        : kind === "audio"
          ? "audio/*"
          : "image/*,video/*,audio/*";
  const canUpload = kind !== "latent" && Boolean(onUploadFile);

  const fileMatchesKind = useCallback(
    (f: File) => {
      if (kind === "image") return f.type.startsWith("image/");
      if (kind === "video") return f.type.startsWith("video/");
      if (kind === "audio") return f.type.startsWith("audio/");
      if (kind === "any") {
        return f.type.startsWith("image/") || f.type.startsWith("video/") || f.type.startsWith("audio/");
      }
      return false;
    },
    [kind],
  );

  const fetchUploads = useCallback(() => {
    if (kind === "latent") return;
    let active = true;
    setLoadingUploads(true);
    api
      .uploads({ kind: kind === "any" ? undefined : kind, limit: 200 })
      .then((res) => {
        if (active) setUploads(res.uploads);
      })
      .catch(() => {
        if (active) setUploads([]);
      })
      .finally(() => {
        if (active) setLoadingUploads(false);
      });
    return () => {
      active = false;
    };
  }, [kind]);

  useEffect(() => fetchUploads(), [fetchUploads]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => {
      setContainerWidth(Math.max(260, el.clientWidth - 40));
    };
    update();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [tab, kind]);

  const finishClose = useCallback(() => {
    if (!inline && onClose) onClose();
  }, [inline, onClose]);

  useEffect(() => {
    if (inline || !onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (previewItem) {
          setPreviewItem(null);
          return;
        }
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [inline, onClose, previewItem]);

  // Internal paste handler (modal captures paste exclusively; inline only when no text input is focused)
  useEffect(() => {
    if (!canUpload || !onUploadFile) return;
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
      ) {
        return;
      }
      if (inline) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      const files: File[] = [];
      for (const item of items) {
        if (item.kind === "file") {
          const f = item.getAsFile();
          if (f && fileMatchesKind(f)) files.push(f);
        }
      }
      if (files.length === 0) return;
      e.preventDefault();
      e.stopPropagation();
      const limit = multiple ? Math.max(1, maxSelection) : 1;
      for (const f of files.slice(0, limit)) onUploadFile(f);
      finishClose();
    };
    window.addEventListener("paste", onPaste, true);
    return () => window.removeEventListener("paste", onPaste, true);
  }, [canUpload, onUploadFile, inline, fileMatchesKind, multiple, maxSelection, finishClose]);

  const availableApps = useMemo(() => {
    const ids = new Set<string>();
    for (const o of outputs) {
      if (kind === "any" || o.kind === kind) ids.add(o.appId);
    }
    return Array.from(ids).sort((a, b) => {
      const la = appsById?.[a]?.short_name ?? a;
      const lb = appsById?.[b]?.short_name ?? b;
      return la.localeCompare(lb);
    });
  }, [outputs, kind, appsById]);

  const normalizedQuery = query.trim().toLowerCase();

  const galleryItems = useMemo(() => {
    let filtered = outputs.filter((o) =>
      kind === "any" ? true : o.kind === kind,
    );
    if (tab === "favorites") filtered = filtered.filter((o) => o.favorite);
    if (kind === "any" && typeFilter !== "all") filtered = filtered.filter((o) => o.kind === typeFilter);
    if (appFilter !== "all") filtered = filtered.filter((o) => o.appId === appFilter);
    if (normalizedQuery) {
      filtered = filtered.filter((o) => {
        const appLabel = (appsById?.[o.appId]?.name ?? o.appId).toLowerCase();
        return (
          o.prompt.toLowerCase().includes(normalizedQuery) ||
          o.fileName.toLowerCase().includes(normalizedQuery) ||
          appLabel.includes(normalizedQuery)
        );
      });
    }
    if (!preferredAppId || tab === "favorites") return filtered;
    const own = filtered.filter((o) => o.appId === preferredAppId);
    const others = filtered.filter((o) => o.appId !== preferredAppId);
    return [...own, ...others];
  }, [outputs, kind, tab, typeFilter, appFilter, normalizedQuery, preferredAppId, appsById]);

  const filteredUploads = useMemo(() => {
    return uploads.filter((u) => {
      const uKind = uploadKindOf(u);
      if (kind === "any" && typeFilter !== "all" && uKind !== typeFilter) return false;
      if (normalizedQuery) {
        return u.fileName.toLowerCase().includes(normalizedQuery);
      }
      return true;
    });
  }, [uploads, kind, typeFilter, normalizedQuery]);

  const latentEntries = useMemo(() => {
    const list = latentCatalog?.studioOutputs ?? [];
    if (!normalizedQuery) return list;
    return list.filter(
      (e) =>
        e.prompt.toLowerCase().includes(normalizedQuery) ||
        e.latentRef.toLowerCase().includes(normalizedQuery),
    );
  }, [latentCatalog, normalizedQuery]);

  const comfyFiles = useMemo(() => {
    const list = latentCatalog?.comfyFiles ?? [];
    if (!normalizedQuery) return list;
    return list.filter((f) => f.toLowerCase().includes(normalizedQuery));
  }, [latentCatalog, normalizedQuery]);

  const targetRowH = kind === "image" ? 176 : 162;
  const latentRows = useMemo(
    () =>
      buildJustifiedRows(
        latentEntries.map((entry) => ({
          item: entry,
          ratio: ratioOf(entry.width, entry.height, 16 / 9),
        })),
        containerWidth,
        targetRowH,
        12,
      ),
    [latentEntries, containerWidth, targetRowH],
  );
  const uploadRows = useMemo(
    () =>
      buildJustifiedRows(
        filteredUploads.map((u) => ({
          item: u,
          ratio: uploadKindOf(u) === "audio" ? 1.8 : ratioOf(u.width, u.height, uploadKindOf(u) === "video" ? 16 / 9 : 1),
        })),
        containerWidth,
        targetRowH,
        12,
      ),
    [filteredUploads, containerWidth, targetRowH],
  );
  const galleryRows = useMemo(
    () =>
      buildJustifiedRows(
        galleryItems.map((item) => ({
          item,
          ratio: item.kind === "audio" ? 1.8 : ratioOf(item.width, item.height, item.kind === "video" ? 16 / 9 : 1),
        })),
        containerWidth,
        targetRowH,
        12,
      ),
    [galleryItems, containerWidth, targetRowH],
  );

  const handleDeleteUpload = async (uploadId: string) => {
    if (confirmDeleteUploadId !== uploadId) {
      setConfirmDeleteUploadId(uploadId);
      setTimeout(() => setConfirmDeleteUploadId((prev) => (prev === uploadId ? null : prev)), 3000);
      return;
    }
    try {
      await api.deleteUpload(uploadId);
      setUploads((prev) => prev.filter((u) => u.id !== uploadId));
      setSelectedUploads((prev) => prev.filter((id) => id !== uploadId));
      setConfirmDeleteUploadId(null);
    } catch {
      setConfirmDeleteUploadId(null);
    }
  };

  const handleDeleteGalleryItem = (output: OutputArtifact) => {
    if (!onDeleteOutput) return;
    if (confirmDeleteOutputId !== output.id) {
      setConfirmDeleteOutputId(output.id);
      setTimeout(() => setConfirmDeleteOutputId((prev) => (prev === output.id ? null : prev)), 3000);
      return;
    }
    onDeleteOutput(output);
    setSelectedOutputs((prev) => prev.filter((id) => id !== output.id));
    setConfirmDeleteOutputId(null);
  };

  const toggleOutputSelect = (id: string) => {
    setSelectedOutputs((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length + selectedUploads.length >= maxSelection) return prev;
      return [...prev, id];
    });
  };

  const toggleUploadSelect = (id: string) => {
    setSelectedUploads((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length + selectedOutputs.length >= maxSelection) return prev;
      return [...prev, id];
    });
  };

  const totalSelected = selectedOutputs.length + selectedUploads.length;

  const commitMultiSelect = () => {
    const pickedOuts = selectedOutputs
      .map((id) => outputs.find((o) => o.id === id))
      .filter((o): o is OutputArtifact => Boolean(o));
    const pickedUps = selectedUploads
      .map((id) => uploads.find((u) => u.id === id))
      .filter((u): u is MediaRef => Boolean(u));

    if (pickedOuts.length > 0) {
      if (onPickOutputs) onPickOutputs(pickedOuts);
      else for (const o of pickedOuts) onPickOutput?.(o);
    }
    if (pickedUps.length > 0) {
      if (onPickUploads) onPickUploads(pickedUps);
      else for (const u of pickedUps) onPickUpload?.(u);
    }
    setSelectedOutputs([]);
    setSelectedUploads([]);
    finishClose();
  };

  const resolvedTitle =
    title ??
    (kind === "image"
      ? "Selecionar imagem"
      : kind === "latent"
        ? "Selecionar latent"
        : kind === "audio"
          ? "Selecionar áudio"
          : kind === "video"
            ? "Selecionar vídeo"
            : "Biblioteca de mídia");

  const selectionIndex = (id: string, bucket: "output" | "upload"): number => {
    if (bucket === "output") {
      const idx = selectedOutputs.indexOf(id);
      return idx >= 0 ? idx + 1 : 0;
    }
    const idx = selectedUploads.indexOf(id);
    return idx >= 0 ? selectedOutputs.length + idx + 1 : 0;
  };

  const body = (
    <div
      className={`msp-panel ${inline ? "is-inline" : "is-modal surface"} ${dragOver ? "is-dragover" : ""}`}
      onClick={(e) => {
        if (!inline) e.stopPropagation();
      }}
      onDragOver={(e) => {
        if (!canUpload) return;
        e.preventDefault();
        e.stopPropagation();
        if (!dragOver) setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!canUpload) return;
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDragOver(false);
        }
      }}
      onDrop={(e) => {
        if (!canUpload || !onUploadFile) return;
        e.preventDefault();
        e.stopPropagation();
        setDragOver(false);
        const files = Array.from(e.dataTransfer.files ?? []).filter(fileMatchesKind);
        if (files.length === 0) return;
        const limit = multiple ? Math.max(1, maxSelection) : 1;
        for (const f of files.slice(0, limit)) onUploadFile(f);
        finishClose();
      }}
    >
      {canUpload && (
        <input
          ref={fileRef}
          type="file"
          accept={accept}
          multiple={multiple}
          hidden
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []).filter(fileMatchesKind);
            if (files.length > 0 && onUploadFile) {
              const limit = multiple ? Math.max(1, maxSelection) : 1;
              for (const f of files.slice(0, limit)) onUploadFile(f);
              finishClose();
            }
            e.target.value = "";
          }}
        />
      )}

      {dragOver && (
        <div className="msp-drop-overlay" aria-hidden="true">
          <Upload size={28} />
          <span>Solte para enviar</span>
        </div>
      )}

      <div className="msp-head">
        <div className="msp-title-grp">
          <h3>{resolvedTitle}</h3>
          <div className="msp-tabs" role="tablist" aria-label="Origem da mídia">
            {kind === "latent" ? (
              <>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "gallery"}
                  className={`msp-tab ${tab === "gallery" ? "active" : ""}`}
                  onClick={() => setTab("gallery")}
                >
                  <Film size={13} />
                  <span>Vídeos</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "files"}
                  className={`msp-tab ${tab === "files" ? "active" : ""}`}
                  onClick={() => setTab("files")}
                >
                  <Database size={13} />
                  <span>.avlatent</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "gallery"}
                  className={`msp-tab ${tab === "gallery" ? "active" : ""}`}
                  onClick={() => setTab("gallery")}
                >
                  <Images size={13} />
                  <span>Galeria</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "favorites"}
                  className={`msp-tab ${tab === "favorites" ? "active" : ""}`}
                  onClick={() => setTab("favorites")}
                >
                  <Heart size={13} />
                  <span>Favoritos</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "uploads"}
                  className={`msp-tab ${tab === "uploads" ? "active" : ""}`}
                  onClick={() => setTab("uploads")}
                >
                  <FolderOpen size={13} />
                  <span>Enviados</span>
                  {uploads.length > 0 && <span className="msp-tab-count">{uploads.length}</span>}
                </button>
              </>
            )}
          </div>
        </div>

        <div className="msp-actions">
          {extraHeaderAction}
          {canUpload && (
            <button
              type="button"
              className="pill msp-upload-pill"
              title="Enviar do dispositivo (ou arraste / Ctrl+V)"
              aria-label="Enviar do dispositivo"
              onClick={() => fileRef.current?.click()}
            >
              <Upload size={13} />
              <span>Enviar</span>
            </button>
          )}
          {!inline && onClose && (
            <button
              type="button"
              className="icon-chip"
              title="Fechar"
              aria-label="Fechar seletor"
              onClick={onClose}
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      <div className="msp-toolbar">
        <div className="search-inline msp-search">
          <Search size={13} />
          <input
            placeholder={
              kind === "latent"
                ? "Buscar prompt ou arquivo…"
                : tab === "uploads"
                  ? "Buscar arquivo enviado…"
                  : "Buscar prompt, arquivo ou app…"
            }
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button type="button" className="lora-clear-q" aria-label="Limpar busca" onClick={() => setQuery("")}>
              <X size={11} />
            </button>
          )}
        </div>

        {kind === "any" && (
          <div className="msp-type-filters" role="group" aria-label="Filtrar por tipo">
            {(
              [
                ["all", "Tudo", null],
                ["image", "Img", ImageIcon],
                ["video", "Vid", Film],
                ["audio", "Som", Volume2],
              ] as const
            ).map(([k, label, Icon]) => (
              <button
                key={k}
                type="button"
                className={`f-pill msp-type-pill ${typeFilter === k ? "active" : ""}`}
                onClick={() => setTypeFilter(k)}
              >
                {Icon && <Icon size={12} />}
                <span>{label}</span>
              </button>
            ))}
          </div>
        )}

        {(tab === "gallery" || tab === "favorites") && kind !== "latent" && availableApps.length > 1 && (
          <select
            className="select-pill msp-app-select"
            value={appFilter}
            aria-label="Filtrar por app"
            onChange={(e) => setAppFilter(e.target.value)}
          >
            <option value="all">Todos os apps</option>
            {availableApps.map((id) => (
              <option key={id} value={id}>
                {appsById?.[id]?.short_name ?? id}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="msp-scroll" ref={scrollRef}>
        {kind === "latent" && tab === "gallery" ? (
          latentEntries.length === 0 ? (
            <div className="msp-empty">
              <Database size={22} />
              <span>Nenhum vídeo com latent preservado encontrado.</span>
            </div>
          ) : (
            <div className="justified-stack msp-justified">
              {latentRows.map((row, rowIdx) => (
                <div className="j-row" key={`lat-${rowIdx}`} style={{ height: `${row.height}px` }}>
                  {row.items.map(({ item: entry, width }) => (
                    <button
                      key={entry.outputId}
                      type="button"
                      className="msp-card"
                      style={{ width: `${Math.round(width)}px`, height: "100%" }}
                      title={entry.prompt || entry.latentRef}
                      onClick={() => {
                        onPickLatentEntry?.(entry);
                        finishClose();
                      }}
                    >
                      <VideoThumb src={entry.videoUrl} hoverPlay />
                      <span className="msp-card-badge">
                        <Database size={10} />
                        {entry.width && entry.height ? `${entry.width}×${entry.height}` : "Latent"}
                      </span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          )
        ) : kind === "latent" && tab === "files" ? (
          comfyFiles.length === 0 ? (
            <div className="msp-empty">
              <Database size={22} />
              <span>Nenhum arquivo .avlatent externo encontrado.</span>
            </div>
          ) : (
            <div className="upscale-latent-list">
              {comfyFiles.map((file) => (
                <button
                  key={file}
                  type="button"
                  className="pop-row"
                  onClick={() => {
                    onPickComfyLatent?.(file);
                    finishClose();
                  }}
                >
                  <Database size={12} />
                  <span className="mono truncate">{file}</span>
                </button>
              ))}
            </div>
          )
        ) : tab === "uploads" ? (
          loadingUploads ? (
            <div className="msp-empty">
              <span>Carregando enviados…</span>
            </div>
          ) : filteredUploads.length === 0 ? (
            <div className="msp-empty">
              <Upload size={22} />
              <span>{normalizedQuery ? "Nenhum arquivo corresponde à busca." : "Nenhum arquivo enviado ainda."}</span>
            </div>
          ) : (
            <div className="justified-stack msp-justified">
              {uploadRows.map((row, rowIdx) => (
                <div className="j-row" key={`up-${rowIdx}`} style={{ height: `${row.height}px` }}>
                  {row.items.map(({ item: u, width }) => {
                    const url = u.url ?? `/api/uploads/${u.id}/file`;
                    const uKind = uploadKindOf(u);
                    const selIdx = selectionIndex(u.id, "upload");
                    const isConfirming = confirmDeleteUploadId === u.id;
                    return (
                      <div
                        key={u.id}
                        role="button"
                        tabIndex={0}
                        className={`msp-card ${selIdx > 0 ? "is-selected" : ""}`}
                        style={{ width: `${Math.round(width)}px`, height: "100%" }}
                        title={[u.fileName, u.width && u.height ? `${u.width}×${u.height}` : "", formatBytes((u as { sizeBytes?: number }).sizeBytes)].filter(Boolean).join(" · ")}
                        onClick={() => {
                          if (multiple) toggleUploadSelect(u.id);
                          else {
                            onPickUpload?.(u);
                            finishClose();
                          }
                        }}
                        onDoubleClick={() => {
                          if (multiple) {
                            onPickUpload?.(u);
                            finishClose();
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            if (multiple) toggleUploadSelect(u.id);
                            else {
                              onPickUpload?.(u);
                              finishClose();
                            }
                          }
                        }}
                      >
                        {uKind === "video" ? (
                          <VideoThumb src={url} hoverPlay />
                        ) : uKind === "audio" ? (
                          <div className="msp-audio-tile">
                            <Volume2 size={22} />
                            <span className="truncate">{u.fileName}</span>
                          </div>
                        ) : (
                          <img src={url} alt={u.fileName} loading="lazy" />
                        )}
                        {selIdx > 0 && <span className="msp-select-badge">{selIdx}</span>}
                        <div className="msp-card-actions">
                          <button
                            type="button"
                            className="msp-mini-btn"
                            title="Visualizar"
                            aria-label={`Visualizar ${u.fileName}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setPreviewItem({ ref: u, label: "Enviado" });
                            }}
                          >
                            <Eye size={12} />
                          </button>
                          <button
                            type="button"
                            className={`msp-mini-btn danger ${isConfirming ? "is-confirming" : ""}`}
                            title={isConfirming ? "Clique novamente para excluir" : "Excluir upload"}
                            aria-label={isConfirming ? "Confirmar exclusão do upload" : "Excluir upload"}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDeleteUpload(u.id);
                            }}
                          >
                            {isConfirming ? <Check size={12} /> : <Trash2 size={12} />}
                          </button>
                        </div>
                        {u.width && u.height ? (
                          <span className="msp-card-badge">
                            {u.width}×{u.height}
                          </span>
                        ) : (
                          <span className="msp-card-badge">
                            {uKind === "video" ? "Vídeo" : uKind === "audio" ? "Áudio" : "IMG"}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          )
        ) : galleryItems.length === 0 ? (
          <div className="msp-empty">
            {tab === "favorites" ? <Heart size={22} /> : kind === "video" ? <Film size={22} /> : <Images size={22} />}
            <span>
              {tab === "favorites"
                ? "Nenhum favorito corresponde aos filtros."
                : normalizedQuery
                  ? "Nenhuma mídia corresponde à busca."
                  : kind === "image"
                    ? "Nenhuma imagem na galeria ainda."
                    : kind === "video"
                      ? "Nenhum vídeo na galeria ainda."
                      : "Nenhuma mídia na galeria ainda."}
            </span>
          </div>
        ) : (
          <div className="justified-stack msp-justified">
            {galleryRows.map((row, rowIdx) => (
              <div className="j-row" key={`gal-${rowIdx}`} style={{ height: `${row.height}px` }}>
                {row.items.map(({ item, width }) => {
                  const selIdx = selectionIndex(item.id, "output");
                  const isConfirming = confirmDeleteOutputId === item.id;
                  const appLabel = appsById?.[item.appId]?.short_name ?? item.appId;
                  return (
                    <div
                      key={item.id}
                      role="button"
                      tabIndex={0}
                      className={`msp-card ${selIdx > 0 ? "is-selected" : ""}`}
                      style={{ width: `${Math.round(width)}px`, height: "100%" }}
                      title={[appLabel, item.prompt || item.fileName].filter(Boolean).join(" — ")}
                      onClick={() => {
                        if (multiple) toggleOutputSelect(item.id);
                        else {
                          onPickOutput?.(item);
                          finishClose();
                        }
                      }}
                      onDoubleClick={() => {
                        if (multiple) {
                          onPickOutput?.(item);
                          finishClose();
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          if (multiple) toggleOutputSelect(item.id);
                          else {
                            onPickOutput?.(item);
                            finishClose();
                          }
                        }
                      }}
                    >
                      {item.kind === "video" ? (
                        <VideoThumb src={item.url} hoverPlay />
                      ) : item.kind === "audio" ? (
                        <div className="msp-audio-tile">
                          <Volume2 size={22} />
                          <span className="truncate">{item.prompt || item.fileName}</span>
                        </div>
                      ) : (
                        <img src={item.url} alt={item.prompt.slice(0, 60)} loading="lazy" />
                      )}
                      {selIdx > 0 && <span className="msp-select-badge">{selIdx}</span>}
                      <div className="msp-card-actions">
                        <button
                          type="button"
                          className="msp-mini-btn"
                          title="Visualizar"
                          aria-label={`Visualizar ${item.fileName}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setPreviewItem({
                              ref: {
                                id: item.id,
                                fileName: item.fileName,
                                mimeType: item.mimeType,
                                width: item.width,
                                height: item.height,
                                url: item.url,
                              },
                              label: appLabel,
                            });
                          }}
                        >
                          <Eye size={12} />
                        </button>
                        {onToggleFavorite && (
                          <button
                            type="button"
                            className={`msp-mini-btn ${item.favorite ? "is-fav" : ""}`}
                            title={item.favorite ? "Remover favorito" : "Favoritar"}
                            aria-label="Favoritar"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleFavorite(item);
                            }}
                          >
                            <Heart size={12} fill={item.favorite ? "currentColor" : "none"} />
                          </button>
                        )}
                        {onDeleteOutput && (
                          <button
                            type="button"
                            className={`msp-mini-btn danger ${isConfirming ? "is-confirming" : ""}`}
                            title={isConfirming ? "Clique novamente para excluir" : "Excluir da galeria"}
                            aria-label="Excluir da galeria"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteGalleryItem(item);
                            }}
                          >
                            {isConfirming ? <Check size={12} /> : <Trash2 size={12} />}
                          </button>
                        )}
                      </div>
                      <span className="msp-card-badge">
                        {item.width && item.height
                          ? `${item.width}×${item.height}`
                          : item.kind === "video"
                            ? "Vídeo"
                            : item.kind === "audio"
                              ? "Áudio"
                              : "IMG"}
                      </span>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        )}
      </div>

      {multiple && totalSelected > 0 && (
        <div className="msp-footer">
          <span className="msp-sel-info">
            {totalSelected} / {maxSelection} selecionado{totalSelected === 1 ? "" : "s"}
          </span>
          <div className="msp-actions">
            <button
              type="button"
              className="pill pill-sm"
              onClick={() => {
                setSelectedOutputs([]);
                setSelectedUploads([]);
              }}
            >
              Limpar
            </button>
            <button type="button" className="btn-save" onClick={commitMultiSelect}>
              <Check size={13} strokeWidth={2.5} />
              <span>Anexar {totalSelected}</span>
            </button>
          </div>
        </div>
      )}

      {previewItem && (
        <RefLightbox
          mediaRef={previewItem.ref}
          label={previewItem.label}
          onClose={() => setPreviewItem(null)}
        />
      )}
    </div>
  );

  if (inline) return body;

  return (
    <div
      className="upscale-picker-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={resolvedTitle}
      onClick={onClose}
    >
      {body}
    </div>
  );
}
