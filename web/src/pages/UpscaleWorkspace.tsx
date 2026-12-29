import {
  AlertTriangle,
  Columns2,
  Database,
  Expand,
  Film,
  FolderOpen,
  Image as ImageIcon,
  RotateCcw,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CompareOverlay } from "../components/CompareOverlay";
import { GenerationProgressReadout } from "../components/GenerationProgressReadout";
import { MediaSourcePicker } from "../components/MediaSourcePicker";
import { VideoPlayer } from "../components/video/VideoPlayer";
import type {
  JobRecord,
  LatentCatalog,
  MediaRef,
  OutputArtifact,
  StudioApp,
  StudioLatentEntry,
} from "../types";

export interface UpscaleSource {
  kind: "video" | "latent" | "image";
  id: string;
  label: string;
  videoUrl?: string;
  imageUrl?: string;
  latentRef?: string;
  fileName?: string;
  mimeType?: string;
  width?: number;
  height?: number;
  uploadFile?: File;
}

interface UpscaleWorkspaceProps {
  activeApp: StudioApp;
  source: UpscaleSource | null;
  resultOutput: OutputArtifact | null;
  activeJob: JobRecord | null;
  videoOutputs: OutputArtifact[];
  imageOutputs: OutputArtifact[];
  latentCatalog: LatentCatalog;
  compareOpen: boolean;
  onToggleCompare: (open: boolean) => void;
  onUploadVideoFile: (file: File) => void;
  onUploadImageFile: (file: File) => void;
  onPickGalleryVideo: (output: OutputArtifact) => void;
  onPickGalleryImage: (output: OutputArtifact) => void;
  onPickUploadVideo: (upload: MediaRef) => void;
  onPickUploadImage: (upload: MediaRef) => void;
  onPickLatentEntry: (entry: StudioLatentEntry) => void;
  onPickComfyLatent: (latentRef: string) => void;
  onClearSource: () => void;
  onCancelJob: (jobId: string) => void;
  onInspectOutput: (output: OutputArtifact) => void;
}

