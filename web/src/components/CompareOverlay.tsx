import { MoveHorizontal } from "lucide-react";
import { useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";

interface CompareOverlayProps {
  splitPos: number;
  onSplitChange: (pos: number) => void;
  beforeLabel?: string;
  afterLabel?: string;
  children: ReactNode;
}

function clampSplit(clientX: number, rect: DOMRect): number {
  if (rect.width <= 0) return 50;
  return Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100));
}

export function CompareOverlay({
  splitPos,
  onSplitChange,
  beforeLabel = "Antes",
  afterLabel = "Depois",
  children,
}: CompareOverlayProps) {
  const draggingRef = useRef(false);

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    // Allow middle-click (button 1) to bubble up so parent canvases can pan while comparing.
    if (e.pointerType === "mouse" && e.button !== 0) {
      if (e.button === 1) e.preventDefault();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    draggingRef.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events
    }
    onSplitChange(clampSplit(e.clientX, e.currentTarget.getBoundingClientRect()));
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    e.stopPropagation();
    onSplitChange(clampSplit(e.clientX, e.currentTarget.getBoundingClientRect()));
  };

  const endDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    e.stopPropagation();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  };

  return (
    <div
      className="compare-overlay"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => {
        if (e.button === 1) e.preventDefault();
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={() => {
        draggingRef.current = false;
      }}
    >
      <div
        className="compare-clip"
        style={{ clipPath: `inset(0 ${100 - splitPos}% 0 0)` }}
      >
        {children}
      </div>
      <div className="compare-divider" style={{ left: `${splitPos}%` }}>
        <span className="compare-handle" aria-hidden="true">
          <MoveHorizontal size={14} />
        </span>
      </div>
      <span className="compare-badge before">{beforeLabel}</span>
      <span className="compare-badge after">{afterLabel}</span>
      <input
        type="range"
        min={0}
        max={100}
        value={splitPos}
        onChange={(e) => onSplitChange(Number(e.target.value))}
        className="compare-slider"
        aria-label="Comparar antes e depois"
      />
    </div>
  );
}
