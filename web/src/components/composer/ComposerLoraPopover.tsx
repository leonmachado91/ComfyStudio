import { Layers, Plus, X } from "lucide-react";
import type { LoraItem, LoraSelection } from "../../types";
import { RangeSlider } from "../RangeSlider";

interface ComposerLoraPopoverProps {
  loras: LoraSelection[];
  filteredLoras: LoraItem[];
  loraMetaByName: Map<string, LoraItem>;
  loraQuery: string;
  onQueryChange: (q: string) => void;
  onToggleLora: (name: string) => void;
  onUpdateStrength: (name: string, strength: number) => void;
}

export function ComposerLoraPopover({
  loras,
  filteredLoras,
  loraMetaByName,
  loraQuery,
  onQueryChange,
  onToggleLora,
  onUpdateStrength,
}: ComposerLoraPopoverProps) {
  return (
    <div className="popover surface pop-lora" role="dialog" aria-label="LoRAs">
      <div className="pop-h">
        <span className="pop-h-left">
          <Layers size={13} />
          <span>LoRAs</span>
        </span>
        <span className="l-val">{loras.length}</span>
      </div>
      <input
        className="text-input pop-search"
        placeholder="Buscar LoRA…"
        value={loraQuery}
        onChange={(e) => onQueryChange(e.target.value)}
      />
      <div className="pop-scroll">
        {loras.map((sel) => {
          const meta = loraMetaByName.get(sel.name);
          return (
            <div className="l-row active" key={sel.name}>
              <div className="l-thumb" onClick={() => onToggleLora(sel.name)} title="Remover">
                {meta?.previewUrl ? (
                  <img src={meta.previewUrl} alt="" />
                ) : (
                  <Layers size={14} />
                )}
              </div>
              <div className="l-body">
                <div className="l-top">
                  <span className="l-title">
                    {meta?.label ?? sel.name.split(/[\\/]/).pop()}
                  </span>
                  <button
                    type="button"
                    className="l-remove"
                    onClick={() => onToggleLora(sel.name)}
                    aria-label="Remover LoRA"
                  >
                    <X size={12} />
                  </button>
                </div>
                <RangeSlider
                  value={sel.strength_model}
                  min={-1}
                  max={2}
                  step={0.05}
                  displayValue={sel.strength_model.toFixed(2)}
                  onChange={(v) => onUpdateStrength(sel.name, v)}
                />
              </div>
            </div>
          );
        })}

        {filteredLoras.map((item) => {
          if (loras.some((l) => l.name === item.name)) return null;
          return (
            <button
              type="button"
              className="l-row"
              key={item.name}
              onClick={() => onToggleLora(item.name)}
            >
              <div className="l-thumb">
                {item.previewUrl ? (
                  <img src={item.previewUrl} alt="" loading="lazy" />
                ) : (
                  <Layers size={14} />
                )}
              </div>
              <div className="l-body">
                <div className="l-top">
                  <span className="l-title" title={item.name}>
                    {item.label ?? item.name.split(/[\\/]/).pop()}
                  </span>
                  <Plus size={13} className="l-add-ic" />
                </div>
              </div>
            </button>
          );
        })}
        {filteredLoras.length === 0 && (
          <div className="queue-sub" style={{ padding: "8px 4px" }}>
            Nenhuma LoRA encontrada.
          </div>
        )}
      </div>
    </div>
  );
}
