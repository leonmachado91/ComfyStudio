import { Clock, Dices, Maximize2, Zap } from "lucide-react";
import type { ComponentType } from "react";
import { ExtensionErrorBoundary } from "../../extensions/ExtensionErrorBoundary";
import type { ExtensionInspectorProps } from "../../extensions/sdk";
import type { ParamDeclaration, SelectOption, StudioApp } from "../../types";
import { RangeSlider } from "../RangeSlider";

function normalizeOptions(raw: Array<string | SelectOption> | undefined): SelectOption[] {
  if (!raw) return [];
  return raw.map((opt) => (typeof opt === "string" ? { value: opt, label: opt } : opt));
}

interface ComposerParamsPopoverProps {
  app: StudioApp;
  values: Record<string, unknown>;
  paramsTab: "general" | "advanced";
  familyVariants: StudioApp[];
  generalSelects: ParamDeclaration[];
  generalSliders: ParamDeclaration[];
  advancedSelects: ParamDeclaration[];
  advancedSliders: ParamDeclaration[];
  advancedToggles: ParamDeclaration[];
  seedParam?: ParamDeclaration;
  activeRefMaxMp: number;
  hasMask: boolean;
  comfyUrl?: string;
  inspectorSlot?: ComponentType<ExtensionInspectorProps>;
  onChangeTab: (tab: "general" | "advanced") => void;
  onSelectApp: (appId: string) => void;
  onChange: (key: string, value: unknown) => void;
}

const OUTPAINT_MP_OPTIONS = [
  { label: "1.5 MP", value: 1.5 },
  { label: "2.0 MP", value: 2.0 },
  { label: "3.0 MP", value: 3.0 },
  { label: "4.0 MP", value: 4.0 },
  { label: "Orig", value: 0 },
];

const REF_MP_OPTIONS = [
  { label: "0.5 MP", value: 0.5 },
  { label: "1.0 MP", value: 1.0 },
  { label: "1.5 MP", value: 1.5 },
  { label: "2.0 MP", value: 2.0 },
  { label: "Orig", value: 0 },
];

