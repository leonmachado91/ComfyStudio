import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  FolderOpen,
  Globe,
  KeyRound,
  Pencil,
  RefreshCw,
  Server,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../api";
import type { AppMetricEstimate, HealthInfo, StudioApp, StudioSettings } from "../types";
import { formatDurationCompact, formatStepRate } from "../utils/metrics";

export type SettingsTabId = "refine" | "comfy" | "civitai" | "tailscale" | "folders" | "diagnostics";

interface SettingsModalProps {
  health: HealthInfo | null;
  apps: StudioApp[];
  initialTab?: SettingsTabId;
  onClose: () => void;
  onAppsUpdated: (apps: StudioApp[]) => void;
  onEditApp?: (app: StudioApp) => void;
  onSettingsSaved: (settings: StudioSettings) => void;
}

const REF_PRESETS = [
  { label: "0.5", value: 0.5 },
  { label: "1.0", value: 1.0 },
  { label: "1.5", value: 1.5 },
  { label: "2.0", value: 2.0 },
  { label: "Orig", value: 0 },
];

export function SettingsModal({
  health,
  apps,
  initialTab = "refine",
  onClose,
  onAppsUpdated,
  onEditApp,
  onSettingsSaved,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTabId>(initialTab);
  const [settings, setSettings] = useState<StudioSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [testingRefine, setTestingRefine] = useState(false);
  const [revalidating, setRevalidating] = useState(false);
  const [metricsSummary, setMetricsSummary] = useState<AppMetricEstimate[]>([]);

  useEffect(() => {
    api
      .settings()
      .then((res) => setSettings(res.settings))
      .catch((err) => setStatusMsg({ kind: "err", text: err instanceof Error ? err.message : String(err) }));
  }, []);

  useEffect(() => {
    if (tab !== "diagnostics") return;
    api
      .metricsSummary()
      .then((res) => setMetricsSummary(res.estimates))
      .catch(() => {});
  }, [tab]);

  const handleSave = async () => {
    if (!settings) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      const res = await api.saveSettings(settings);
      setSettings(res.settings);
      onSettingsSaved(res.settings);
      setStatusMsg({ kind: "ok", text: "Configurações salvas." });
    } catch (err) {
      setStatusMsg({ kind: "err", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleTestRefine = async () => {
    if (!settings) return;
    setTestingRefine(true);
    setStatusMsg(null);
    try {
      const res = await api.testRefine(settings.refine);
      setStatusMsg({ kind: "ok", text: `Conectado (${res.model}): ${res.sample}` });
    } catch (err) {
      setStatusMsg({ kind: "err", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setTestingRefine(false);
    }
  };

  const handleRevalidate = async () => {
    setRevalidating(true);
    setStatusMsg(null);
    try {
      const res = await api.revalidateApps();
      onAppsUpdated(res.apps);
      const ready = res.apps.filter((a) => a.status === "ready").length;
      setStatusMsg({ kind: "ok", text: `Validação concluída: ${ready}/${res.apps.length} apps prontos.` });
    } catch (err) {
      setStatusMsg({ kind: "err", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setRevalidating(false);
    }
  };

  const updateRefine = (patch: Partial<StudioSettings["refine"]>) => {
    setSettings((prev) => (prev ? { ...prev, refine: { ...prev.refine, ...patch } } : prev));
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const deviceLabel =
    health?.comfy.devices?.[0]?.name?.replace(/^cuda:\d+\s*/i, "").replace(/\s*:.*$/, "") ??
    "ComfyUI Local";

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Configurações">
      <div className="settings-modal surface" onClick={(e) => e.stopPropagation()}>
        <nav className="settings-nav" aria-label="Seções de configuração">
          <div className="m-title">Ajustes</div>
          <button
            type="button"
            className={`settings-tab ${tab === "refine" ? "active" : ""}`}
            onClick={() => setTab("refine")}
          >
            <Sparkles size={15} />
            <span>Refine LLM</span>
          </button>
          <button
            type="button"
            className={`settings-tab ${tab === "comfy" ? "active" : ""}`}
            onClick={() => setTab("comfy")}
          >
            <Server size={15} />
            <span>ComfyUI</span>
          </button>
          <button
            type="button"
            className={`settings-tab ${tab === "civitai" ? "active" : ""}`}
            onClick={() => setTab("civitai")}
          >
            <KeyRound size={15} />
            <span>Integrações</span>
          </button>
          <button
            type="button"
            className={`settings-tab ${tab === "tailscale" ? "active" : ""}`}
            onClick={() => setTab("tailscale")}
          >
            <Globe size={15} />
            <span>Tailscale</span>
          </button>
          <button
            type="button"
            className={`settings-tab ${tab === "folders" ? "active" : ""}`}
            onClick={() => setTab("folders")}
          >
            <FolderOpen size={15} />
            <span>Pastas</span>
          </button>
          <button
            type="button"
            className={`settings-tab ${tab === "diagnostics" ? "active" : ""}`}
            onClick={() => setTab("diagnostics")}
          >
            <Activity size={15} />
            <span>Diagnóstico</span>
          </button>
        </nav>

        <section className="settings-body">
          <div className="sec-title">
            <span>
              {tab === "refine" && "Refine de Prompt"}
              {tab === "comfy" && "ComfyUI & Referências"}
              {tab === "civitai" && "CivitAI & Hugging Face"}
              {tab === "tailscale" && "Tailscale"}
              {tab === "folders" && "Pastas"}
              {tab === "diagnostics" && "Diagnóstico"}
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              {tab === "comfy" && (
                <span className="status-inline">
                  <span className={`dot-ok ${health?.comfy.online ? "" : "offline"}`} />
                  <span>{health?.comfy.online ? "online" : "offline"}</span>
                </span>
              )}
              <button type="button" className="icon-chip" title="Fechar" aria-label="Fechar" onClick={onClose}>
                <X size={14} />
              </button>
            </div>
          </div>

          {!settings ? (
            <div className="queue-sub">Carregando configurações…</div>
          ) : (
            <div className="settings-scroll">
              {tab === "refine" && (
                <div className="s-group">
                  <div className="s-row">
                    <div className="s-row-l">
                      <span className="s-row-k">Provedor</span>
                      <span className="s-row-h">global para todos os apps</span>
                    </div>
                    <div className="seg">
                      <button
                        type="button"
                        className={`seg-b ${settings.refine.provider === "local" ? "active" : ""}`}
                        onClick={() => updateRefine({ provider: "local" })}
                      >
                        Local
                      </button>
                      <button
                        type="button"
                        className={`seg-b ${settings.refine.provider === "openai_compatible" ? "active" : ""}`}
                        onClick={() => updateRefine({ provider: "openai_compatible" })}
                      >
                        OpenAI API
                      </button>
                    </div>
                  </div>

                  {settings.refine.provider === "local" ? (
                    <>
                      <div className="s-row">
                        <div className="s-row-l">
                          <span className="s-row-k">Endpoint</span>
                          <span className="s-row-h">llama.cpp / LM Studio</span>
                        </div>
                        <input
                          className="s-field"
                          value={settings.refine.localBaseUrl}
                          placeholder="http://127.0.0.1:1234/v1"
                          onChange={(e) => updateRefine({ localBaseUrl: e.target.value })}
                        />
                      </div>
                      <div className="s-row">
                        <div className="s-row-l">
                          <span className="s-row-k">Modelo</span>
                          <span className="s-row-h">id do modelo local</span>
                        </div>
                        <input
                          className="s-field"
                          value={settings.refine.localModel}
                          placeholder="qwen3-vl-8b-instruct"
                          onChange={(e) => updateRefine({ localModel: e.target.value })}
                        />
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="s-row">
                        <div className="s-row-l">
                          <span className="s-row-k">Endpoint</span>
                          <span className="s-row-h">OpenAI-compatible / OmniRoute</span>
                        </div>
                        <input
                          className="s-field"
                          value={settings.refine.openaiBaseUrl}
                          placeholder="http://127.0.0.1:20128/v1"
                          onChange={(e) => updateRefine({ openaiBaseUrl: e.target.value })}
                        />
                      </div>
                      <div className="s-row">
                        <div className="s-row-l">
                          <span className="s-row-k">Modelo</span>
                          <span className="s-row-h">nome enviado no payload</span>
                        </div>
                        <input
                          className="s-field"
                          value={settings.refine.openaiModel}
                          placeholder="AI-Studio/gemini-3.8-flash"
                          onChange={(e) => updateRefine({ openaiModel: e.target.value })}
                        />
                      </div>
                      <div className="s-row">
                        <div className="s-row-l">
                          <span className="s-row-k">API Key</span>
                          <span className="s-row-h">mantida em disco local</span>
                        </div>
                        <input
                          className="s-field"
                          type="password"
                          value={settings.refine.openaiApiKey}
                          placeholder="sk-…"
                          onChange={(e) => updateRefine({ openaiApiKey: e.target.value })}
                        />
                      </div>
                    </>
                  )}

                  <div className="settings-inline-actions" style={{ marginTop: 4 }}>
                    <button
                      type="button"
                      className="pill"
                      disabled={testingRefine}
                      onClick={handleTestRefine}
                    >
                      <RefreshCw size={13} className={testingRefine ? "spin" : ""} />
                      <span>{testingRefine ? "Testando…" : "Testar conexão"}</span>
                    </button>
                  </div>
                </div>
              )}

              {tab === "comfy" && (
                <div className="s-group">
                  <div className="s-row">
                    <div className="s-row-l">
                      <span className="s-row-k">URL do ComfyUI</span>
                      <span className="s-row-h">
                        v{health?.comfy.version ?? "—"} · {apps.length} apps ativos
                      </span>
                    </div>
                    <input
                      className="s-field"
                      value={settings.comfyUrl}
                      onChange={(e) => setSettings({ ...settings, comfyUrl: e.target.value })}
                    />
                  </div>
                  <div className="s-row">
                    <div className="s-row-l">
                      <span className="s-row-k">Limite das referências</span>
                      <span className="s-row-h">resize automático em MP antes de enviar</span>
                    </div>
                    <div className="seg">
                      {REF_PRESETS.map((opt) => (
                        <button
                          key={opt.label}
                          type="button"
                          className={`seg-b ${Math.abs((settings.refMaxMp ?? 1.0) - opt.value) < 0.01 ? "active" : ""}`}
                          onClick={() => setSettings({ ...settings, refMaxMp: opt.value })}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {tab === "civitai" && (
                <div className="s-group">
                  <div className="s-row">
                    <div className="s-row-l">
                      <span className="s-row-k">CivitAI API Key</span>
                      <span className="s-row-h">salva em disco local (downloads restritos)</span>
                    </div>
                    <input
                      className="s-field"
                      type="password"
                      value={settings.civitaiApiKey ?? ""}
                      placeholder="Cole sua chave do CivitAI…"
                      onChange={(e) => setSettings({ ...settings, civitaiApiKey: e.target.value })}
                    />
                  </div>
                  <div className="queue-sub" style={{ padding: "0 4px 8px" }}>
                    Gere em{" "}
                    <a
                      href="https://civitai.com/user/account"
                      target="_blank"
                      rel="noreferrer"
                      style={{ color: "var(--sage)", textDecoration: "underline" }}
                    >
                      civitai.com/user/account
                    </a>{" "}
                    (seção API Keys).
                  </div>

                  <div className="s-row">
                    <div className="s-row-l">
                      <span className="s-row-k">Hugging Face Token</span>
                      <span className="s-row-h">opcional (repos privados ou gated)</span>
                    </div>
                    <input
                      className="s-field"
                      type="password"
                      value={settings.hfToken ?? ""}
                      placeholder="hf_…"
                      onChange={(e) => setSettings({ ...settings, hfToken: e.target.value })}
                    />
                  </div>
                  <div className="queue-sub" style={{ padding: "0 4px" }}>
                    Gere em{" "}
                    <a
                      href="https://huggingface.co/settings/tokens"
                      target="_blank"
                      rel="noreferrer"
                      style={{ color: "var(--sage)", textDecoration: "underline" }}
                    >
                      huggingface.co/settings/tokens
                    </a>{" "}
                    (permissão Read).
                  </div>
                </div>
              )}

              {tab === "tailscale" && (
                <div className="s-group">
                  <div className="s-row">
                    <div className="s-row-l">
                      <span className="s-row-k">Tailscale</span>
                      <span className="s-row-h">acesso externo privado</span>
                    </div>
                    <input
                      className="s-field"
                      value={settings.tailscaleUrl}
                      placeholder="http://100.x.y.z:3100"
                      onChange={(e) => setSettings({ ...settings, tailscaleUrl: e.target.value })}
                    />
                  </div>
                  <div className="queue-sub" style={{ padding: "0 4px" }}>
                    URL opcional usada como referência para acesso privado (ex.: Tailscale ou LAN).
                  </div>
                </div>
              )}

              {tab === "folders" && (
                <div className="s-group">
                  <div className="s-row">
                    <div className="s-row-l">
                      <span className="s-row-k">Modelos</span>
                      <span className="s-row-h">diretório base do ComfyUI</span>
                    </div>
                    <input
                      className="s-field"
                      value={settings.comfyModelsDir}
                      onChange={(e) => setSettings({ ...settings, comfyModelsDir: e.target.value })}
                    />
                  </div>
                  <div className="s-row">
                    <div className="s-row-l">
                      <span className="s-row-k">LoRAs</span>
                      <span className="s-row-h">usada na gestão local e CivitAI</span>
                    </div>
                    <input
                      className="s-field"
                      value={settings.comfyLorasDir}
                      onChange={(e) => setSettings({ ...settings, comfyLorasDir: e.target.value })}
                    />
                  </div>
                </div>
              )}

              {tab === "diagnostics" && (
                <div className="s-group">
                  <div className="settings-inline-actions" style={{ marginBottom: 4 }}>
                    <button
                      type="button"
                      className="pill"
                      disabled={revalidating}
                      onClick={handleRevalidate}
                    >
                      <RefreshCw size={13} className={revalidating ? "spin" : ""} />
                      <span>{revalidating ? "Validando…" : "Revalidar apps"}</span>
                    </button>
                  </div>
                  {metricsSummary.length > 0 && (
                    <div className="metric-summary-box">
                      <span className="meta-k">Velocidade média medida</span>
                      {metricsSummary.map((est) => (
                        <div className="s-row" key={`metric-${est.appId}`}>
                          <div className="s-row-l">
                            <span className="s-row-k">{est.name ?? est.appId}</span>
                            <span className="s-row-h">
                              {est.sampleCount} {est.sampleCount === 1 ? "geração" : "gerações"}
                              {est.avgStepMs ? ` · ${formatStepRate(est.avgStepMs)}` : ""}
                            </span>
                          </div>
                          <span className="field-val">
                            {est.medianTotalMs ? formatDurationCompact(est.medianTotalMs) : "—"}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  {apps.map((app) => (
                    <div className="s-row" key={app.id}>
                      <div className="s-row-l">
                        <span className="s-row-k" style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                          {app.status === "ready" ? (
                            <CheckCircle2 size={14} color="#a9c292" />
                          ) : (
                            <AlertTriangle size={14} color="#fb8a7a" />
                          )}
                          {app.name}
                        </span>
                        <span className="s-row-h">
                          {app.diagnostics.length > 0
                            ? app.diagnostics.map((d) => d.message).join(" · ")
                            : `${app.family_label} · ${app.variant_label}`}
                        </span>
                      </div>
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                        {onEditApp && (
                          <button
                            type="button"
                            className={`icon-chip ${app.has_config_override ? "active" : ""}`}
                            title="Editar system prompt (AI Refine)"
                            aria-label={`Editar ${app.name}`}
                            onClick={() => onEditApp(app)}
                          >
                            <Pencil size={12} />
                          </button>
                        )}
                        <span className="field-val">{app.status}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {statusMsg && (
            <div className={`settings-status ${statusMsg.kind}`}>{statusMsg.text}</div>
          )}

          <div className="m-foot">
            <span className="m-foot-meta">ComfyStudio · {deviceLabel}</span>
            {tab !== "diagnostics" && settings && (
              <button type="button" className="btn-save" disabled={saving} onClick={handleSave}>
                <Check size={13} strokeWidth={2.5} />
                <span>{saving ? "Salvando…" : "Salvar"}</span>
              </button>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
