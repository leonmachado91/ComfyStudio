import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { JobRecord } from "../../types";
import { CompareOverlay } from "../CompareOverlay";
import { GenerationProgressReadout } from "../GenerationProgressReadout";
import type { EditTool } from "./EditToolRail";

export interface MaskCanvasHandle {
  undo: () => void;
  redo: () => void;
  invert: () => void;
  clear: () => void;
  fit: () => void;
  loadMaskFromUrl: (url: string) => Promise<void>;
  exportMaskBlob: () => Promise<Blob | null>;
}

interface MaskCanvasProps {
  imageUrl: string;
  sessionKey: string | null;
  beforeUrl?: string;
  initialMaskUrl?: string | null;
  compareOpen: boolean;
  imageWidth?: number;
  imageHeight?: number;
  tool: EditTool;
  brushSize: number;
  brushHardness: number;
  showMask: boolean;
  activeJob: JobRecord | null;
  onInitialMaskLoaded?: () => void;
  onCancelJob: (jobId: string) => void;
  onStateChange: (state: {
    hasMask: boolean;
    canUndo: boolean;
    canRedo: boolean;
    naturalW: number;
    naturalH: number;
    maskedUrls?: string[];
  }) => void;
}

const MAX_HISTORY = 20;

function hasAnyMaskPixels(ctx: CanvasRenderingContext2D, width: number, height: number): boolean {
  if (width === 0 || height === 0) return false;
  const data = ctx.getImageData(0, 0, width, height).data;
  for (let i = 3; i < data.length; i += 16) {
    if (data[i] > 20) return true;
  }
  return false;
}

async function drawMaskImageIntoCanvas(canvas: HTMLCanvasElement, url: string): Promise<boolean> {
  const ctx = canvas.getContext("2d");
  if (!ctx || canvas.width === 0 || canvas.height === 0) return false;
  const mImg = new Image();
  mImg.crossOrigin = "anonymous";
  await new Promise<void>((res, rej) => {
    mImg.onload = () => res();
    mImg.onerror = () => rej(new Error("Falha ao carregar máscara."));
    mImg.src = url;
  });
  const tmp = document.createElement("canvas");
  tmp.width = canvas.width;
  tmp.height = canvas.height;
  const tctx = tmp.getContext("2d");
  if (!tctx) return false;
  tctx.drawImage(mImg, 0, 0, canvas.width, canvas.height);
  const src = tctx.getImageData(0, 0, canvas.width, canvas.height);
  const dst = ctx.createImageData(canvas.width, canvas.height);
  for (let i = 0; i < src.data.length; i += 4) {
    const v = src.data[i];
    if (v > 20) {
      dst.data[i] = 169;
      dst.data[i + 1] = 194;
      dst.data[i + 2] = 146;
      dst.data[i + 3] = v;
    }
  }
  ctx.putImageData(dst, 0, 0);
  return true;
}