export function ComposerParamsPopover({
  app,
  values,
  paramsTab,
  familyVariants,
  generalSelects,
  generalSliders,
  advancedSelects,
  advancedSliders,
  advancedToggles,
  seedParam,
  activeRefMaxMp,
  hasMask,
  comfyUrl,
  inspectorSlot: InspectorSlot,
  onChangeTab,
  onSelectApp,
  onChange,
}: ComposerParamsPopoverProps) {
  return (
    <div className="popover surface pop-params" role="dialog" aria-label="Parâmetros">
      <div className="pop-tabs">
        <button
          type="button"
          className={`pop-tab ${paramsTab === "general" ? "active" : ""}`}
          onClick={() => onChangeTab("general")}
        >
          Geral
        </button>
        <button
          type="button"
          className={`pop-tab ${paramsTab === "advanced" ? "active" : ""}`}
          onClick={() => onChangeTab("advanced")}
        >
          Avançado
        </button>
      </div>

      {paramsTab === "general" ? (
        <div className="pop-stack">
          {generalSelects.map((param) => {
            const opts = normalizeOptions(param.options);
            const val = String(values[param.key] ?? param.default ?? "");
            return (
              <div className="adv-block" key={param.key}>
                <span className="meta-k">{param.label}</span>
                <div className="chip-list">
                  {opts.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={`pill pill-sm ${val === opt.value ? "active" : ""}`}
                      onClick={() => onChange(param.key, opt.value)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}

          {generalSliders.map((param) => {
            const val = Number(values[param.key] ?? param.default ?? 0);
            const isMp = param.key === "megapixels";
            const isSeconds = param.key === "seconds";
            return (
              <RangeSlider
                key={param.key}
                icon={
                  isMp ? (
                    <Maximize2 size={12} />
                  ) : isSeconds ? (
                    <Clock size={12} />
                  ) : undefined
                }
                label={param.label}
                value={val}
                min={param.min ?? 0}
                max={param.max ?? 10}
                step={param.step ?? 1}
                suffix={isMp ? "MP" : isSeconds ? "s" : ""}
                displayValue={
                  Number.isInteger(param.step ?? 1)
                    ? String(Math.round(val))
                    : (param.step ?? 0.1) < 0.1
                      ? val.toFixed(2)
                      : val.toFixed(1)
                }
                onChange={(v) => onChange(param.key, v)}
              />
            );
          })}

          {seedParam && (
            <div className="ctrl-pair">
              <span className="lock-label">
                <Dices size={13} />
                <span>Seed</span>
              </span>
              <div className="seed-inline">
                <input
                  className="seed-input"
                  type="number"
                  value={Number(values.seed ?? -1)}
                  onChange={(e) => onChange("seed", Number(e.target.value))}
                  placeholder="auto"
                />
                <button
                  type="button"
                  className="seed-rand-btn"
                  title="Aleatória"
                  aria-label="Seed aleatória"
                  onClick={() => onChange("seed", -1)}
                >
                  <Dices size={12} />
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="pop-stack">
          {familyVariants.length > 1 && (
            <div className="adv-block">
              <span className="meta-k">Variação do modelo</span>
              <div className="chip-list">
                {familyVariants.map((variant) => (
                  <button
                    key={variant.id}
                    type="button"
                    className={`pill pill-sm ${variant.id === app.id ? "active" : ""}`}
                    onClick={() => onSelectApp(variant.id)}
                  >
                    {variant.variant_label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {advancedSelects.map((param) => {
            const opts = normalizeOptions(param.options);
            const val = String(values[param.key] ?? param.default ?? "");
            return (
              <div className="adv-block" key={param.key}>
                <span className="meta-k">{param.label}</span>
                <div className="chip-list">
                  {opts.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={`pill pill-sm ${val === opt.value ? "active" : ""}`}
                      onClick={() => onChange(param.key, opt.value)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}

          {advancedSliders.map((param) => {
            const val = Number(values[param.key] ?? param.default ?? 0);
            return (
              <RangeSlider
                key={param.key}
                label={param.label}
                value={val}
                min={param.min ?? 0}
                max={param.max ?? 10}
                step={param.step ?? 1}
                displayValue={
                  Number.isInteger(param.step ?? 1)
                    ? String(val)
                    : (param.step ?? 0.1) < 0.1
                      ? val.toFixed(2)
                      : val.toFixed(1)
                }
                onChange={(v) => onChange(param.key, v)}
              />
            );
          })}

          {app.has_outpaint && (() => {
            const maxMpParam = app.params.find((p) => p.key === "outpaint_max_mp");
            const activeMaxMp =
              values.outpaint_max_mp !== undefined
                ? Number(values.outpaint_max_mp)
                : Number(maxMpParam?.default ?? 0);
            return (
              <div className="adv-block">
                <span className="meta-k">Limite de resolução (outpaint)</span>
                <div className="chip-list">
                  {OUTPAINT_MP_OPTIONS.map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      className={`pill pill-sm ${Math.abs(activeMaxMp - opt.value) < 0.01 ? "active" : ""}`}
                      onClick={() => onChange("outpaint_max_mp", opt.value)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            );
          })()}

          {app.has_media_refs && (
            <div className="adv-block">
              <span className="meta-k">Resolução das refs</span>
              <div className="chip-list">
                {REF_MP_OPTIONS.map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    className={`pill pill-sm ${Math.abs(activeRefMaxMp - opt.value) < 0.01 ? "active" : ""}`}
                    onClick={() => onChange("ref_max_mp", opt.value)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {advancedToggles.map((param) => {
            const isOn = Boolean(values[param.key] ?? param.default);
            const blockedByMask = param.key === "snapback" && hasMask;
            return (
              <div className="adv-toggle-wrap" key={param.key}>
                <div className="ctrl-pair">
                  <span className={`lock-label ${blockedByMask ? "muted" : ""}`}>
                    <Zap size={13} />
                    <span>{param.label}</span>
                  </span>
                  <button
                    type="button"
                    className={`tg ${isOn && !blockedByMask ? "on" : ""}`}
                    role="switch"
                    aria-checked={isOn && !blockedByMask}
                    aria-label={param.label}
                    disabled={blockedByMask}
                    onClick={() => onChange(param.key, !isOn)}
                  >
                    <span className="tg-k" />
                  </button>
                </div>
                {blockedByMask && (
                  <span className="mask-note">Snapback ignorado com máscara ativa</span>
                )}
              </div>
            );
          })}

          {InspectorSlot && (
            <div className="adv-block">
              <ExtensionErrorBoundary appId={app.id} slot="inspector" comfyUrl={comfyUrl}>
                <InspectorSlot app={app} values={values} onChange={onChange} />
              </ExtensionErrorBoundary>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
