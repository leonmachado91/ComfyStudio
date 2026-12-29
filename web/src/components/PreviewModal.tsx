import {
  Bookmark,
  BookmarkPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Copy,
  Download,
  Expand,
  Heart,
  Layers,
  PencilRuler,
  RotateCcw,
  Scaling,
  Send,
  Sparkles,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ExtensionErrorBoundary } from "../extensions/ExtensionErrorBoundary";
import { getAppUIExtension } from "../extensions/registry";
import type { LoraItem, OutputArtifact, StudioApp } from "../types";
import { formatDurationCompact, formatStepRate, stageColor } from "../utils/metrics";
import { AudioCard } from "./AudioCard";
import { CompareOverlay } from "./CompareOverlay";
import { ComparePicker } from "./ComparePicker";
import { RefLightbox } from "./RefLightbox";
import { VideoPlayer } from "./video/VideoPlayer";
import { VideoThumb } from "./VideoThumb";

interface PreviewModalProps {
  output: OutputArtifact;
  items: OutputArtifact[];
  galleryOutputs?: OutputArtifact[];
  apps: StudioApp[];
  appCovers?: Record<string, string>;
  availableLoras: LoraItem[];
  onClose: () => void;
  onNavigate: (output: OutputArtifact) => void;
  onToggleFavorite: (output: OutputArtifact) => void;
  onSetAppCover?: (output: OutputArtifact) => void;
  onDelete: (output: OutputArtifact) => void;
  onRecreate: (output: OutputArtifact) => void;
  onSaveRecipe?: (output: OutputArtifact) => void;
  onUseIn: (output: OutputArtifact, targetAppId: string, role?: "first_frame" | "last_frame") => void;
  onUpscale?: (output: OutputArtifact, mode: "video" | "latent" | "image") => void;
  onOutpaint?: (output: OutputArtifact) => void;
  onCaptureFrame?: (output: OutputArtifact, blob: Blob, label: string) => Promise<void>;
  onEdit?: (output: OutputArtifact) => void;
  comfyUrl?: string;
}

function formatMetaDate(iso: string): string {
  const d = new Date(iso);
  const day = d.toLocaleDateString("pt-BR", { day: "2-digit", month: "short" }).replace(".", "");
  const time = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  return `${day} · ${time}`;
}

function formatFormatTag(output: OutputArtifact): string {
  const ext = output.fileName.split(".").pop()?.toUpperCase();
  if (ext) return ext;
  return output.kind.toUpperCase();
}

function formatDuration(ms: number): string {
  const totalSec = ms / 1000;
  if (totalSec < 60) {
    return `${totalSec.toFixed(1)}s`;
  }
  const wholeSec = Math.round(totalSec);
  const hours = Math.floor(wholeSec / 3600);
  const mins = Math.floor((wholeSec % 3600) / 60);
  const secs = wholeSec % 60;
  if (hours > 0) {
    return `${hours}h${mins}m${secs > 0 ? `${secs}s` : ""}`;
  }
  return `${mins}m${secs > 0 ? `${secs}s` : ""}`;
}