export const MaskCanvas = forwardRef<MaskCanvasHandle, MaskCanvasProps>(function MaskCanvas(
  {
    imageUrl,
    sessionKey,
    beforeUrl,
    initialMaskUrl,
    compareOpen,
    imageWidth,
    imageHeight,
    tool,
    brushSize,
    brushHardness,
    showMask,
    activeJob,
    onInitialMaskLoaded,
    onCancelJob,
    onStateChange,
  },
  ref,
) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const historyRef = useRef<ImageData[]>([]);
  const historyIdxRef = useRef(-1);
  const paintingRef = useRef(false);
  const panningRef = useRef(false);
  const spaceHeldRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);
  const panStartRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const viewRef = useRef({ zoom: 1, panX: 0, panY: 0 });
  const prevSessionKeyRef = useRef<string | null>(sessionKey);
  const maskStoreRef = useRef<Map<string, { history: ImageData[]; idx: number; hasMask: boolean; w: number; h: number }>>(new Map());
  const currentImageUrlRef = useRef(imageUrl);

  useEffect(() => {
    currentImageUrlRef.current = imageUrl;
  }, [imageUrl]);

  const [naturalSize, setNaturalSize] = useState({ w: imageWidth ?? 0, h: imageHeight ?? 0 });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [splitPos, setSplitPos] = useState(50);
  const [cursor, setCursor] = useState<{ x: number; y: number; visible: boolean }>({
    x: 0,
    y: 0,
    visible: false,
  });

  useEffect(() => {
    viewRef.current = { zoom, panX: pan.x, panY: pan.y };
  }, [zoom, pan.x, pan.y]);

  const getMaskedUrls = useCallback((): string[] => {
    const out: string[] = [];
    for (const [url, entry] of maskStoreRef.current.entries()) {
      if (entry.hasMask) out.push(url);
    }
    return out;
  }, []);

  const emitHistoryState = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    const hasMask = Boolean(canvas && ctx && hasAnyMaskPixels(ctx, canvas.width, canvas.height));
    const url = currentImageUrlRef.current;
    if (canvas && url && canvas.width > 0 && canvas.height > 0) {
      if (hasMask) {
        maskStoreRef.current.set(url, {
          history: historyRef.current,
          idx: historyIdxRef.current,
          hasMask: true,
          w: canvas.width,
          h: canvas.height,
        });
      } else {
        maskStoreRef.current.delete(url);
      }
    }
    onStateChange({
      hasMask,
      canUndo: historyIdxRef.current > 0,
      canRedo: historyIdxRef.current < historyRef.current.length - 1,
      naturalW: naturalSize.w,
      naturalH: naturalSize.h,
      maskedUrls: getMaskedUrls(),
    });
  }, [getMaskedUrls, naturalSize.h, naturalSize.w, onStateChange]);

  const resetCanvasForImage = useCallback(
    (w: number, h: number, url: string, skipRestore = false) => {
      const canvas = canvasRef.current;
      if (!canvas || w <= 0 || h <= 0) return;
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const sessionChanged = prevSessionKeyRef.current !== sessionKey;
      if (sessionChanged) {
        prevSessionKeyRef.current = sessionKey;
        maskStoreRef.current.clear();
        viewRef.current = { zoom: 1, panX: 0, panY: 0 };
        setZoom(1);
        setPan({ x: 0, y: 0 });
      }
      setSplitPos(50);

      const saved = !skipRestore ? maskStoreRef.current.get(url) : undefined;
      if (saved && saved.w === w && saved.h === h && saved.history.length > 0) {
        historyRef.current = saved.history;
        historyIdxRef.current = Math.max(0, Math.min(saved.idx, saved.history.length - 1));
        ctx.putImageData(historyRef.current[historyIdxRef.current], 0, 0);
        onStateChange({
          hasMask: saved.hasMask,
          canUndo: historyIdxRef.current > 0,
          canRedo: historyIdxRef.current < historyRef.current.length - 1,
          naturalW: w,
          naturalH: h,
          maskedUrls: getMaskedUrls(),
        });
        return;
      }

      ctx.clearRect(0, 0, w, h);
      const blank = ctx.getImageData(0, 0, w, h);
      historyRef.current = [blank];
      historyIdxRef.current = 0;
      onStateChange({
        hasMask: false,
        canUndo: false,
        canRedo: false,
        naturalW: w,
        naturalH: h,
        maskedUrls: getMaskedUrls(),
      });
    },
    [getMaskedUrls, onStateChange, sessionKey],
  );

  // Cursor-centered wheel zoom (native non-passive listener)
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = vp.getBoundingClientRect();
      const { zoom: curZoom, panX: curPanX, panY: curPanY } = viewRef.current;
      const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
      const nextZoom = Math.max(0.45, Math.min(6, Number((curZoom * factor).toFixed(4))));
      if (nextZoom === curZoom) return;

      const mx = e.clientX - (rect.left + rect.width / 2);
      const my = e.clientY - (rect.top + rect.height / 2);
      const wx = (mx - curPanX) / curZoom;
      const wy = (my - curPanY) / curZoom;
      const nextPanX = mx - wx * nextZoom;
      const nextPanY = my - wy * nextZoom;

      viewRef.current = { zoom: nextZoom, panX: nextPanX, panY: nextPanY };
      setZoom(nextZoom);
      setPan({ x: nextPanX, y: nextPanY });
    };
    vp.addEventListener("wheel", onWheel, { passive: false });
    return () => vp.removeEventListener("wheel", onWheel);
  }, []);

  const isBusy = Boolean(activeJob);

  const resetInteractionState = useCallback(() => {
    spaceHeldRef.current = false;
    panningRef.current = false;
    paintingRef.current = false;
    lastPtRef.current = null;
    panStartRef.current = null;
  }, []);

  useEffect(() => {
    resetInteractionState();
  }, [tool, compareOpen, isBusy, imageUrl, resetInteractionState]);

  useEffect(() => {
    const isInteractiveTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        tag === "BUTTON" ||
        tag === "A" ||
        target.isContentEditable ||
        Boolean(target.closest("[contenteditable='true']"))
      );
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Space" && !isInteractiveTarget(e.target)) {
        e.preventDefault();
        spaceHeldRef.current = true;
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        spaceHeldRef.current = false;
        panningRef.current = false;
        panStartRef.current = null;
      }
    };
    const onBlur = () => resetInteractionState();
    const onVisibility = () => {
      if (document.hidden) resetInteractionState();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [resetInteractionState]);

  const pushSnapshot = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const snap = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const trimmed = historyRef.current.slice(0, historyIdxRef.current + 1);
    trimmed.push(snap);
    if (trimmed.length > MAX_HISTORY) {
      trimmed.shift();
    }
    historyRef.current = trimmed;
    historyIdxRef.current = trimmed.length - 1;
    emitHistoryState();
  }, [emitHistoryState]);

  useImperativeHandle(
    ref,
    () => ({
      undo() {
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext("2d");
        if (!canvas || !ctx || historyIdxRef.current <= 0) return;
        historyIdxRef.current -= 1;
        ctx.putImageData(historyRef.current[historyIdxRef.current], 0, 0);
        emitHistoryState();
      },
      redo() {
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext("2d");
        if (!canvas || !ctx || historyIdxRef.current >= historyRef.current.length - 1) return;
        historyIdxRef.current += 1;
        ctx.putImageData(historyRef.current[historyIdxRef.current], 0, 0);
        emitHistoryState();
      },
      invert() {
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext("2d");
        if (!canvas || !ctx) return;
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const d = img.data;
        for (let i = 0; i < d.length; i += 4) {
          d[i] = 169;
          d[i + 1] = 194;
          d[i + 2] = 146;
          d[i + 3] = 255 - d[i + 3];
        }
        ctx.putImageData(img, 0, 0);
        pushSnapshot();
      },
      clear() {
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext("2d");
        if (!canvas || !ctx) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        pushSnapshot();
      },
      fit() {
        viewRef.current = { zoom: 1, panX: 0, panY: 0 };
        setZoom(1);
        setPan({ x: 0, y: 0 });
      },
      async loadMaskFromUrl(url: string): Promise<void> {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ok = await drawMaskImageIntoCanvas(canvas, url);
        if (ok) pushSnapshot();
      },
      async exportMaskBlob(): Promise<Blob | null> {
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext("2d");
        if (!canvas || !ctx || canvas.width === 0 || canvas.height === 0) return null;
        if (!hasAnyMaskPixels(ctx, canvas.width, canvas.height)) return null;

        const out = document.createElement("canvas");
        out.width = canvas.width;
        out.height = canvas.height;
        const octx = out.getContext("2d");
        if (!octx) return null;

        const src = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const dst = octx.createImageData(canvas.width, canvas.height);
        const sd = src.data;
        const dd = dst.data;
        for (let i = 0; i < sd.length; i += 4) {
          const v = sd[i + 3] > 20 ? sd[i + 3] : 0;
          dd[i] = v;
          dd[i + 1] = v;
          dd[i + 2] = v;
          dd[i + 3] = 255;
        }
        octx.putImageData(dst, 0, 0);

        return new Promise<Blob | null>((resolve) => out.toBlob(resolve, "image/png"));
      },
    }),
    [emitHistoryState, pushSnapshot],
  );

  // Brush diameter matches screen circle 1:1 at every zoom level.
  // Cursor diameter on screen = brushSize * zoom.
  // Unscaled image layout width = imgRef.current.offsetWidth.
  // So 1 image-CSS-px at zoom=1 corresponds to (canvas.width / offsetWidth) natural canvas px.
  const clientToCanvas = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const baseWidth = img.offsetWidth || rect.width / viewRef.current.zoom;
    return {
      x: ((clientX - rect.left) / rect.width) * canvas.width,
      y: ((clientY - rect.top) / rect.height) * canvas.height,
      baseScale: canvas.width / Math.max(1, baseWidth),
    };
  };

  const stampDab = (ctx: CanvasRenderingContext2D, x: number, y: number, radiusPx: number) => {
    ctx.save();
    ctx.globalCompositeOperation = tool === "eraser" ? "destination-out" : "source-over";
    if (brushHardness >= 0.96) {
      ctx.fillStyle = "rgba(169, 194, 146, 1)";
      ctx.beginPath();
      ctx.arc(x, y, radiusPx, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const inner = radiusPx * Math.max(0.05, brushHardness);
      const grad = ctx.createRadialGradient(x, y, inner, x, y, radiusPx);
      grad.addColorStop(0, "rgba(169, 194, 146, 1)");
      grad.addColorStop(1, "rgba(169, 194, 146, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, radiusPx, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };

  const strokeTo = (from: { x: number; y: number }, to: { x: number; y: number }, baseScale: number) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const radiusPx = Math.max(2, (brushSize / 2) * baseScale);
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dist = Math.hypot(dx, dy);
    const step = Math.max(1, radiusPx * 0.25);
    const steps = Math.max(1, Math.ceil(dist / step));
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      stampDab(ctx, from.x + dx * t, from.y + dy * t, radiusPx);
    }
  };

  const canPaint = !isBusy && !compareOpen && tool !== "hand" && !spaceHeldRef.current;

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest(".gen-cancel")) {
      return;
    }
    if (e.button !== 1 && target.closest(".compare-slider")) {
      return;
    }
    e.preventDefault();
    window.getSelection()?.removeAllRanges();
    if (e.button === 1 || tool === "hand" || spaceHeldRef.current || isBusy || compareOpen) {
      panningRef.current = true;
      panStartRef.current = { x: e.clientX, y: e.clientY, px: viewRef.current.panX, py: viewRef.current.panY };
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      return;
    }
    if (e.button !== 0) return;
    const pt = clientToCanvas(e.clientX, e.clientY);
    if (!pt) return;
    paintingRef.current = true;
    lastPtRef.current = { x: pt.x, y: pt.y };
    strokeTo(pt, pt, pt.baseScale);
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const vpRect = viewportRef.current?.getBoundingClientRect();
    if (vpRect) {
      setCursor({
        x: e.clientX - vpRect.left,
        y: e.clientY - vpRect.top,
        visible: true,
      });
    }
    if (panningRef.current && panStartRef.current) {
      const nextX = panStartRef.current.px + (e.clientX - panStartRef.current.x);
      const nextY = panStartRef.current.py + (e.clientY - panStartRef.current.y);
      viewRef.current = { ...viewRef.current, panX: nextX, panY: nextY };
      setPan({ x: nextX, y: nextY });
      return;
    }
    if (!paintingRef.current || !lastPtRef.current) return;
    const pt = clientToCanvas(e.clientX, e.clientY);
    if (!pt) return;
    strokeTo(lastPtRef.current, pt, pt.baseScale);
    lastPtRef.current = { x: pt.x, y: pt.y };
  };

  const handlePointerUp = (e?: ReactPointerEvent<HTMLDivElement>) => {
    if (e && e.currentTarget.hasPointerCapture(e.pointerId)) {
      try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    }
    if (panningRef.current) {
      panningRef.current = false;
      panStartRef.current = null;
      return;
    }
    if (paintingRef.current) {
      paintingRef.current = false;
      lastPtRef.current = null;
      pushSnapshot();
    }
  };

  const cursorMode = compareOpen
    ? "default"
    : tool === "hand" || spaceHeldRef.current || isBusy
      ? "grab"
      : "none";

  const pct = activeJob ? Math.round(Math.max(0, Math.min(1, activeJob.progress)) * 100) : 0;

  return (
    <div
      ref={viewportRef}
      className="mask-viewport"
      style={{ cursor: cursorMode }}
      onMouseDown={(e) => {
        if (e.button === 1) e.preventDefault();
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onLostPointerCapture={() => {
        panningRef.current = false;
        panStartRef.current = null;
        if (paintingRef.current) {
          paintingRef.current = false;
          lastPtRef.current = null;
          pushSnapshot();
        }
      }}
      onDragStart={(e) => e.preventDefault()}
      onPointerLeave={() => {
        setCursor((c) => ({ ...c, visible: false }));
        handlePointerUp();
      }}
    >
      <div
        className="mask-transform"
        style={{ transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})` }}
      >
        <img
          ref={imgRef}
          src={imageUrl}
          alt="Imagem em edição"
          className="mask-base-img"
          draggable={false}
          onLoad={async (e) => {
            const img = e.currentTarget;
            if (img.naturalWidth > 0 && img.naturalHeight > 0) {
              setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
              resetCanvasForImage(img.naturalWidth, img.naturalHeight, imageUrl, Boolean(initialMaskUrl));
              if (initialMaskUrl && canvasRef.current) {
                try {
                  const ok = await drawMaskImageIntoCanvas(canvasRef.current, initialMaskUrl);
                  if (ok) pushSnapshot();
                } catch {
                  // ignore unavailable mask
                }
                onInitialMaskLoaded?.();
              }
            }
          }}
        />

        {compareOpen && beforeUrl && !isBusy && (
          <CompareOverlay splitPos={splitPos} onSplitChange={setSplitPos}>
            <img src={beforeUrl} alt="Antes" className="compare-fill-media" draggable={false} />
          </CompareOverlay>
        )}

        <canvas
          ref={canvasRef}
          className={`mask-layer ${showMask && !compareOpen ? "" : "hidden"}`}
        />

        {activeJob && (
          <div className="canvas-progress-overlay">
            <div className="wave-fill" style={{ height: `${Math.max(10, pct)}%` }}>
              <div className="wave-sheet" aria-hidden="true" />
            </div>
            <GenerationProgressReadout
              job={activeJob}
              fallbackLabel="Editando…"
              cancelLabel="Cancelar edição"
              onCancel={onCancelJob}
            />
          </div>
        )}
      </div>

      {cursor.visible && canPaint && (
        <div
          className={`brush-cursor ${tool === "eraser" ? "eraser" : ""}`}
          style={{
            left: cursor.x,
            top: cursor.y,
            width: Math.max(6, brushSize * zoom),
            height: Math.max(6, brushSize * zoom),
          }}
        />
      )}
    </div>
  );
});
