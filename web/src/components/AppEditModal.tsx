import { Check, RotateCcw, Sparkles, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../api";
import type { StudioApp, SystemPromptTemplate } from "../types";

interface AppEditModalProps {
  app: StudioApp;
  onSaved: (updated: StudioApp) => void;
  onClose: () => void;
  onError: (msg: string) => void;
}

export function AppEditModal({ app, onSaved, onClose, onError }: AppEditModalProps) {
  const [systemPrompt, setSystemPrompt] = useState(
    app.refine_system_prompt ?? app.default_refine_system_prompt ?? "",
  );
  const [multimodal, setMultimodal] = useState(Boolean(app.refine_multimodal));
  const [templates, setTemplates] = useState<SystemPromptTemplate[]>([]);
  const [selectedTpl, setSelectedTpl] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setSystemPrompt(app.refine_system_prompt ?? app.default_refine_system_prompt ?? "");
    setMultimodal(Boolean(app.refine_multimodal));
  }, [app]);

  useEffect(() => {
    api
      .systemPromptTemplates()
      .then((res) => setTemplates(res.templates))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const defaultSys = (app.default_refine_system_prompt ?? "").trim();
      const nextSys = systemPrompt.trim();
      const defaultMm = Boolean(app.default_refine_multimodal);
      const res = await api.updateAppConfig(app.id, {
        refine_system_prompt: nextSys === defaultSys ? null : nextSys || null,
        refine_multimodal: multimodal === defaultMm ? null : multimodal,
      });
      onSaved(res.app);
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    try {
      const res = await api.resetAppConfig(app.id);
      setSystemPrompt(res.app.default_refine_system_prompt ?? "");
      setMultimodal(Boolean(res.app.default_refine_multimodal));
      onSaved(res.app);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const applyTemplate = (tplId: string) => {
    setSelectedTpl(tplId);
    const tpl = templates.find((t) => t.id === tplId);
    if (tpl) setSystemPrompt(tpl.systemPrompt);
  };

  const mentionHint = app.mention_format
    ? [
        app.mention_format.image ? `Img: ${app.mention_format.image.replace("{n}", "1")}` : null,
        app.mention_format.video ? `Vid: ${app.mention_format.video.replace("{n}", "1")}` : null,
        app.mention_format.audio ? `Aud: ${app.mention_format.audio.replace("{n}", "1")}` : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : "image 1";

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Editar app ${app.name}`}
      onClick={onClose}
    >
      <div className="app-edit-modal surface" onClick={(e) => e.stopPropagation()}>
        <div className="sec-title">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <Sparkles size={15} color="#a9c292" />
            <span>{app.name}</span>
            {app.has_config_override && <span className="lora-pill is-local">Personalizado</span>}
          </span>
          <button type="button" className="icon-chip" aria-label="Fechar" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <div className="app-edit-meta">
          <span>{app.family_label} · {app.variant_label}</span>
          <span className="mono">{mentionHint}</span>
        </div>

        <div className="app-edit-body">
          <div className="ctrl-pair">
            <span className="lock-label">
              <span>Enviar imagens/máscara junto ao AI Refine</span>
            </span>
            <button
              type="button"
              className={`tg ${multimodal ? "on" : ""}`}
              role="switch"
              aria-checked={multimodal}
              aria-label="Enviar imagens no Refine"
              onClick={() => setMultimodal((v) => !v)}
            >
              <span className="tg-k" />
            </button>
          </div>

          <div className="app-edit-tpl-row">
            <label className="meta-k" htmlFor="app-sys-tpl">
              System Prompt (AI Refine)
            </label>
            {templates.length > 0 && (
              <select
                id="app-sys-tpl"
                className="select-pill"
                value={selectedTpl}
                onChange={(e) => applyTemplate(e.target.value)}
              >
                <option value="">Carregar modelo base…</option>
                {templates.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.label}
                  </option>
                ))}
              </select>
            )}
          </div>

          <textarea
            className="app-edit-textarea"
            value={systemPrompt}
            placeholder="Descreva as instruções de sistema enviadas ao LLM durante o refinamento deste app…"
            onChange={(e) => setSystemPrompt(e.target.value)}
          />
        </div>

        <div className="m-foot">
          <button
            type="button"
            className="pill"
            disabled={saving || !app.has_config_override}
            onClick={() => void handleReset()}
            title="Restaurar system prompt original do app"
          >
            <RotateCcw size={13} />
            <span>Restaurar padrão</span>
          </button>
          <button type="button" className="btn-save" disabled={saving} onClick={() => void handleSave()}>
            <Check size={13} strokeWidth={2.5} />
            <span>{saving ? "Salvando…" : "Salvar"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