export function UpscaleWorkspace({
  activeApp,
  source,
  resultOutput,
  activeJob,
  videoOutputs,
  imageOutputs,
  latentCatalog,
  compareOpen,
  onToggleCompare,
  onUploadVideoFile,
  onUploadImageFile,
  onPickGalleryVideo,
  onPickGalleryImage,
  onPickUploadVideo,
  onPickUploadImage,
  onPickLatentEntry,
  onPickComfyLatent,
  onClearSource,
  onCancelJob,
  onInspectOutput,
}: UpscaleWorkspaceProps) {
  const [dragOver, setDragOver] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [splitPos, setSplitPos] = useState(50);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const mediaBoxRef = useRef<HTMLDivElement | null>(null);
  const panDragRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const viewRef = useRef({ zoom: 1, panX: 0, panY: 0 });

  useEffect(() => {
    viewRef.current = { zoom, panX: pan.x, panY: pan.y };
  }, [zoom, pan.x, pan.y]);

  const isLatentApp = Boolean(activeApp.has_upscale_latent);
  const isImageApp = Boolean(activeApp.has_upscale_image);
  const pickerKind = isLatentApp ? "latent" : isImageApp ? "image" : "video";
  const pickerOutputs = isImageApp ? imageOutputs : videoOutputs;
  const pickerUpload = isLatentApp ? undefined : isImageApp ? onUploadImageFile : onUploadVideoFile;
  const pickerPickOutput = isImageApp ? onPickGalleryImage : onPickGalleryVideo;
  const pickerPickUpload = isImageApp ? onPickUploadImage : onPickUploadVideo;

  const hasPromptModule = activeApp.modules.some((m) => m.kind === "prompt");
  const isRefineMode = isImageApp && !activeApp.params.some((p) => p.key === "scale");
  const isRunning = activeJob && (activeJob.status === "queued" || activeJob.status === "running");
  const sourceMatchesApp =
    source &&
    (isLatentApp ? source.kind === "latent" : isImageApp ? source.kind === "image" : source.kind === "video");
  const visibleSource = sourceMatchesApp ? source : null;
  const visibleResult =
    resultOutput && (isImageApp ? resultOutput.kind === "image" : resultOutput.kind === "video")
      ? resultOutput
      : null;

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    viewRef.current = { zoom: 1, panX: 0, panY: 0 };
  }, [visibleSource?.id, visibleResult?.id, activeApp.id]);

  // Cursor-centered zoom on upscale canvas (supports image, video, and compare overlay)
  useEffect(() => {
    const el = mediaBoxRef.current;
    if (!el || (!visibleSource && !visibleResult)) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const { zoom: curZ, panX: curX, panY: curY } = viewRef.current;
      const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
      const nextZ = Math.max(1, Math.min(8, Number((curZ * factor).toFixed(4))));
      if (nextZ <= 1.01) {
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
  }, [visibleSource, visibleResult]);
  const canCompare = Boolean(
    isImageApp
      ? visibleSource?.imageUrl && visibleResult?.url
      : visibleSource?.videoUrl && visibleResult?.url,
  );
  const jobPct = activeJob ? Math.max(4, Math.min(100, Math.round(activeJob.progress * 100))) : 0;
  const activeW = visibleResult?.width ?? visibleSource?.width;
  const activeH = visibleResult?.height ?? visibleSource?.height;
  const frameAspect = activeW && activeH ? `${activeW} / ${activeH}` : undefined;

  return (
    <div
      className={`upscale-workspace ${!visibleSource && !visibleResult ? "is-picking" : ""} ${hasPromptModule ? "has-prompt" : ""} ${dragOver ? "is-dragover" : ""}`}
      onDragOver={(e) => {
        if (isLatentApp) return;
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        if (isLatentApp) return;
        const files = Array.from(e.dataTransfer.files ?? []);
        if (isImageApp) {
          const img = files.find((x) => x.type.startsWith("image/"));
          if (img) onUploadImageFile(img);
        } else {
          const vid = files.find((x) => x.type.startsWith("video/"));
          if (vid) onUploadVideoFile(vid);
        }
      }}
    >
      {!visibleSource && !visibleResult ? (
        <div className="workspace-picker-stage">
          <MediaSourcePicker
            kind={pickerKind}
            inline
            title={
              isLatentApp
                ? "Upscale por latent"
                : isRefineMode
                  ? "Refino de imagem (1×)"
                  : isImageApp
                    ? "Upscale & refino de imagem"
                    : "Upscale de vídeo"
            }
            outputs={pickerOutputs}
            latentCatalog={latentCatalog}
            onUploadFile={pickerUpload}
            onPickOutput={pickerPickOutput}
            onPickUpload={pickerPickUpload}
            onPickLatentEntry={onPickLatentEntry}
            onPickComfyLatent={onPickComfyLatent}
          />
        </div>
      ) : (
        <div className="upscale-stage">
          <div className="upscale-hud">
            <span className="upscale-source-pill surface">
              {visibleSource?.kind === "latent" ? (
                <Database size={12} />
              ) : visibleSource?.kind === "image" || isImageApp ? (
                <ImageIcon size={12} />
              ) : (
                <Film size={12} />
              )}
              <span>{visibleSource?.label ?? "Resultado"}</span>
              {visibleSource?.width && visibleSource?.height ? (
                <span className="upscale-dim">
                  {visibleSource.width}×{visibleSource.height}
                </span>
              ) : null}
              {visibleResult?.width && visibleResult?.height ? (
                <span className="upscale-dim sage">
                  → {visibleResult.width}×{visibleResult.height}
                </span>
              ) : null}
            </span>

            <div className="upscale-hud-actions">
              {(zoom > 1.02 || Math.abs(pan.x) > 4 || Math.abs(pan.y) > 4) && (
                <button
                  type="button"
                  className="edit-compare-pill surface"
                  title="Resetar zoom"
                  aria-label="Resetar zoom"
                  onClick={() => {
                    viewRef.current = { zoom: 1, panX: 0, panY: 0 };
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  }}
                >
                  <RotateCcw size={12} />
                  <span>{zoom.toFixed(1)}×</span>
                </button>
              )}
              {canCompare && (
                <button
                  type="button"
                  className={`edit-compare-pill surface icon-only ${compareOpen ? "active" : ""}`}
                  title={compareOpen ? "Sair da comparação" : "Comparar antes / depois"}
                  aria-label="Comparar antes e depois"
                  onClick={() => onToggleCompare(!compareOpen)}
                >
                  <Columns2 size={14} />
                </button>
              )}
              <button
                type="button"
                className="edit-compare-pill surface icon-only"
                title={
                  isLatentApp ? "Trocar latent" : isImageApp ? "Trocar imagem" : "Trocar vídeo"
                }
                aria-label="Trocar origem"
                onClick={() => setPickerOpen(true)}
              >
                <FolderOpen size={14} />
              </button>
              {visibleResult && (
                <button
                  type="button"
                  className="edit-compare-pill surface icon-only"
                  title="Abrir preview completo"
                  aria-label="Abrir preview"
                  onClick={() => onInspectOutput(visibleResult)}
                >
                  <Expand size={14} />
                </button>
              )}
              <button
                type="button"
                className="edit-compare-pill surface icon-only"
                title="Limpar origem"
                aria-label="Limpar origem"
                onClick={onClearSource}
              >
                <X size={14} />
              </button>
            </div>
          </div>

          <div
            className="upscale-media-box"
            ref={mediaBoxRef}
            style={{
              overflow: "hidden",
              cursor: zoom > 1.02 ? "grab" : "zoom-in",
            }}
            onMouseDown={(e) => {
              if (e.button === 1) e.preventDefault();
            }}
            onPointerDown={(e) => {
              const isMiddle = e.button === 1;
              if (!isMiddle && (zoom <= 1.02 || e.button !== 0)) return;
              const target = e.target as HTMLElement | null;
              if (!isMiddle && target?.closest(".compare-handle, .compare-overlay, button, input, .vp-console")) return;
              if (isMiddle && target?.closest("button, input, .vp-console")) return;
              if (isMiddle) e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              panDragRef.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
            }}
            onPointerMove={(e) => {
              if (!panDragRef.current) return;
              const nextX = panDragRef.current.px + (e.clientX - panDragRef.current.x);
              const nextY = panDragRef.current.py + (e.clientY - panDragRef.current.y);
              viewRef.current = { zoom, panX: nextX, panY: nextY };
              setPan({ x: nextX, y: nextY });
            }}
            onPointerUp={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
              }
              panDragRef.current = null;
            }}
            onPointerCancel={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
              }
              panDragRef.current = null;
            }}
            onDoubleClick={(e) => {
              const target = e.target as HTMLElement | null;
              if (target?.closest(".compare-handle, button, input, .vp-console")) return;
              const nextZ = zoom > 1.05 ? 1 : 2.2;
              viewRef.current = { zoom: nextZ, panX: 0, panY: 0 };
              setZoom(nextZ);
              setPan({ x: 0, y: 0 });
            }}
          >
            <div
              className="upscale-zoom-layer"
              style={{
                width: "100%",
                height: "100%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                transform:
                  zoom > 1.02 || Math.abs(pan.x) > 0.5 || Math.abs(pan.y) > 0.5
                    ? `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`
                    : undefined,
                transformOrigin: "center center",
              }}
            >
            {isImageApp && (visibleResult?.url ?? visibleSource?.imageUrl) ? (
              canCompare && compareOpen ? (
                <div className="compare-frame" style={{ maxHeight: "100%", aspectRatio: frameAspect }}>
                  <img src={visibleResult!.url} alt="Depois" className="compare-after" draggable={false} />
                  <CompareOverlay splitPos={splitPos} onSplitChange={setSplitPos}>
                    <img
                      src={visibleSource!.imageUrl!}
                      alt="Antes"
                      className="compare-fill-media"
                      draggable={false}
                    />
                  </CompareOverlay>
                </div>
              ) : (
                <img
                  key={visibleResult?.id ?? visibleSource?.id}
                  src={visibleResult?.url ?? visibleSource!.imageUrl!}
                  alt={visibleSource?.label ?? "Upscale"}
                  className="preview-media"
                  draggable={false}
                  style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain", borderRadius: 14 }}
                />
              )
            ) : !isImageApp && (visibleResult?.url ?? visibleSource?.videoUrl) ? (
              <div className="upscale-player-host">
                <VideoPlayer
                  key={visibleResult?.id ?? visibleSource?.id}
                  src={visibleResult?.url ?? visibleSource!.videoUrl!}
                  fps={24}
                  autoPlay={false}
                  loop
                  aspectRatio={frameAspect}
                  compareBeforeSrc={canCompare ? visibleSource?.videoUrl : undefined}
                  compareOpen={canCompare && compareOpen}
                />
              </div>
            ) : (
              <div className="upscale-latent-card surface">
                <Database size={32} />
                <div className="upscale-latent-name">{visibleSource?.latentRef}</div>
                <span className="upscale-latent-hint">
                  Latent externo sem vídeo vinculado.
                </span>
              </div>
            )}
            </div>

            {isRunning && (
              <div className="canvas-progress-overlay">
                <div className="wave-fill" style={{ height: `${Math.max(10, jobPct)}%` }}>
                  <div className="wave-sheet" aria-hidden="true" />
                </div>
                <GenerationProgressReadout
                  job={activeJob}
                  fallbackLabel={isRefineMode ? "Refinando imagem…" : "Processando upscale…"}
                  cancelLabel="Cancelar job"
                  onCancel={onCancelJob}
                />
              </div>
            )}

            {activeJob?.status === "failed" && activeJob.error && (
              <div className="upscale-error-pill surface">
                <AlertTriangle size={14} />
                <span>{activeJob.error}</span>
              </div>
            )}
          </div>
        </div>
      )}

      {pickerOpen && (
        <MediaSourcePicker
          kind={pickerKind}
          title={
            isLatentApp
              ? "Escolher latent"
              : isImageApp
                ? "Escolher imagem"
                : "Escolher vídeo"
          }
          outputs={pickerOutputs}
          latentCatalog={latentCatalog}
          onUploadFile={pickerUpload}
          onPickOutput={pickerPickOutput}
          onPickUpload={pickerPickUpload}
          onPickLatentEntry={onPickLatentEntry}
          onPickComfyLatent={onPickComfyLatent}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </div>
  );
}
