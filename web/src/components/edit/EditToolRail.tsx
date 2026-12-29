import {
  Brush,
  Columns2,
  Contrast,
  Eraser,
  Eye,
  EyeOff,
  Hand,
  Maximize2,
  Redo2,
  Trash2,
  Undo2,
} from "lucide-react";
import { useState } from "react";
import { RangeSlider } from "../RangeSlider";

export type EditTool = "hand" | "brush" | "eraser";

interface EditToolRailProps {
  tool: EditTool;
  brushSize: number;
  brushHardness: number;
  showMask: boolean;
  canUndo: boolean;
  canRedo: boolean;
  hasMask: boolean;
  hasSource: boolean;
  canCompare: boolean;
  compareOpen: boolean;
  onSelectTool: (tool: EditTool) => void;
  onBrushSizeChange: (size: number) => void;
  onBrushHardnessChange: (hardness: number) => void;
  onToggleShowMask: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onInvertMask: () => void;
  onClearMask: () => void;
  onToggleCompare: () => void;
  onFitZoom: () => void;
}

export function EditToolRail({
  tool,
  brushSize,
  brushHardness,
  showMask,
  canUndo,
  canRedo,
  hasMask,
  hasSource,
  canCompare,
  compareOpen,
  onSelectTool,
  onBrushSizeChange,
  onBrushHardnessChange,
  onToggleShowMask,
  onUndo,
  onRedo,
  onInvertMask,
  onClearMask,
  onToggleCompare,
  onFitZoom,
}: EditToolRailProps) {
  const [brushPopOpen, setBrushPopOpen] = useState(false);

  const handleToolClick = (next: EditTool) => {
    if (next === "brush" || next === "eraser") {
      if (tool === next && !compareOpen) {
        setBrushPopOpen((v) => !v);
      } else {
        onSelectTool(next);
        setBrushPopOpen(true);
      }
    } else {
      onSelectTool(next);
      setBrushPopOpen(false);
    }
  };

  return (
    <aside className={`edit-rail surface ${brushPopOpen ? "pop-open" : ""}`} aria-label="Ferramentas de edição">
      {(tool === "brush" || tool === "eraser") && brushPopOpen && hasSource && !compareOpen && (
        <div className="brush-pop surface" role="dialog" aria-label="Ajustes do pincel">
          <RangeSlider
            label="Tamanho"
            value={brushSize}
            min={6}
            max={260}
            step={2}
            displayValue={`${brushSize}`}
            onChange={onBrushSizeChange}
          />
          <RangeSlider
            label="Dureza"
            value={Math.round(brushHardness * 100)}
            min={0}
            max={100}
            step={5}
            displayValue={`${Math.round(brushHardness * 100)}%`}
            onChange={(v) => onBrushHardnessChange(v / 100)}
          />
        </div>
      )}

      <button
        type="button"
        className={`rail-btn ${tool === "hand" && !compareOpen ? "active" : ""}`}
        aria-label="Mover e zoom (H)"
        data-tip="Mover (H)"
        disabled={!hasSource}
        onClick={() => handleToolClick("hand")}
      >
        <Hand size={17} />
      </button>

      <button
        type="button"
        className={`rail-btn ${tool === "brush" && !compareOpen ? "active" : ""}`}
        aria-label="Pincel de máscara (B)"
        data-tip="Pincel (B)"
        disabled={!hasSource}
        onClick={() => handleToolClick("brush")}
      >
        <Brush size={17} />
      </button>

      <button
        type="button"
        className={`rail-btn ${tool === "eraser" && !compareOpen ? "active" : ""}`}
        aria-label="Borracha (E)"
        data-tip="Borracha (E)"
        disabled={!hasSource}
        onClick={() => handleToolClick("eraser")}
      >
        <Eraser size={17} />
      </button>

      <div className="rail-sep" />

      <button
        type="button"
        className="rail-btn"
        aria-label="Desfazer (Ctrl+Z)"
        data-tip="Desfazer"
        disabled={!canUndo || compareOpen}
        onClick={onUndo}
      >
        <Undo2 size={16} />
      </button>

      <button
        type="button"
        className="rail-btn"
        aria-label="Refazer (Ctrl+Shift+Z)"
        data-tip="Refazer"
        disabled={!canRedo || compareOpen}
        onClick={onRedo}
      >
        <Redo2 size={16} />
      </button>

      <button
        type="button"
        className="rail-btn"
        aria-label="Inverter máscara"
        data-tip="Inverter máscara"
        disabled={!hasSource || compareOpen}
        onClick={onInvertMask}
      >
        <Contrast size={16} />
      </button>

      <button
        type="button"
        className={`rail-btn ${!showMask && hasMask ? "active" : ""}`}
        aria-label={showMask ? "Ocultar máscara" : "Mostrar máscara"}
        data-tip={showMask ? "Ocultar máscara" : "Mostrar máscara"}
        disabled={!hasMask || compareOpen}
        onClick={onToggleShowMask}
      >
        {showMask ? <Eye size={16} /> : <EyeOff size={16} />}
      </button>

      <button
        type="button"
        className="rail-btn"
        aria-label="Limpar máscara"
        data-tip="Limpar máscara"
        disabled={!hasMask || compareOpen}
        onClick={onClearMask}
      >
        <Trash2 size={16} />
      </button>

      <div className="rail-sep" />

      <button
        type="button"
        className={`rail-btn ${compareOpen ? "active" : ""}`}
        aria-label="Comparar antes e depois"
        data-tip="Antes / Depois"
        disabled={!canCompare}
        onClick={onToggleCompare}
      >
        <Columns2 size={16} />
      </button>

      <button
        type="button"
        className="rail-btn"
        aria-label="Ajustar zoom à tela"
        data-tip="Ajustar zoom"
        disabled={!hasSource}
        onClick={onFitZoom}
      >
        <Maximize2 size={15} />
      </button>
    </aside>
  );
}
