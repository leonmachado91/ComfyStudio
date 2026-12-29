import { AlertTriangle, Columns2, ImagePlus, Plus, X } from "lucide-react";
import { useEffect, useState, type RefObject } from "react";
import { ComparePicker } from "../components/ComparePicker";
import { EditToolRail, type EditTool } from "../components/edit/EditToolRail";
import { MaskCanvas, type MaskCanvasHandle } from "../components/edit/MaskCanvas";
import { MediaSourcePicker } from "../components/MediaSourcePicker";
import type { JobRecord, MediaRef, OutputArtifact } from "../types";

export interface EditHistoryItem {
  id: string;
  kind: "initial" | "result";
  label: string;
  url: string;
  fileName: string;
  mimeType: string;
  uploadRef?: MediaRef;
  output?: OutputArtifact;
  width?: number;
  height?: number;
  parentUrl?: string;
}

interface EditWorkspaceProps {
  activeAppId?: string;
  history: EditHistoryItem[];
  galleryOutputs: OutputArtifact[];
  selectedId: string | null;
  initialMaskUrl?: string | null;
  activeJob: JobRecord | null;
  baseMaxMp: number;
  compareOpen: boolean;
  maskCanvasRef: RefObject<MaskCanvasHandle | null>;
  onUploadSource: (file: File) => void;
  onPickGalleryOutput: (output: OutputArtifact) => void;
  onPickUploadSource: (upload: MediaRef) => void;
  onClearSession: () => void;
  onSelectHistoryItem: (id: string) => void;
  onToggleCompare: (open: boolean) => void;
  onMaskChange: (hasMask: boolean) => void;
  onInitialMaskLoaded?: () => void;
  onQuickBaseMp: (mp: string) => void;
  onCancelJob: (jobId: string) => void;
}

