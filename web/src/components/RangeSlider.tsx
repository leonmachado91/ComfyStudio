import { useEffect, useState, type ReactNode } from "react";

interface RangeSliderProps {
  icon?: ReactNode;
  label?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  displayValue?: string;
  editable?: boolean;
  suffix?: string;
  onChange: (value: number) => void;
}

function decimalsForStep(step: number): number {
  if (Number.isInteger(step)) return 0;
  const s = String(step);
  const dot = s.indexOf(".");
  return dot >= 0 ? s.length - dot - 1 : 1;
}

function roundToPrecision(n: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(n * factor) / factor;
}

export function RangeSlider({
  icon,
  label,
  value,
  min,
  max,
  step,
  displayValue,
  editable = true,
  suffix = "",
  onChange,
}: RangeSliderProps) {
  const decimals = decimalsForStep(step);
  const safeVal = Number.isFinite(value) ? value : min;
  const clamped = Math.max(min, Math.min(max, safeVal));
  const pct = max > min ? ((clamped - min) / (max - min)) * 100 : 0;

  const [draft, setDraft] = useState(
    decimals > 0 ? roundToPrecision(safeVal, Math.max(decimals, 2)).toString() : String(Math.round(safeVal)),
  );
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (!editing) {
      setDraft(
        decimals > 0 ? roundToPrecision(safeVal, Math.max(decimals, 2)).toString() : String(Math.round(safeVal)),
      );
    }
  }, [safeVal, decimals, editing]);

  const commitDraft = (raw: string) => {
    const normalized = raw.replace(",", ".").trim();
    if (!normalized) {
      setEditing(false);
      return;
    }
    const parsed = Number(normalized);
    if (Number.isFinite(parsed)) {
      const next = Math.max(min, Math.min(max, parsed));
      onChange(decimals === 0 ? Math.round(next) : roundToPrecision(next, 2));
    }
    setEditing(false);
  };

  return (
    <div className="sl-row" title={label}>
      {(icon || label) && (
        <span className={label ? "sl-label-wrap" : "sl-ic"}>
          {icon ? <span className="sl-ic-inline">{icon}</span> : null}
          {label ? <span className="sl-label">{label}</span> : null}
        </span>
      )}
      <div className="sl-track-wrap">
        <div className="sl-track">
          <div className="sl-fill" style={{ width: `${pct}%` }} />
          <div className="sl-knob" style={{ left: `${pct}%` }} />
        </div>
        <input
          className="sl-native"
          type="range"
          min={min}
          max={max}
          step={step}
          value={clamped}
          aria-label={label}
          onChange={(e) => {
            const next = Number(e.target.value);
            onChange(decimals === 0 ? Math.round(next) : roundToPrecision(next, 2));
          }}
        />
      </div>
      {editable ? (
        <label className="sl-val-edit" aria-label={label ? `Valor de ${label}` : "Valor"}>
          <input
            type="text"
            inputMode={decimals === 0 ? "numeric" : "decimal"}
            className="sl-num-input"
            value={editing ? draft : (displayValue ? displayValue.replace(/[^0-9.,-]/g, "") : draft)}
            onFocus={(e) => {
              setEditing(true);
              setDraft(
                decimals > 0
                  ? roundToPrecision(safeVal, Math.max(decimals, 2)).toString()
                  : String(Math.round(safeVal)),
              );
              e.currentTarget.select();
            }}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={(e) => commitDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.currentTarget.blur();
              } else if (e.key === "Escape") {
                setEditing(false);
                e.currentTarget.blur();
              }
            }}
          />
          {suffix ? <span className="sl-suffix">{suffix}</span> : null}
        </label>
      ) : (
        <span className="sl-val">{displayValue ?? String(value)}</span>
      )}
    </div>
  );
}
