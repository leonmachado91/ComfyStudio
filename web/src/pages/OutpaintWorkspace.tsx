import {
  AlertTriangle,
  Expand,
  FolderOpen,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { GenerationProgressReadout } from "../components/GenerationProgressReadout";
import { MediaSourcePicker } from "../components/MediaSourcePicker";
import type {
  JobRecord,
  MediaRef,
  OutputArtifact,
  StudioApp,
} from "../types";

export interface OutpaintSource {
  id: string;
  label: string;
  imageUrl: string;
  fileName: string;
  mimeType: string;
  width: number;
  height: number;
}

export interface OutpaintPads {
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
  rotateDeg: number;
}

interface OutpaintWorkspaceProps {
  activeApp: StudioApp;
  source: OutpaintSource | null;
  pads: OutpaintPads;
  maxMp?: number;
  resultOutput: OutputArtifact | null;
  historyOutputs: OutputArtifact[];
  failedJobs: JobRecord[];
  activeJob: JobRecord | null;
  imageOutputs: OutputArtifact[];
  onChangePads: (next: Partial<OutpaintPads>) => void;
  onUploadImageFile: (file: File) => void;
  onPickGalleryImage: (output: OutputArtifact) => void;
  onPickUploadImage: (upload: MediaRef) => void;
  onClearSource: () => void;
  onCancelJob: (jobId: string) => void;
  onRetryJob: (jobId: string) => void;
  onDeleteJob: (jobId: string) => void;
  onDeleteOutput: (output: OutputArtifact) => void;
  onSelectHistory: (output: OutputArtifact) => void;
  onInspectOutput: (output: OutputArtifact) => void;
}

type HandleDir = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

function computeRotatedBounds(srcW: number, srcH: number, deg: number): { rotW: number; rotH: number } {
  if (Math.abs(deg) < 0.01) return { rotW: srcW, rotH: srcH };
  const rad = (Math.abs(deg) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    rotW: Math.ceil(srcW * cos + srcH * sin),
    rotH: Math.ceil(srcW * sin + srcH * cos),
  };
}

function ceil32(v: number): number {
  return Math.max(256, Math.ceil(v / 32) * 32);
}

export function OutpaintWorkspace({
  source,
  pads,
  maxMp = 0,
  resultOutput,
  historyOutputs,
  failedJobs,
  activeJob,
  imageOutputs,
  onChangePads,
  onUploadImageFile,
  onPickGalleryImage,
  onPickUploadImage,
  onClearSource,
  onCancelJob,
  onRetryJob,
  onDeleteJob,
  onDeleteOutput,
  onSelectHistory,
  onInspectOutput,
}: OutpaintWorkspaceProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [stageSize, setStageSize] = useState({ w: 960, h: 600 });
  const [resultMode, setResultMode] = useState(false);
  const [spaceDown, setSpaceDown] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef({ zoom: 1, panX: 0, panY: 0 });
  const panDragRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const handleDragRef = useRef<{
    dir: HandleDir;
    startX: number;
    startY: number;
    startPads: OutpaintPads;
    pxScale: number;
  } | null>(null);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        setStageSize({ w: rect.width, h: rect.height });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.code === "Space" &&
        !(
          e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLTextAreaElement ||
          (e.target as HTMLElement)?.isContentEditable
        )
      ) {
        setSpaceDown(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpaceDown(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);

  // Anchor base scale strictly to the SOURCE dimensions so pulling handles NEVER moves or rescales the image!
  const baseScale = useMemo(() => {
    if (!source) return 1;
    const availW = Math.max(220, stageSize.w * 0.56);
    const availH = Math.max(180, stageSize.h * 0.52);
    return Math.min(availW / Math.max(1, source.width), availH / Math.max(1, source.height), 1.6);
  }, [source?.id, source?.width, source?.height, stageSize.w, stageSize.h]);

  // Reset view only when switching to a brand new source image
  useEffect(() => {
    viewRef.current = { zoom: 1, panX: 0, panY: 0 };
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setResultMode(false);
  }, [source?.id]);

  // Automatically reveal comparison when a new result arrives for the current source
  useEffect(() => {
    if (resultOutput) {
      setResultMode(true);
    }
  }, [resultOutput?.id]);

  // Non-passive wheel zoom centered on cursor
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!source) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const cur = viewRef.current;
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      const nextZoom = Math.max(0.15, Math.min(8, cur.zoom * factor));
      if (Math.abs(nextZoom - cur.zoom) < 0.001) return;
      const cx = e.clientX - (rect.left + rect.width / 2);
      const cy = e.clientY - (rect.top + rect.height / 2);
      const ratio = nextZoom / cur.zoom;
      const nextPanX = cx - (cx - cur.panX) * ratio;
      const nextPanY = cy - (cy - cur.panY) * ratio;
      viewRef.current = { zoom: nextZoom, panX: nextPanX, panY: nextPanY };
      setZoom(nextZoom);
      setPan({ x: nextPanX, y: nextPanY });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [source]);

  // Paste image shortcut
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        (e.target instanceof HTMLElement && e.target.isContentEditable)
      ) {
        return;
      }
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const f = item.getAsFile();
          if (f) {
            onUploadImageFile(f);
            e.preventDefault();
            break;
          }
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [onUploadImageFile]);

  const metrics = useMemo(() => {
    if (!source) return null;
    const { rotW, rotH } = computeRotatedBounds(source.width, source.height, pads.rotateDeg);
    const totalW = Math.max(1, rotW + pads.padLeft + pads.padRight);
    const totalH = Math.max(1, rotH + pads.padTop + pads.padBottom);
    const limitMp = Number.isFinite(maxMp) && maxMp > 0 ? maxMp : 0;
    let canvasW = ceil32(totalW);
    let canvasH = ceil32(totalH);
    let capped = false;
    if (limitMp > 0) {
      const scale = Math.min(1, Math.sqrt((limitMp * 1_000_000) / (totalW * totalH)));
      if (scale < 0.9999) {
        capped = true;
        canvasW = Math.max(256, Math.round((totalW * scale) / 32) * 32);
        canvasH = Math.max(256, Math.round((totalH * scale) / 32) * 32);
        while ((canvasW * canvasH) / 1_000_000 > limitMp * 1.06 && (canvasW > 256 || canvasH > 256)) {
          if (canvasW >= canvasH && canvasW > 256) canvasW -= 32;
          else if (canvasH > 256) canvasH -= 32;
          else break;
        }
      }
    }
    const effectiveMp = (canvasW * canvasH) / 1_000_000;
    const keptRatio = Math.max(0, Math.min(1, (source.width * source.height) / (capped ? totalW * totalH : canvasW * canvasH)));
    return { rotW, rotH, totalW, totalH, canvasW, canvasH, effectiveMp, keptRatio, capped };
  }, [source, pads, maxMp]);

  // Alignment metadata for the displayed result (falls back to current pads when unavailable)
  const resultGeom = useMemo(() => {
    if (!source || !metrics) return null;
    const p = resultOutput?.params ?? {};
    const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
    const padLeft = num(p.pad_left, pads.padLeft);
    const padRight = num(p.pad_right, pads.padRight);
    const padTop = num(p.pad_top, pads.padTop);
    const padBottom = num(p.pad_bottom, pads.padBottom);
    const rotateDeg = num(p.rotate_deg, pads.rotateDeg);
    const { rotW, rotH } = computeRotatedBounds(source.width, source.height, rotateDeg);
    const totalW = Math.max(1, rotW + padLeft + padRight);
    const totalH = Math.max(1, rotH + padTop + padBottom);
    const canvasW = num(p.outpaint_canvas_w, resultOutput?.width ?? metrics.canvasW);
    const canvasH = num(p.outpaint_canvas_h, resultOutput?.height ?? metrics.canvasH);
    const isPreserveSlack =
      canvasW >= totalW && canvasH >= totalH && canvasW - totalW <= 64 && canvasH - totalH <= 64;
    const extraL = isPreserveSlack ? Math.floor((canvasW - totalW) / 2) : 0;
    const extraT = isPreserveSlack ? Math.floor((canvasH - totalH) / 2) : 0;
    return { padLeft, padRight, padTop, padBottom, rotateDeg, rotW, rotH, totalW, totalH, canvasW, canvasH, extraL, extraT };
  }, [source, metrics, resultOutput, pads]);

  const startHandleDrag = (dir: HandleDir, e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    e.preventDefault();
    if (resultMode) {
      setResultMode(false);
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    handleDragRef.current = {
      dir,
      startX: e.clientX,
      startY: e.clientY,
      startPads: { ...pads },
      pxScale: Math.max(0.02, baseScale * zoom),
    };
  };

  const moveHandleDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = handleDragRef.current;
    if (!drag) return;
    e.stopPropagation();
    const dx = (e.clientX - drag.startX) / drag.pxScale;
    const dy = (e.clientY - drag.startY) / drag.pxScale;
    const sym = e.shiftKey;
    const next: Partial<OutpaintPads> = {};

    if (drag.dir.includes("w")) {
      const val = Math.max(0, Math.round(drag.startPads.padLeft - dx));
      next.padLeft = val;
      if (sym) {
        const delta = val - drag.startPads.padLeft;
        next.padRight = Math.max(0, drag.startPads.padRight + delta);
      }
    }
    if (drag.dir.includes("e")) {
      const val = Math.max(0, Math.round(drag.startPads.padRight + dx));
      next.padRight = val;
      if (sym) {
        const delta = val - drag.startPads.padRight;
        next.padLeft = Math.max(0, drag.startPads.padLeft + delta);
      }
    }
    if (drag.dir.includes("n")) {
      const val = Math.max(0, Math.round(drag.startPads.padTop - dy));
      next.padTop = val;
      if (sym) {
        const delta = val - drag.startPads.padTop;
        next.padBottom = Math.max(0, drag.startPads.padBottom + delta);
      }
    }
    if (drag.dir.includes("s")) {
      const val = Math.max(0, Math.round(drag.startPads.padBottom + dy));
      next.padBottom = val;
      if (sym) {
        const delta = val - drag.startPads.padBottom;
        next.padTop = Math.max(0, drag.startPads.padTop + delta);
      }
    }
    onChangePads(next);
  };

  const endHandleDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    handleDragRef.current = null;
  };

  // Only show outputs & failed attempts belonging to the CURRENT source image
  const sessionOutputs = useMemo(() => {
    if (!source) return [];
    return historyOutputs.filter((o) =>
      (o.mediaRefs ?? []).some((r) => r.role === "source" && r.id === source.id),
    );
  }, [historyOutputs, source]);

  const sessionFailedJobs = useMemo(() => {
    if (!source) return [];
    return failedJobs.filter((j) =>
      (j.mediaRefs ?? []).some((r) => r.role === "source" && r.id === source.id),
    );
  }, [failedJobs, source]);

  const hasSessionHistory = sessionOutputs.length > 0 || sessionFailedJobs.length > 0;
  const keptPct = metrics ? Math.round(metrics.keptRatio * 100) : 100;
  const ratioWarn = keptPct < 42 || keptPct > 95;

  // Source image stays mathematically PINNED at (0, 0) center of the stage.
  // The gray frame expands outward independently from the pinned rotated image bounds!
  const imgW = source ? source.width * baseScale : 0;
  const imgH = source ? source.height * baseScale : 0;
  const rotWpx = metrics ? metrics.rotW * baseScale : 0;
  const rotHpx = metrics ? metrics.rotH * baseScale : 0;
  const frameLeft = -rotWpx / 2 - pads.padLeft * baseScale;
  const frameTop = -rotHpx / 2 - pads.padTop * baseScale;
  const frameW = metrics ? metrics.totalW * baseScale : 0;
  const frameH = metrics ? metrics.totalH * baseScale : 0;

  return (
    <div
      className={`outpaint-workspace ${dragOver ? "drag-over" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const img = Array.from(e.dataTransfer.files).find((x) => x.type.startsWith("image/"));
        if (img) onUploadImageFile(img);
      }}
    >
      {!source ? (
        <div className="workspace-picker-stage">
          <MediaSourcePicker
            kind="image"
            inline
            title="Outpainting"
            outputs={imageOutputs}
            onUploadFile={onUploadImageFile}
            onPickOutput={onPickGalleryImage}
            onPickUpload={onPickUploadImage}
          />
        </div>
      ) : (
        <div className="outpaint-stage">
          {/* Minimal floating right HUD — aspect presets, expand & rotate moved into the Composer Aspect pill */}
          <div className="outpaint-hud is-minimal">
            <div className="outpaint-hud-right">
              {metrics && (
                <span
                  className={`outpaint-meta-pill surface ${ratioWarn ? "warn" : ""}`}
                  title={
                    keptPct < 42
                      ? "Imagem original abaixo de 42% da área — considere expandir em duas passadas."
                      : keptPct > 95
                        ? "Pouca área cinza para gerar — arraste uma alça ou abra a pílula de proporção."
                        : metrics.capped
                          ? `Canvas limitado a ~${maxMp.toFixed(1)} MP para manter a velocidade (ajuste em Avançado).`
                          : "Resolução nativa preservada (alinhada em múltiplos de 32)."
                  }
                >
                  <span>{metrics.canvasW}×{metrics.canvasH}</span>
                  <span className="op-sep">·</span>
                  <span>{metrics.effectiveMp.toFixed(1)} MP</span>
                  <span className="op-sep">·</span>
                  <span className={ratioWarn ? "op-warn-text" : "op-sage-text"}>{keptPct}% orig</span>
                </span>
              )}

              {(zoom > 1.02 || zoom < 0.98 || Math.abs(pan.x) > 4 || Math.abs(pan.y) > 4) && (
                <button
                  type="button"
                  className="edit-compare-pill surface"
                  title="Centralizar e resetar zoom"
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

              {resultOutput && (
                <button
                  type="button"
                  className={`edit-compare-pill surface ${resultMode ? "active" : ""}`}
                  title={resultMode ? "Editar moldura" : "Ver resultado"}
                  onClick={() => setResultMode((v) => !v)}
                >
                  <span>{resultMode ? "Moldura" : "Resultado"}</span>
                </button>
              )}

              <button
                type="button"
                className="edit-compare-pill surface icon-only"
                title="Trocar imagem"
                aria-label="Trocar imagem"
                onClick={() => setPickerOpen(true)}
              >
                <FolderOpen size={14} />
              </button>

              {resultOutput && (
                <button
                  type="button"
                  className="edit-compare-pill surface icon-only"
                  title="Abrir preview completo"
                  aria-label="Abrir preview"
                  onClick={() => onInspectOutput(resultOutput)}
                >
                  <Expand size={14} />
                </button>
              )}

              <button
                type="button"
                className="edit-compare-pill surface icon-only"
                title="Limpar imagem"
                aria-label="Limpar imagem"
                onClick={onClearSource}
              >
                <X size={14} />
              </button>
            </div>
          </div>

          <div
            className="outpaint-canvas-area"
            ref={stageRef}
            style={{ cursor: spaceDown ? "grab" : panDragRef.current ? "grabbing" : "default" }}
            onPointerDown={(e) => {
              const target = e.target as HTMLElement | null;
              if (target?.closest(".op-handle, .compare-handle, button, input")) return;
              if (e.button === 1 || spaceDown || e.button === 0) {
                e.currentTarget.setPointerCapture(e.pointerId);
                panDragRef.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
              }
            }}
            onPointerMove={(e) => {
              if (!panDragRef.current) return;
              const nextX = panDragRef.current.px + (e.clientX - panDragRef.current.x);
              const nextY = panDragRef.current.py + (e.clientY - panDragRef.current.y);
              viewRef.current = { zoom, panX: nextX, panY: nextY };
              setPan({ x: nextX, y: nextY });
            }}
            onPointerUp={() => {
              panDragRef.current = null;
            }}
            onPointerCancel={() => {
              panDragRef.current = null;
            }}
            onDoubleClick={(e) => {
              const target = e.target as HTMLElement | null;
              if (target?.closest(".op-handle, .compare-handle, button, input")) return;
              viewRef.current = { zoom: 1, panX: 0, panY: 0 };
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
          >
            <div
              className="outpaint-zoom-layer"
              style={{
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                transformOrigin: "center center",
              }}
            >
              {/* Anchor origin sits at the exact center of the source image */}
              <div className="op-anchor-origin">
                {resultMode && resultOutput && resultGeom ? (
                  <div
                    className="outpaint-result-frame op-anchored-frame"
                    style={{
                      left: (-resultGeom.rotW / 2 - resultGeom.padLeft - resultGeom.extraL) * baseScale,
                      top: (-resultGeom.rotH / 2 - resultGeom.padTop - resultGeom.extraT) * baseScale,
                      width: resultGeom.canvasW * baseScale,
                      height: resultGeom.canvasH * baseScale,
                    }}
                  >
                    <img src={resultOutput.url} alt="Resultado outpaint" className="op-compare-img" draggable={false} />
                  </div>
                ) : (
                  <>
                    <div
                      className="op-frame op-anchored-frame"
                      style={{
                        left: frameLeft,
                        top: frameTop,
                        width: frameW,
                        height: frameH,
                      }}
                      aria-label="Moldura de outpainting"
                    >
                      <div className="op-gray-grid" aria-hidden="true" />
                      {(["n", "s", "e", "w", "nw", "ne", "sw", "se"] as HandleDir[]).map((dir) => (
                        <button
                          key={dir}
                          type="button"
                          className={`op-handle op-handle-${dir}`}
                          aria-label={`Expandir borda ${dir}`}
                          title="Arraste para expandir (Shift = simétrico)"
                          onPointerDown={(e) => startHandleDrag(dir, e)}
                          onPointerMove={moveHandleDrag}
                          onPointerUp={endHandleDrag}
                          onPointerCancel={endHandleDrag}
                        />
                      ))}
                    </div>

                    {/* Pinned source image never shifts or rescales when handles are dragged */}
                    <img
                      src={source.imageUrl}
                      alt={source.label}
                      draggable={false}
                      className="op-source-img op-pinned-img"
                      style={{
                        width: imgW,
                        height: imgH,
                        left: -imgW / 2,
                        top: -imgH / 2,
                        transform: `rotate(${pads.rotateDeg}deg)`,
                      }}
                    />
                  </>
                )}
              </div>
            </div>

            {activeJob && (
              <div className="canvas-progress-overlay">
                <div className="wave-fill" style={{ height: `${Math.max(10, Math.round(activeJob.progress * 100))}%` }}>
                  <div className="wave-sheet" aria-hidden="true" />
                </div>
                <GenerationProgressReadout
                  job={activeJob}
                  fallbackLabel="Gerando outpaint…"
                  cancelLabel="Cancelar outpaint"
                  onCancel={onCancelJob}
                />
              </div>
            )}
          </div>

          {hasSessionHistory && (
            <aside className="outpaint-strip surface" aria-label="Variações desta imagem">
              {sessionFailedJobs.slice(0, 6).map((job) => (
                <div key={job.id} className="op-strip-item error" title={job.error ?? "Falha"}>
                  <AlertTriangle size={14} color="#fb8a7a" />
                  <div className="op-strip-actions">
                    <button
                      type="button"
                      className="op-mini-btn"
                      title="Tentar novamente"
                      aria-label="Tentar novamente"
                      onClick={() => onRetryJob(job.id)}
                    >
                      <RotateCcw size={11} />
                    </button>
                    <button
                      type="button"
                      className="op-mini-btn danger"
                      title="Excluir tentativa"
                      aria-label="Excluir tentativa"
                      onClick={() => onDeleteJob(job.id)}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>
              ))}
              {sessionOutputs.slice(0, 12).map((out) => (
                <div
                  key={out.id}
                  className={`op-strip-item ${resultOutput?.id === out.id ? "active" : ""}`}
                  onClick={() => {
                    onSelectHistory(out);
                    setResultMode(true);
                  }}
                  title={`${out.width ?? "?"}×${out.height ?? "?"}`}
                >
                  <img src={out.url} alt="" draggable={false} />
                  <div className="op-strip-actions">
                    <button
                      type="button"
                      className="op-mini-btn danger"
                      title="Excluir"
                      aria-label="Excluir"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteOutput(out);
                      }}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>
              ))}
            </aside>
          )}
        </div>
      )}

      {pickerOpen && (
        <MediaSourcePicker
          kind="image"
          title="Escolher imagem base"
          outputs={imageOutputs}
          onUploadFile={(file) => {
            setPickerOpen(false);
            onUploadImageFile(file);
          }}
          onPickOutput={(output) => {
            setPickerOpen(false);
            onPickGalleryImage(output);
          }}
          onPickUpload={(upload) => {
            setPickerOpen(false);
            onPickUploadImage(upload);
          }}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </div>
  );
}