export function EditWorkspace({
  activeAppId,
  history,
  galleryOutputs,
  selectedId,
  initialMaskUrl,
  activeJob,
  baseMaxMp,
  compareOpen,
  maskCanvasRef,
  onUploadSource,
  onPickGalleryOutput,
  onPickUploadSource,
  onClearSession,
  onSelectHistoryItem,
  onToggleCompare,
  onMaskChange,
  onInitialMaskLoaded,
  onQuickBaseMp,
  onCancelJob,
}: EditWorkspaceProps) {
  const [tool, setTool] = useState<EditTool>("brush");
  const [brushSize, setBrushSize] = useState(56);
  const [brushHardness, setBrushHardness] = useState(0.55);
  const [showMask, setShowMask] = useState(true);
  const [dragOver, setDragOver] = useState(false);
  const [sourcePickerOpen, setSourcePickerOpen] = useState(false);
  const [customBeforeUrl, setCustomBeforeUrl] = useState<string | null>(null);
  const [comparePickerOpen, setComparePickerOpen] = useState(false);
  useEffect(() => {
    if (!customBeforeUrl?.startsWith("blob:")) return;
    return () => URL.revokeObjectURL(customBeforeUrl);
  }, [customBeforeUrl]);
  const [maskState, setMaskState] = useState<{
    hasMask: boolean;
    canUndo: boolean;
    canRedo: boolean;
    naturalW: number;
    naturalH: number;
    maskedUrls?: string[];
  }>({
    hasMask: false,
    canUndo: false,
    canRedo: false,
    naturalW: 0,
    naturalH: 0,
    maskedUrls: [],
  });

  const sessionKey = history[0]?.id ?? null;
  const activeItem = history.find((h) => h.id === selectedId) ?? history[history.length - 1] ?? null;
  const effectiveBeforeUrl = customBeforeUrl ?? activeItem?.parentUrl ?? undefined;
  const canCompare = Boolean(activeItem && (effectiveBeforeUrl || galleryOutputs.length > 0));
  const maskedUrlSet = new Set(maskState.maskedUrls ?? []);

  useEffect(() => {
    onMaskChange(maskState.hasMask);
  }, [maskState.hasMask, onMaskChange]);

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
          const file = item.getAsFile();
          if (file) onUploadSource(file);
          break;
        }
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        (e.target instanceof HTMLElement && e.target.isContentEditable)
      ) {
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) maskCanvasRef.current?.redo();
        else maskCanvasRef.current?.undo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        maskCanvasRef.current?.redo();
        return;
      }
      if (e.key.toLowerCase() === "b") {
        onToggleCompare(false);
        setTool("brush");
      } else if (e.key.toLowerCase() === "e") {
        onToggleCompare(false);
        setTool("eraser");
      } else if (e.key.toLowerCase() === "h") {
        setTool("hand");
      }
    };
    window.addEventListener("paste", onPaste);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("paste", onPaste);
      window.removeEventListener("keydown", onKey);
    };
  }, [maskCanvasRef, onToggleCompare, onUploadSource]);

  const widthPx = maskState.naturalW || activeItem?.width || 0;
  const heightPx = maskState.naturalH || activeItem?.height || 0;
  const baseMp = widthPx > 0 && heightPx > 0 ? (widthPx * heightPx) / 1_000_000 : 0;
  const showVramWarn = Boolean(activeItem && baseMaxMp <= 0 && baseMp > 2.5);

  return (
    <div
      className={`edit-workspace ${!activeItem ? "is-picking" : ""} ${dragOver ? "drag-over" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        if (!dragOver) setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const file = Array.from(e.dataTransfer.files ?? []).find((f) => f.type.startsWith("image/"));
        if (file) onUploadSource(file);
      }}
    >
      {!activeItem ? (
        <div className="workspace-picker-stage">
          <MediaSourcePicker
            kind="image"
            inline
            title="Editar imagem"
            outputs={galleryOutputs}
            preferredAppId={activeAppId}
            onUploadFile={onUploadSource}
            onPickOutput={onPickGalleryOutput}
            onPickUpload={onPickUploadSource}
          />
        </div>
      ) : (
        <>
          <MaskCanvas
            ref={maskCanvasRef}
            imageUrl={activeItem.url}
            sessionKey={sessionKey}
            beforeUrl={effectiveBeforeUrl}
            initialMaskUrl={initialMaskUrl}
            compareOpen={compareOpen && Boolean(effectiveBeforeUrl)}
            imageWidth={activeItem.width}
            imageHeight={activeItem.height}
            tool={tool}
            brushSize={brushSize}
            brushHardness={brushHardness}
            showMask={showMask}
            activeJob={activeJob}
            onInitialMaskLoaded={onInitialMaskLoaded}
            onCancelJob={onCancelJob}
            onStateChange={setMaskState}
          />

          <div className="edit-top-hud">
            {canCompare && !activeJob && (
              <div className="compare-hud-wrap">
                <button
                  type="button"
                  className={`edit-compare-pill surface icon-only ${compareOpen ? "active" : ""}`}
                  title={compareOpen ? "Voltar ao canvas" : "Comparar antes / depois"}
                  aria-label={compareOpen ? "Voltar ao canvas" : "Comparar antes e depois"}
                  onClick={() => {
                    if (effectiveBeforeUrl) {
                      onToggleCompare(!compareOpen);
                    } else {
                      setComparePickerOpen((v) => !v);
                    }
                  }}
                >
                  <Columns2 size={15} />
                </button>
                <button
                  type="button"
                  className="edit-compare-pill surface icon-only"
                  title="Escolher imagem de comparação"
                  aria-label="Escolher imagem de comparação"
                  onClick={() => setComparePickerOpen((v) => !v)}
                >
                  <ImagePlus size={14} />
                </button>
                {comparePickerOpen && (
                  <ComparePicker
                    galleryOutputs={galleryOutputs}
                    excludeId={activeItem.output?.id}
                    defaultLabel="Estado anterior"
                    defaultUrl={activeItem.parentUrl}
                    placement="below"
                    onPickUrl={(url) => {
                      setCustomBeforeUrl(url === activeItem.parentUrl ? null : url);
                      onToggleCompare(true);
                    }}
                    onClose={() => setComparePickerOpen(false)}
                  />
                )}
              </div>
            )}

            {showVramWarn && (
              <div className="vram-warn surface" role="status">
                <AlertTriangle size={13} />
                <span>{baseMp.toFixed(1)} MP · 8 GB</span>
                <button type="button" className="vram-quick" title="Limitar base para 2 MP" onClick={() => onQuickBaseMp("2")}>
                  2 MP
                </button>
              </div>
            )}
          </div>

          <div className="edit-history-dock surface" aria-label="Histórico de edições">
            {history.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`eh-thumb ${activeItem.id === item.id ? "active" : ""}`}
                title={
                  (item.kind === "initial" ? "Imagem inicial (base)" : `Edição ${item.label}`) +
                  (maskedUrlSet.has(item.url) ? " · com máscara" : "")
                }
                onClick={() => {
                  onSelectHistoryItem(item.id);
                  if (!item.parentUrl) onToggleCompare(false);
                }}
              >
                <img src={item.url} alt={item.label} />
                {maskedUrlSet.has(item.url) && <i className="eh-mask-dot" aria-label="Com máscara" />}
                <span>{item.label}</span>
              </button>
            ))}
            <button
              type="button"
              className="eh-add"
              title="Trocar imagem base"
              aria-label="Trocar imagem base"
              onClick={() => setSourcePickerOpen(true)}
            >
              <Plus size={14} />
            </button>
            <button
              type="button"
              className="eh-add"
              title="Limpar sessão"
              aria-label="Limpar sessão"
              onClick={onClearSession}
            >
              <X size={14} />
            </button>
          </div>
        </>
      )}

      {sourcePickerOpen && (
        <MediaSourcePicker
          kind="image"
          title="Escolher imagem base"
          outputs={galleryOutputs}
          preferredAppId={activeAppId}
          onUploadFile={onUploadSource}
          onPickOutput={onPickGalleryOutput}
          onPickUpload={onPickUploadSource}
          onClose={() => setSourcePickerOpen(false)}
        />
      )}

      {activeItem && (
        <EditToolRail
          tool={tool}
          brushSize={brushSize}
          brushHardness={brushHardness}
          showMask={showMask}
          canUndo={maskState.canUndo}
          canRedo={maskState.canRedo}
          hasMask={maskState.hasMask}
          hasSource={Boolean(activeItem)}
          canCompare={canCompare}
          compareOpen={compareOpen && canCompare}
          onSelectTool={(t) => {
            if (compareOpen) onToggleCompare(false);
            setTool(t);
          }}
          onBrushSizeChange={setBrushSize}
          onBrushHardnessChange={setBrushHardness}
          onToggleShowMask={() => setShowMask((v) => !v)}
          onUndo={() => maskCanvasRef.current?.undo()}
          onRedo={() => maskCanvasRef.current?.redo()}
          onInvertMask={() => maskCanvasRef.current?.invert()}
          onClearMask={() => maskCanvasRef.current?.clear()}
          onToggleCompare={() => {
            if (effectiveBeforeUrl) {
              onToggleCompare(!compareOpen);
            } else {
              setComparePickerOpen((v) => !v);
            }
          }}
          onFitZoom={() => maskCanvasRef.current?.fit()}
        />
      )}
    </div>
  );
}