export function PreviewModal({
  output,
  items,
  galleryOutputs,
  apps,
  appCovers,
  availableLoras,
  onClose,
  onNavigate,
  onToggleFavorite,
  onSetAppCover,
  onDelete,
  onRecreate,
  onSaveRecipe,
  onUseIn,
  onUpscale,
  onOutpaint,
  onCaptureFrame,
  onEdit,
  comfyUrl,
}: PreviewModalProps) {
  const [copied, setCopied] = useState(false);
  const [copiedDraft, setCopiedDraft] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [comparePickerOpen, setComparePickerOpen] = useState(false);
  const [customBeforeUrl, setCustomBeforeUrl] = useState<string | null>(null);
  const [splitPos, setSplitPos] = useState(50);
  useEffect(() => {
    if (!customBeforeUrl?.startsWith("blob:")) return;
    return () => URL.revokeObjectURL(customBeforeUrl);
  }, [customBeforeUrl]);
  const [useMenuOpen, setUseMenuOpen] = useState(false);
  const [extPreviewOpen, setExtPreviewOpen] = useState(false);
  const [inspectRefIdx, setInspectRefIdx] = useState<number | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const stageRef = useRef<HTMLElement | null>(null);
  const panDragRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const viewRef = useRef({ zoom: 1, panX: 0, panY: 0 });

  useEffect(() => {
    viewRef.current = { zoom, panX: pan.x, panY: pan.y };
  }, [zoom, pan.x, pan.y]);

  const currentIdx = items.findIndex((i) => i.id === output.id);
  const hasPrev = currentIdx > 0;
  const hasNext = currentIdx >= 0 && currentIdx < items.length - 1;
  const app = apps.find((a) => a.id === output.appId);
  const appUIExt = useMemo(() => getAppUIExtension(output.appId), [output.appId]);
  const ExtPreviewTab = appUIExt?.PreviewTab;
  const refTargets = apps.filter((a) => a.has_media_refs);
  const keyframeApp = apps.find((a) => a.has_keyframes);
  const sourceRef = output.mediaRefs?.find((r) => r.role === "source") ?? output.mediaRefs?.[0];
  const sourceRefUrl = sourceRef ? (sourceRef.url ?? `/api/uploads/${sourceRef.id}/file`) : undefined;
  const effectiveBeforeUrl = customBeforeUrl ?? sourceRefUrl;
  const canCompare = output.kind === "image" && output.appGroup !== "image-outpaint";
  const allGallery = galleryOutputs ?? items;
  const inspectedRef =
    inspectRefIdx !== null && output.mediaRefs ? output.mediaRefs[inspectRefIdx] ?? null : null;

  useEffect(() => {
    setCompareOpen(false);
    setComparePickerOpen(false);
    setCustomBeforeUrl(null);
    setUseMenuOpen(false);
    setExtPreviewOpen(Boolean(appUIExt?.PreviewTab));
    setInspectRefIdx(null);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    viewRef.current = { zoom: 1, panX: 0, panY: 0 };
  }, [output.id, appUIExt?.PreviewTab]);

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    viewRef.current = { zoom: 1, panX: 0, panY: 0 };
  }, [compareOpen]);

  // Cursor-centered zoom on image preview (normal and compare modes)
  useEffect(() => {
    const el = stageRef.current;
    if (!el || output.kind !== "image" || extPreviewOpen) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const { zoom: curZ, panX: curX, panY: curY } = viewRef.current;
      const factor = e.deltaY < 0 ? 1.16 : 1 / 1.16;
      const nextZ = Math.max(1, Math.min(6, Number((curZ * factor).toFixed(4))));
      if (nextZ === 1) {
        viewRef.current = { zoom: 1, panX: 0, panY: 0 };
        setZoom(1);
        setPan({ x: 0, y: 0 });
        return;
      }
      if (nextZ === curZ) return;
      const mx = e.clientX - (rect.left + rect.width / 2);
      const my = e.clientY - (rect.top + rect.height / 2);
      const wx = (mx - curX) / curZ;
      const wy = (my - curY) / curZ;
      const nextX = mx - wx * nextZ;
      const nextY = my - wy * nextZ;
      viewRef.current = { zoom: nextZ, panX: nextX, panY: nextY };
      setZoom(nextZ);
      setPan({ x: nextX, y: nextY });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [output.kind, extPreviewOpen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (inspectRefIdx !== null) {
          setInspectRefIdx(null);
          return;
        }
        onClose();
      }
      if (inspectRefIdx !== null) return;
      if (e.key === "ArrowLeft" && hasPrev) onNavigate(items[currentIdx - 1]);
      if (e.key === "ArrowRight" && hasNext) onNavigate(items[currentIdx + 1]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, onNavigate, hasPrev, hasNext, items, currentIdx, inspectRefIdx]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(output.prompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard unavailable
    }
  };

  const handleCopyDraft = async () => {
    if (!output.draftPrompt) return;
    try {
      await navigator.clipboard.writeText(output.draftPrompt);
      setCopiedDraft(true);
      setTimeout(() => setCopiedDraft(false), 1500);
    } catch {
      // clipboard unavailable
    }
  };

  const isCurrentCover = Boolean(appCovers && appCovers[output.appId] === output.id);

  return (
    <div className="preview-backdrop" role="dialog" aria-modal="true" aria-label="Preview da geração">
      <section
        ref={stageRef}
        className={`preview-stage ${output.kind === "video" ? "has-video" : ""}`}
        onClick={() => {
          if (zoom <= 1 && Math.abs(pan.x) < 2 && Math.abs(pan.y) < 2) onClose();
        }}
        onMouseDown={(e) => {
          if (e.button === 1) e.preventDefault();
        }}
        onPointerDown={(e) => {
          if (output.kind !== "image" || extPreviewOpen) return;
          const isMiddle = e.button === 1;
          if (!isMiddle && (zoom <= 1 || compareOpen)) return;
          if ((e.target as HTMLElement).closest(".preview-dock, .preview-close, .preview-nav, .preview-counter")) return;
          e.preventDefault();
          panDragRef.current = { x: e.clientX, y: e.clientY, px: viewRef.current.panX, py: viewRef.current.panY };
          try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        }}
        onPointerMove={(e) => {
          if (!panDragRef.current) return;
          const nextX = panDragRef.current.px + (e.clientX - panDragRef.current.x);
          const nextY = panDragRef.current.py + (e.clientY - panDragRef.current.y);
          viewRef.current = { ...viewRef.current, panX: nextX, panY: nextY };
          setPan({ x: nextX, y: nextY });
        }}
        onPointerUp={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
          }
          panDragRef.current = null;
        }}
        onPointerCancel={() => { panDragRef.current = null; }}
      >
        <button
          type="button"
          className="preview-close surface"
          title="Fechar (Esc)"
          aria-label="Fechar preview"
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
        >
          <X size={16} />
        </button>

        {(items.length > 1 && currentIdx >= 0 || zoom > 1.01 || Math.abs(pan.x) > 4 || Math.abs(pan.y) > 4) && (
          <div className="preview-counter" onClick={(e) => e.stopPropagation()}>
            {items.length > 1 && currentIdx >= 0 ? `${currentIdx + 1} / ${items.length}` : null}
            {(zoom > 1.01 || Math.abs(pan.x) > 4 || Math.abs(pan.y) > 4) && (
              <button
                type="button"
                className="preview-zoom-reset"
                onClick={() => {
                  viewRef.current = { zoom: 1, panX: 0, panY: 0 };
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
              >
                {Math.round(zoom * 100)}%
              </button>
            )}
          </div>
        )}

        {hasPrev && (
          <button
            type="button"
            className="preview-nav prev surface"
            title="Anterior (←)"
            aria-label="Mídia anterior"
            onClick={(e) => {
              e.stopPropagation();
              onNavigate(items[currentIdx - 1]);
            }}
          >
            <ChevronLeft size={20} />
          </button>
        )}

        {ExtPreviewTab && extPreviewOpen && app ? (
          <div className="ext-preview-box" onClick={(e) => e.stopPropagation()}>
            <ExtensionErrorBoundary appId={app.id} slot="preview" comfyUrl={comfyUrl}>
              <ExtPreviewTab app={app} output={output} onClose={onClose} />
            </ExtensionErrorBoundary>
          </div>
        ) : output.kind === "video" ? (
          <div className="preview-video-box" onClick={(e) => e.stopPropagation()}>
            <VideoPlayer
              key={output.id}
              src={output.url}
              fps={24}
              autoPlay
              loop
              onCaptureFrame={
                onCaptureFrame
                  ? (blob, label) => onCaptureFrame(output, blob, label)
                  : undefined
              }
            />
          </div>
        ) : output.kind === "audio" ? (
          <div className="preview-audio-box" onClick={(e) => e.stopPropagation()}>
            <AudioCard src={output.url} title={output.prompt || output.fileName} large />
          </div>
        ) : canCompare && compareOpen && effectiveBeforeUrl ? (
          <div
            className="compare-frame"
            onClick={(e) => e.stopPropagation()}
            style={{
              transform:
                zoom > 1 || Math.abs(pan.x) > 0.5 || Math.abs(pan.y) > 0.5
                  ? `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`
                  : undefined,
              transformOrigin: "center center",
            }}
          >
            <img src={output.url} alt="Depois" className="compare-after" draggable={false} />
            <CompareOverlay splitPos={splitPos} onSplitChange={setSplitPos}>
              <img src={effectiveBeforeUrl} alt="Antes" className="compare-fill-media" draggable={false} />
            </CompareOverlay>
          </div>
        ) : (
          <img
            key={output.id}
            src={output.url}
            alt={output.prompt.slice(0, 120)}
            className="preview-media"
            draggable={false}
            style={{
              transform:
                zoom > 1 || Math.abs(pan.x) > 0.5 || Math.abs(pan.y) > 0.5
                  ? `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`
                  : undefined,
              transformOrigin: "center center",
              cursor: zoom > 1 ? "grab" : "zoom-in",
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              const nextZ = zoom > 1.05 ? 1 : 2.2;
              viewRef.current = { zoom: nextZ, panX: 0, panY: 0 };
              setZoom(nextZ);
              setPan({ x: 0, y: 0 });
            }}
            onClick={(e) => e.stopPropagation()}
          />
        )}

        {hasNext && (
          <button
            type="button"
            className="preview-nav next surface"
            title="Próxima (→)"
            aria-label="Próxima mídia"
            onClick={(e) => {
              e.stopPropagation();
              onNavigate(items[currentIdx + 1]);
            }}
          >
            <ChevronRight size={20} />
          </button>
        )}

        <div
          className={`preview-dock surface ${output.kind === "video" ? "is-top-right" : ""}`}
          onClick={(e) => e.stopPropagation()}
        >
          {ExtPreviewTab && (
            <button
              type="button"
              className={`ad-ic ${extPreviewOpen ? "active" : ""}`}
              title={appUIExt?.previewTabLabel ?? "Visualização interativa"}
              aria-label={appUIExt?.previewTabLabel ?? "Visualização interativa"}
              onClick={() => {
                setCompareOpen(false);
                setComparePickerOpen(false);
                setExtPreviewOpen((v) => !v);
              }}
            >
              <Sparkles size={15} />
            </button>
          )}
          {canCompare && (
            <div className="use-in-wrap">
              <button
                type="button"
                className={`ad-ic ${compareOpen || comparePickerOpen ? "active" : ""}`}
                title="Comparar antes/depois (base, galeria ou arquivo)"
                aria-label="Comparar antes e depois"
                onClick={() => {
                  if (compareOpen) {
                    setCompareOpen(false);
                    setComparePickerOpen(false);
                  } else if (sourceRefUrl && !comparePickerOpen) {
                    setComparePickerOpen(true);
                  } else {
                    setComparePickerOpen((v) => !v);
                  }
                }}
              >
                <Columns2 size={16} />
              </button>
              {comparePickerOpen && (
                <ComparePicker
                  galleryOutputs={allGallery}
                  excludeId={output.id}
                  defaultLabel="Imagem base original"
                  defaultUrl={sourceRefUrl}
                  placement="above"
                  onPickUrl={(url) => {
                    setCustomBeforeUrl(url === sourceRefUrl ? null : url);
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                    setCompareOpen(true);
                  }}
                  onClose={() => setComparePickerOpen(false)}
                />
              )}
            </div>
          )}
          <button
            type="button"
            className={`ad-ic ${output.favorite ? "active" : ""}`}
            title={output.favorite ? "Remover favorito" : "Favoritar"}
            aria-label={output.favorite ? "Remover favorito" : "Favoritar"}
            onClick={() => onToggleFavorite(output)}
          >
            <Heart size={16} fill={output.favorite ? "currentColor" : "none"} />
          </button>

          {onSetAppCover && (output.kind === "image" || output.kind === "video") && (
            <button
              type="button"
              className={`ad-ic ${isCurrentCover ? "active" : ""}`}
              title={isCurrentCover ? "Remover capa manual do app" : "Definir como capa do app"}
              aria-label={isCurrentCover ? "Remover capa do app" : "Definir como capa do app"}
              onClick={() => onSetAppCover(output)}
            >
              <Bookmark size={15} fill={isCurrentCover ? "currentColor" : "none"} />
            </button>
          )}

          {output.kind === "image" && onEdit && (
            <button
              type="button"
              className="ad-ic"
              title="Editar"
              aria-label="Editar imagem"
              onClick={() => onEdit(output)}
            >
              <PencilRuler size={15} />
            </button>
          )}
          {output.kind === "image" && onUpscale && (
            <button
              type="button"
              className="ad-ic"
              title="Abrir em Refino & Upscale"
              aria-label="Refinar ou fazer upscale da imagem"
              onClick={() => onUpscale(output, "image")}
            >
              <Scaling size={15} />
            </button>
          )}
          {output.kind === "image" && onOutpaint && (
            <button
              type="button"
              className="ad-ic"
              title="Expandir no Outpaint"
              aria-label="Outpaint da imagem"
              onClick={() => onOutpaint(output)}
            >
              <Expand size={15} />
            </button>
          )}
          {output.kind === "video" && onUpscale && (
            <button
              type="button"
              className="ad-ic"
              title={output.latentRef ? "Abrir no Upscale (Latent)" : "Abrir no Upscale"}
              aria-label="Abrir no Upscale"
              onClick={() => onUpscale(output, output.latentRef ? "latent" : "video")}
            >
              <Scaling size={15} />
            </button>
          )}
          {(output.kind === "image" || output.kind === "video" || output.kind === "audio") && (refTargets.some((target) => {
            if (output.kind === "image") return true;
            const mod = target.modules.find((m) => m.kind === "media_refs");
            const accept = typeof mod?.options?.accept === "string" ? mod.options.accept : "";
            return accept.includes(output.kind === "video" ? "video/" : "audio/");
          }) || (output.kind === "image" && keyframeApp)) && (
            <>
              <div className="ad-div" />
              <div className="use-in-wrap">
                <button
                  type="button"
                  className={`ad-ic ${useMenuOpen ? "active" : ""}`}
                  title="Usar em…"
                  aria-label="Usar em outro app"
                  onClick={() => setUseMenuOpen((v) => !v)}
                >
                  <Send size={15} />
                </button>
                {useMenuOpen && (
                  <div className="use-in-menu surface">
                    {output.kind === "image" && keyframeApp && (
                      <>
                        <button
                          type="button"
                          className="pop-row"
                          onClick={() => {
                            setUseMenuOpen(false);
                            onUseIn(output, keyframeApp.id, "first_frame");
                          }}
                        >
                          <span>{keyframeApp.family_label} · 1º frame</span>
                        </button>
                        <button
                          type="button"
                          className="pop-row"
                          onClick={() => {
                            setUseMenuOpen(false);
                            onUseIn(output, keyframeApp.id, "last_frame");
                          }}
                        >
                          <span>{keyframeApp.family_label} · Último frame</span>
                        </button>
                      </>
                    )}
                    {refTargets
                      .filter((target) => {
                        if (output.kind === "image") return true;
                        const mod = target.modules.find((m) => m.kind === "media_refs");
                        const accept = typeof mod?.options?.accept === "string" ? mod.options.accept : "";
                        return accept.includes(output.kind === "video" ? "video/" : "audio/");
                      })
                      .map((target) => (
                        <button
                          key={target.id}
                          type="button"
                          className="pop-row"
                          onClick={() => {
                            setUseMenuOpen(false);
                            onUseIn(output, target.id);
                          }}
                        >
                          <span>{target.name}</span>
                        </button>
                      ))}
                  </div>
                )}
              </div>
            </>
          )}

          <a
            className="ad-ic"
            href={output.url}
            download={output.fileName}
            title="Baixar"
            aria-label="Baixar"
          >
            <Download size={16} />
          </a>
          <button
            type="button"
            className="ad-ic danger"
            title="Excluir"
            aria-label="Excluir"
            onClick={() => onDelete(output)}
          >
            <Trash2 size={15} />
          </button>
        </div>
      </section>

      <aside className="preview-sidebar">
        <div className="dr-head">
          <div>
            <h2 className="dr-title">{app?.name ?? output.appId}</h2>
            <div className="dr-date">
              {formatMetaDate(output.createdAt)}
              {output.durationMs ? ` · ${formatDuration(output.durationMs)}` : ""}
            </div>
          </div>
          <span className="dr-ext">{formatFormatTag(output)}</span>
        </div>

        <div className="dr-sec">
          <div className="dr-sec-k">
            <span>Prompt</span>
            <button type="button" className="copy-ic" onClick={handleCopy} title="Copiar prompt">
              {copied ? <Check size={12} color="#a9c292" /> : <Copy size={12} />}
            </button>
          </div>
          <div className="prompt-box">{output.prompt || "(sem prompt)"}</div>
        </div>

        {output.promptPresets && output.promptPresets.length > 0 && (
          <div className="dr-sec">
            <div className="dr-sec-k">
              <span>Prompts aplicados</span>
            </div>
            <div className="chip-list">
              {output.promptPresets.map((preset, idx) => (
                <span key={`${preset.id}-${idx}`} className="preview-preset-chip">
                  {preset.thumbnailUrl ? <img src={preset.thumbnailUrl} alt="" /> : null}
                  <span>{preset.title}</span>
                </span>
              ))}
            </div>
          </div>
        )}

        {output.draftPrompt && (
          <div className="dr-sec">
            <div className="dr-sec-k">
              <span>Rascunho original</span>
              <button type="button" className="copy-ic" onClick={handleCopyDraft} title="Copiar rascunho">
                {copiedDraft ? <Check size={12} color="#a9c292" /> : <Copy size={12} />}
              </button>
            </div>
            <div className="prompt-box prompt-box-draft">{output.draftPrompt}</div>
          </div>
        )}

        {output.mediaRefs && output.mediaRefs.length > 0 && (
          <div className="dr-sec">
            <div className="dr-sec-k">
              <span>Referências</span>
            </div>
            <div className="refs-strip" style={{ marginBottom: 0 }}>
              {output.mediaRefs.map((ref, idx) => {
                const refUrl = ref.url ?? `/api/uploads/${ref.id}/file`;
                const mime = (ref.mimeType ?? "").toLowerCase();
                const isVideo = mime.startsWith("video/");
                const isAudio = mime.startsWith("audio/");
                return (
                  <button
                    type="button"
                    className={`ref-thumb lg ref-thumb-btn ${isAudio ? "is-audio" : ""}`}
                    key={`${ref.id}-${idx}`}
                    title={`Ver ${ref.role === "mask" ? "máscara" : ref.role === "source" ? "base" : ref.fileName} em tela cheia`}
                    aria-label={`Ver referência ${ref.fileName} em tela cheia`}
                    onClick={() => setInspectRefIdx(idx)}
                  >
                    {isVideo ? (
                      <VideoThumb src={refUrl} hoverPlay />
                    ) : isAudio ? (
                      <div className="ref-audio-tile">
                        <Volume2 size={16} />
                      </div>
                    ) : (
                      <img src={refUrl} alt={ref.fileName} />
                    )}
                    {(ref.role === "source" || ref.role === "mask") && (
                      <span className="ref-role-tag">
                        {ref.role === "mask" ? "Mask" : "Base"}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="dr-sec">
          <div className="dr-sec-k">
            <span>Parâmetros</span>
          </div>
          <div className="meta-grid">
            <div className="meta-cell">
              <div className="meta-k">Resolução</div>
              <div className="meta-v">
                {output.width && output.height ? `${output.width} × ${output.height}` : "—"}
              </div>
            </div>
            <div className="meta-cell">
              <div className="meta-k">Steps</div>
              <div className="meta-v">{String(output.params.steps ?? "—")}</div>
            </div>
            <div className="meta-cell">
              <div className="meta-k">Seed</div>
              <div className="meta-v">{output.seed}</div>
            </div>
            <div className="meta-cell">
              <div className="meta-k">Sampler</div>
              <div className="meta-v">{String(output.params.sampler_name ?? "euler")}</div>
            </div>
            {output.params.megapixels !== undefined && (
              <div className="meta-cell">
                <div className="meta-k">Megapixels</div>
                <div className="meta-v">{String(output.params.megapixels)} MP</div>
              </div>
            )}
            <div className="meta-cell">
              <div className="meta-k">Spectrum</div>
              <div className="meta-v" style={{ color: output.params.spectrum ? "var(--sage)" : undefined }}>
                {output.params.spectrum ? "ativo" : "off"}
              </div>
            </div>
          </div>
        </div>

        {output.metrics && output.metrics.stages && output.metrics.stages.length > 0 && (
          <div className="dr-sec">
            <div className="dr-sec-k">
              <span>Métricas</span>
              {output.metrics.avgStepMs ? (
                <span className="metric-rate-tag">{formatStepRate(output.metrics.avgStepMs)}</span>
              ) : null}
            </div>
            <div className="metric-bar-track" aria-label="Tempo por etapa">
              {(() => {
                const stages = output.metrics!.stages.filter((s) => s.durationMs > 0);
                const sum = stages.reduce((acc, s) => acc + s.durationMs, 0) || 1;
                return stages.map((s, idx) => (
                  <span
                    key={`${s.stage}-${idx}`}
                    className="metric-bar-seg"
                    style={{
                      width: `${Math.max(2, (s.durationMs / sum) * 100)}%`,
                      background: stageColor(s.stage),
                    }}
                    title={`${s.label}: ${formatDurationCompact(s.durationMs)}`}
                  />
                ));
              })()}
            </div>
            <div className="metric-stage-list">
              {output.metrics.stages
                .filter((s) => s.durationMs > 100)
                .map((s, idx) => (
                  <div className="metric-stage-row" key={`${s.stage}-row-${idx}`}>
                    <span className="metric-stage-name">
                      <i className="metric-dot" style={{ background: stageColor(s.stage) }} />
                      {s.label}
                    </span>
                    <span className="metric-stage-val">{formatDurationCompact(s.durationMs)}</span>
                  </div>
                ))}
            </div>
          </div>
        )}

        {output.loras.length > 0 && (
          <div className="dr-sec">
            <div className="dr-sec-k">
              <span>LoRAs</span>
            </div>
            {output.loras.map((lora) => {
              const meta = availableLoras.find((item) => item.name === lora.name);
              return (
                <div className="l-row compact" key={lora.name}>
                  <div className="l-thumb sm">
                    {meta?.previewUrl ? <img src={meta.previewUrl} alt="" /> : <Layers size={12} />}
                  </div>
                  <span className="l-title">{meta?.label ?? lora.name.split(/[\\/]/).pop()}</span>
                  <span className="l-val">{lora.strength_model.toFixed(2)}</span>
                </div>
              );
            })}
          </div>
        )}

        <div className="dr-foot">
          <button type="button" className="primary-btn" onClick={() => onRecreate(output)}>
            <RotateCcw size={14} />
            <span>Recriar no composer</span>
          </button>
          {onSaveRecipe && (
            <button
              type="button"
              className="pill dr-recipe-btn"
              onClick={() => onSaveRecipe(output)}
              title="Salvar LoRAs e parâmetros desta geração como receita reutilizável"
            >
              <BookmarkPlus size={14} />
              <span>Salvar receita</span>
            </button>
          )}
        </div>
      </aside>

      {inspectedRef && (
        <RefLightbox mediaRef={inspectedRef} onClose={() => setInspectRefIdx(null)} />
      )}
    </div>
  );
}
