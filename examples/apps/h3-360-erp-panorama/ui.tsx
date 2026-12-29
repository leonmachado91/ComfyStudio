import {
  Compass,
  Maximize2,
  RotateCcw,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  defineUIExtension,
  extFetch,
  GalleryByDate,
  RangeSlider,
  type ExtensionInspectorProps,
  type ExtensionPreviewProps,
  type ExtensionWorkspaceProps,
} from "@studio/sdk";

interface EquirectViewerProps {
  src: string;
  yaw: number;
  pitch: number;
  fov: number;
  compact?: boolean;
  onCameraChange?: (next: { yaw: number; pitch: number; fov: number }) => void;
}

const DEG = Math.PI / 180;

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function wrapYaw(deg: number): number {
  let y = ((deg + 180) % 360 + 360) % 360 - 180;
  if (y === -180 && deg > 0) y = 180;
  return Math.round(y);
}

/** Lightweight Canvas 2D equirectangular -> rectilinear 360 viewer (no WebGL hang on CPU/SwiftShader). */
function EquirectViewer({
  src,
  yaw,
  pitch,
  fov,
  compact = false,
  onCameraChange,
}: EquirectViewerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const srcCanvasRef = useRef<{ width: number; height: number; data: Uint8ClampedArray } | null>(null);
  const [flatMode, setFlatMode] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const dragRef = useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null);

  useEffect(() => {
    let alive = true;
    setLoaded(false);
    setLoadError(null);
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (!alive) return;
      const maxW = 1024;
      const scale = img.naturalWidth > maxW ? maxW / img.naturalWidth : 1;
      const sw = Math.max(1, Math.round(img.naturalWidth * scale));
      const sh = Math.max(1, Math.round(img.naturalHeight * scale));
      const off = document.createElement("canvas");
      off.width = sw;
      off.height = sh;
      const octx = off.getContext("2d");
      if (!octx) {
        setLoadError("Contexto 2D indisponível.");
        return;
      }
      octx.drawImage(img, 0, 0, sw, sh);
      try {
        const pixels = octx.getImageData(0, 0, sw, sh);
        srcCanvasRef.current = { width: sw, height: sh, data: pixels.data };
        setLoaded(true);
      } catch {
        setLoadError("Não foi possível ler os pixels da imagem.");
      }
    };
    img.onerror = () => {
      if (alive) setLoadError("Falha ao carregar panorama.");
    };
    img.src = src;
    return () => {
      alive = false;
    };
  }, [src]);

  useEffect(() => {
    if (!loaded || flatMode) return;
    const canvas = canvasRef.current;
    const tex = srcCanvasRef.current;
    if (!canvas || !tex) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const rw = compact ? 560 : 640;
    const rh = compact ? 315 : 360;
    if (canvas.width !== rw || canvas.height !== rh) {
      canvas.width = rw;
      canvas.height = rh;
    }

    const out = ctx.createImageData(rw, rh);
    const dst = out.data;
    const sData = tex.data;
    const sw = tex.width;
    const sh = tex.height;

    const yawRad = yaw * DEG;
    const pitchRad = pitch * DEG;
    const cosY = Math.cos(yawRad);
    const sinY = Math.sin(yawRad);
    const cosP = Math.cos(pitchRad);
    const sinP = Math.sin(pitchRad);
    const focal = (rw * 0.5) / Math.tan((clamp(fov, 30, 140) * DEG) * 0.5);
    const cx = rw * 0.5;
    const cy = rh * 0.5;
    const invTwoPi = 1 / (Math.PI * 2);
    const invPi = 1 / Math.PI;

    for (let y = 0; y < rh; y += 1) {
      const dy = -(y - cy);
      for (let x = 0; x < rw; x += 1) {
        const dx = x - cx;
        const dz = focal;
        const len = Math.hypot(dx, dy, dz);
        const rx = dx / len;
        const ry = dy / len;
        const rz = dz / len;

        // Rotate pitch (X axis): positive pitch tilts camera UP toward zenith (lat > 0, v < 0.5)
        const py = ry * cosP + rz * sinP;
        const pz = -ry * sinP + rz * cosP;
        // Rotate yaw (Y axis)
        const wx = rx * cosY + pz * sinY;
        const wz = -rx * sinY + pz * cosY;

        const lon = Math.atan2(wx, wz);
        const lat = Math.asin(clamp(py, -1, 1));
        const u = ((lon * invTwoPi) + 0.5) * sw;
        const v = (0.5 - lat * invPi) * (sh - 1);

        const ix = ((Math.floor(u) % sw) + sw) % sw;
        const iy = Math.max(0, Math.min(sh - 1, Math.floor(v)));
        const si = (iy * sw + ix) * 4;
        const di = (y * rw + x) * 4;
        dst[di] = sData[si];
        dst[di + 1] = sData[si + 1];
        dst[di + 2] = sData[si + 2];
        dst[di + 3] = 255;
      }
    }
    ctx.putImageData(out, 0, 0);
  }, [loaded, flatMode, yaw, pitch, fov, compact]);

  return (
    <div
      style={{
        position: "relative",
        width: "100%",
        maxWidth: compact ? 860 : 1080,
        aspectRatio: flatMode ? "2 / 1" : "16 / 9",
        borderRadius: 18,
        overflow: "hidden",
        border: "1px solid var(--line)",
        background: "rgba(13, 11, 10, 0.9)",
        userSelect: "none",
      }}
    >
      {flatMode ? (
        <img
          src={src}
          alt="Panorama equiretangular 2:1"
          style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
          draggable={false}
        />
      ) : (
        <canvas
          ref={canvasRef}
          style={{
            width: "100%",
            height: "100%",
            display: "block",
            cursor: onCameraChange ? "grab" : "default",
            touchAction: "none",
          }}
          onPointerDown={(e) => {
            if (!onCameraChange) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            dragRef.current = { x: e.clientX, y: e.clientY, yaw, pitch };
          }}
          onPointerMove={(e) => {
            if (!dragRef.current || !onCameraChange) return;
            const dx = e.clientX - dragRef.current.x;
            const dy = e.clientY - dragRef.current.y;
            const sens = fov / 420;
            onCameraChange({
              yaw: wrapYaw(dragRef.current.yaw - dx * sens),
              pitch: Math.round(clamp(dragRef.current.pitch + dy * sens, -85, 85)),
              fov,
            });
          }}
          onPointerUp={() => {
            dragRef.current = null;
          }}
          onPointerCancel={() => {
            dragRef.current = null;
          }}
          onWheel={(e) => {
            if (!onCameraChange) return;
            e.preventDefault();
            const nextFov = Math.round(clamp(fov + (e.deltaY > 0 ? 4 : -4), 30, 140));
            onCameraChange({ yaw, pitch, fov: nextFov });
          }}
        />
      )}

      {!loaded && !loadError && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "var(--ink-muted)",
            fontSize: 12,
          }}
        >
          Carregando projeção 360°…
        </div>
      )}
      {loadError && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "#fb4934",
            fontSize: 12,
          }}
        >
          {loadError}
        </div>
      )}

      <div
        style={{
          position: "absolute",
          top: 12,
          left: 12,
          right: 12,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          pointerEvents: "none",
        }}
      >
        <span
          className="pill pill-sm surface"
          style={{ pointerEvents: "auto", fontFamily: "var(--font-mono)" }}
        >
          <Compass size={12} />
          <span>{yaw}° / {pitch}° · {fov}°</span>
        </span>
        <div style={{ display: "flex", gap: 6, pointerEvents: "auto" }}>
          <button
            type="button"
            className={`pill pill-sm surface ${flatMode ? "active" : ""}`}
            onClick={() => setFlatMode((v) => !v)}
          >
            <Maximize2 size={12} />
            <span>{flatMode ? "360°" : "2:1"}</span>
          </button>
          {onCameraChange && (
            <button
              type="button"
              className="icon-chip surface"
              aria-label="Resetar câmera 360°"
              title="Resetar câmera"
              onClick={() => onCameraChange({ yaw: 0, pitch: 0, fov: 75 })}
            >
              <RotateCcw size={13} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function PanoramaWorkspace({
  app,
  appsById,
  outputs,
  activeJobs,
  failedJobs,
  values,
  onChange,
  onOpenPreview,
  onToggleFavorite,
  onCancelJob,
  onRetryJob,
}: ExtensionWorkspaceProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [serverCount, setServerCount] = useState<number | null>(null);
  const yaw = Number(values.yaw_deg ?? 0);
  const pitch = Number(values.pitch_deg ?? 0);
  const fov = Number(values.h_fov_deg ?? 75);

  useEffect(() => {
    let alive = true;
    extFetch<{ panoramaCount?: number }>(app.id, "info")
      .then((res) => {
        if (alive && typeof res.panoramaCount === "number") {
          setServerCount(res.panoramaCount);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [app.id, outputs.length]);

  const activePanorama =
    outputs.find((o) => o.id === selectedId) ?? outputs[0] ?? null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      <div className="head-bar" style={{ marginBottom: 0 }}>
        <h1 className="head-title" style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <Compass size={20} color="#a9c292" />
          <span>{app.name}</span>
        </h1>
        {serverCount !== null && (
          <span className="pill pill-sm" style={{ fontFamily: "var(--font-mono)" }}>
            {serverCount} panorama{serverCount === 1 ? "" : "s"}
          </span>
        )}
      </div>

      {activePanorama ? (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 18, alignItems: "flex-start" }}>
          <div style={{ flex: "1 1 560px", minWidth: 280 }}>
            <EquirectViewer
              src={activePanorama.url}
              yaw={yaw}
              pitch={pitch}
              fov={fov}
              onCameraChange={({ yaw: ny, pitch: np, fov: nf }) => {
                onChange("yaw_deg", ny);
                onChange("pitch_deg", np);
                onChange("h_fov_deg", nf);
              }}
            />
          </div>
          <div
            className="surface"
            style={{
              flex: "0 0 260px",
              padding: 16,
              borderRadius: 16,
              border: "1px solid var(--line)",
              display: "flex",
              flexDirection: "column",
              gap: 12,
            }}
          >
            <RangeSlider
              label="Yaw"
              value={yaw}
              min={-180}
              max={180}
              step={1}
              displayValue={`${yaw}°`}
              onChange={(v) => onChange("yaw_deg", v)}
            />
            <RangeSlider
              label="Pitch"
              value={pitch}
              min={-90}
              max={90}
              step={1}
              displayValue={`${pitch}°`}
              onChange={(v) => onChange("pitch_deg", v)}
            />
            <RangeSlider
              label="FOV horizontal"
              value={fov}
              min={30}
              max={140}
              step={1}
              displayValue={`${fov}°`}
              onChange={(v) => onChange("h_fov_deg", v)}
            />
            <button
              type="button"
              className="pill pill-sm"
              onClick={() => onOpenPreview(activePanorama, outputs)}
            >
              Abrir em tela cheia
            </button>
          </div>
        </div>
      ) : (
        <div
          className="surface"
          style={{
            padding: "28px 24px",
            borderRadius: 18,
            border: "1px solid var(--line)",
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--sage)" }}>
            <Compass size={18} />
            <strong>Viewer 360° ERP pronto</strong>
          </div>
          <span style={{ color: "var(--ink-muted)", fontSize: 13 }}>
            Anexe uma foto base no composer, descreva o ambiente ao redor e gere para inspecionar o panorama equiretangular interativo aqui.
          </span>
        </div>
      )}

      <GalleryByDate
        outputs={outputs}
        activeJobs={activeJobs}
        failedJobs={failedJobs}
        appsById={appsById}
        emptyTitle="Sem panoramas ainda"
        emptyText="Envie uma imagem base e gere seu primeiro panorama 360°."
        onSelectOutput={(output) => {
          setSelectedId(output.id);
          onOpenPreview(output, outputs);
        }}
        onToggleFavorite={onToggleFavorite}
        onCancelJob={onCancelJob}
        onRetryJob={onRetryJob}
      />
    </div>
  );
}

function PanoramaPreviewTab({ output }: ExtensionPreviewProps) {
  const [cam, setCam] = useState({
    yaw: Number(output.params?.yaw_deg ?? 0),
    pitch: Number(output.params?.pitch_deg ?? 0),
    fov: Number(output.params?.h_fov_deg ?? 75),
  });
  return (
    <EquirectViewer
      src={output.url}
      yaw={cam.yaw}
      pitch={cam.pitch}
      fov={cam.fov}
      compact
      onCameraChange={setCam}
    />
  );
}

function PanoramaInspectorSlot({ onChange }: ExtensionInspectorProps) {
  return (
    <button
      type="button"
      className="pill pill-sm"
      onClick={() => {
        onChange("yaw_deg", 0);
        onChange("pitch_deg", 0);
        onChange("h_fov_deg", 75);
      }}
    >
      <RotateCcw size={12} />
      <span>Resetar câmera 360°</span>
    </button>
  );
}

export default defineUIExtension({
  Workspace: PanoramaWorkspace,
  PreviewTab: PanoramaPreviewTab,
  InspectorSlot: PanoramaInspectorSlot,
  previewTabLabel: "Visualizar em 360°",
});
