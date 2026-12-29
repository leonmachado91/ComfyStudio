import {
  Check,
  Film,
  ImagePlus,
  Loader2,
  Send,
  Settings,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import { MediaSourcePicker } from "../components/MediaSourcePicker";
import { CINEMA_CATEGORIES_UI, CORE_CATEGORIES_UI } from "../promptCategories";
import type {
  MediaRef,
  OutputArtifact,
  PresetMakerDraft,
  PresetMakerKeyframe,
  PresetMakerMessage,
  PromptPreset,
  PromptPresetKind,
} from "../types";

interface PresetMakerPageProps {
  outputs: OutputArtifact[];
  llmConfigured: boolean;
  onOpenLlmSettings: () => void;
  onPresetSaved: (preset: PromptPreset) => void;
  onOpenLibrary: () => void;
  onNotify: (msg: string) => void;
  onError: (msg: string) => void;
}

interface AttachedVideoItem {
  upload: MediaRef;
  loading: boolean;
  keyframes: PresetMakerKeyframe[];
  selectedFiles: string[];
}

const FAMILY_OPTIONS = [
  { id: "all", label: "Universal" },
  { id: "image", label: "Imagem" },
  { id: "video", label: "Vídeo" },
  { id: "krea2", label: "Krea2" },
  { id: "ideogram", label: "Ideogram" },
  { id: "h3", label: "MiniMax H3" },
  { id: "qwen", label: "Qwen 2.1" },
  { id: "p-image", label: "P-Image" },
];

const QUICK_CHIPS = [
  "Analise profundamente o estilo",
  "Foque só em luz e cor",
  "Mais orgânico / filme analógico",
  "Gerar variante para vídeo",
  "Enxugar o prompt",
];

const EMPTY_DRAFT: PresetMakerDraft = {
  kind: "style",
  title: "",
  description: "",
  prompt: "",
  promptVideo: null,
  families: ["image", "video"],
  tags: [],
};

export function PresetMakerPage({
  outputs,
  llmConfigured,
  onOpenLlmSettings,
  onPresetSaved,
  onOpenLibrary,
  onNotify,
  onError,
}: PresetMakerPageProps) {
  const [mobileTab, setMobileTab] = useState<"chat" | "draft">("chat");
  const [pickerMode, setPickerMode] = useState<"image" | "video" | null>(null);
  const [imageAttachments, setImageAttachments] = useState<MediaRef[]>([]);
  const [videoAttachments, setVideoAttachments] = useState<AttachedVideoItem[]>([]);
  const [coverUploadId, setCoverUploadId] = useState<string | null>(null);
  const [coverPreviewUrl, setCoverPreviewUrl] = useState<string | null>(null);
  const [styleRefUploadId, setStyleRefUploadId] = useState<string | null>(null);
  const [styleRefPreviewUrl, setStyleRefPreviewUrl] = useState<string | null>(null);
  const [useCoverAsStyleRef, setUseCoverAsStyleRef] = useState(true);
  const [styleRefEnabled, setStyleRefEnabled] = useState(true);

  const [messages, setMessages] = useState<PresetMakerMessage[]>([]);
  const [inputText, setInputText] = useState("");
  const [sending, setSending] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);

  const [draft, setDraft] = useState<PresetMakerDraft>(EMPTY_DRAFT);
  const [tagsRaw, setTagsRaw] = useState("");
  const [saving, setSaving] = useState(false);

  const attachImage = (ref: MediaRef) => {
    setImageAttachments((prev) => (prev.some((x) => x.id === ref.id) ? prev : [...prev, ref]));
    if (!coverUploadId) {
      setCoverUploadId(ref.id);
      setCoverPreviewUrl(ref.url ?? `/api/uploads/${ref.id}/file`);
    }
    if (!styleRefUploadId && useCoverAsStyleRef) {
      setStyleRefUploadId(ref.id);
      setStyleRefPreviewUrl(ref.url ?? `/api/uploads/${ref.id}/file`);
    }
  };

  const attachVideo = async (ref: MediaRef) => {
    setVideoAttachments((prev) =>
      prev.some((v) => v.upload.id === ref.id)
        ? prev
        : [...prev, { upload: ref, loading: true, keyframes: [], selectedFiles: [] }],
    );
    try {
      const res = await api.extractKeyframes(ref.id, 5);
      setVideoAttachments((prev) =>
        prev.map((v) =>
          v.upload.id === ref.id
            ? {
                ...v,
                loading: false,
                keyframes: res.keyframes,
                selectedFiles: res.keyframes.slice(0, 4).map((f) => f.fileName),
              }
            : v,
        ),
      );
    } catch (err) {
      setVideoAttachments((prev) => prev.filter((v) => v.upload.id !== ref.id));
      onError(err instanceof Error ? err.message : String(err));
    }
  };

  const promoteFrame = async (
    kf: PresetMakerKeyframe,
    role: "cover" | "style_ref",
  ) => {
    try {
      const res = await api.promoteKeyframe(kf.uploadId, kf.fileName);
      const url = res.upload.url ?? `/api/uploads/${res.upload.id}/file`;
      if (role === "cover") {
        setCoverUploadId(res.upload.id);
        setCoverPreviewUrl(url);
        if (useCoverAsStyleRef) {
          setStyleRefUploadId(res.upload.id);
          setStyleRefPreviewUrl(url);
        }
        onNotify("Keyframe definido como capa.");
      } else {
        setUseCoverAsStyleRef(false);
        setStyleRefUploadId(res.upload.id);
        setStyleRefPreviewUrl(url);
        onNotify("Keyframe definido como referência de estilo.");
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  };

  const sendMessage = async (textOverride?: string) => {
    const cleanText = (textOverride ?? inputText).trim();
    const selectedKeyframes = videoAttachments.flatMap((v) =>
      v.selectedFiles.map((fileName) => ({ uploadId: v.upload.id, fileName })),
    );
    if (!cleanText && imageAttachments.length === 0 && selectedKeyframes.length === 0) {
      return;
    }
    const nextUserMsg: PresetMakerMessage = {
      role: "user",
      text: cleanText || "Analise as referências anexadas e crie um preset de estilo reutilizável.",
    };
    const nextHistory = [...messages, nextUserMsg];
    setMessages(nextHistory);
    if (!textOverride) setInputText("");
    setSending(true);
    try {
      const res = await api.presetMakerChat({
        messages: nextHistory,
        uploadIds: imageAttachments.map((i) => i.id),
        keyframes: selectedKeyframes,
        currentDraft: draft.title || draft.prompt ? draft : null,
      });
      setMessages((prev) => [...prev, { role: "assistant", text: res.reply }]);
      setWarnings(res.warnings ?? []);
      if (res.draft) {
        setDraft(res.draft);
        setTagsRaw((res.draft.tags ?? []).join(", "));
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  };

  const toggleFamily = (famId: string) => {
    setDraft((prev) => {
      if (famId === "all") return { ...prev, families: ["all"] };
      const clean = prev.families.filter((f) => f !== "all");
      if (clean.includes(famId)) {
        const next = clean.filter((f) => f !== famId);
        return { ...prev, families: next.length === 0 ? ["all"] : next };
      }
      return { ...prev, families: [...clean, famId] };
    });
  };

  const handleSavePreset = async () => {
    const title = draft.title.trim();
    const prompt = draft.prompt.trim();
    const promptVideo = draft.promptVideo?.trim() || null;
    if (!title || (!prompt && !promptVideo)) {
      onError("Preencha título e prompt antes de salvar.");
      return;
    }
    setSaving(true);
    try {
      const tags = tagsRaw
        .split(",")
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean);
      const created = await api.createPrompt({
        kind: draft.kind,
        title,
        description: draft.description.trim(),
        prompt: prompt || promptVideo || "",
        promptVideo,
        families: draft.families,
        tags,
      });
      let finalPreset = created.prompt;
      if (coverUploadId) {
        const thumbRes = await api.setPromptThumbRef(finalPreset.id, { uploadId: coverUploadId });
        finalPreset = thumbRes.prompt;
      }
      const targetStyleRefId = useCoverAsStyleRef ? coverUploadId : styleRefUploadId;
      if (targetStyleRefId) {
        const srefRes = await api.setPromptStyleRef(finalPreset.id, {
          uploadId: targetStyleRefId,
          enabled: styleRefEnabled,
        });
        finalPreset = srefRes.prompt;
      }
      onPresetSaved(finalPreset);
      onNotify(`Preset "${finalPreset.title}" salvo na biblioteca.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="editorial-page preset-maker-page">
      <div className="head-bar">
        <div className="pmk-head-left">
          <h1 className="head-title">Fabricar Preset</h1>
          {!llmConfigured && (
            <button
              type="button"
              className="pill pill-sm pmk-llm-warn"
              onClick={onOpenLlmSettings}
            >
              <Settings size={12} />
              <span>Configurar LLM</span>
            </button>
          )}
        </div>
        <div className="filter-row">
          <button
            type="button"
            className="pill pill-sm"
            onClick={onOpenLibrary}
          >
            <span>Abrir biblioteca</span>
          </button>
          <button
            type="button"
            className="pill pill-sm"
            onClick={() => {
              setMessages([]);
              setImageAttachments([]);
              setVideoAttachments([]);
              setCoverUploadId(null);
              setCoverPreviewUrl(null);
              setStyleRefUploadId(null);
              setStyleRefPreviewUrl(null);
              setDraft(EMPTY_DRAFT);
              setTagsRaw("");
              setWarnings([]);
            }}
          >
            <Trash2 size={12} />
            <span>Limpar</span>
          </button>
        </div>
      </div>

      <div className="pmk-mobile-tabs" role="tablist" aria-label="Alternar área">
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === "chat"}
          className={`pill pill-sm ${mobileTab === "chat" ? "active" : ""}`}
          onClick={() => setMobileTab("chat")}
        >
          <Wand2 size={12} />
          <span>Assistente</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === "draft"}
          className={`pill pill-sm ${mobileTab === "draft" ? "active" : ""}`}
          onClick={() => setMobileTab("draft")}
        >
          <Sparkles size={12} />
          <span>Rascunho</span>
        </button>
      </div>

      <div className="pmk-grid">
        {/* Left: attachments + assistant chat */}
        <section className={`pmk-col pmk-chat-col surface ${mobileTab === "chat" ? "is-active" : ""}`}>
          <div className="pmk-attach-bar">
            <button type="button" className="pill pill-sm" onClick={() => setPickerMode("image")}>
              <ImagePlus size={12} />
              <span>Imagem</span>
            </button>
            <button type="button" className="pill pill-sm" onClick={() => setPickerMode("video")}>
              <Film size={12} />
              <span>Vídeo</span>
            </button>
            <span className="pmk-attach-count">
              {imageAttachments.length} img · {videoAttachments.length} vid
            </span>
          </div>

          {imageAttachments.length > 0 && (
            <div className="pmk-attach-strip">
              {imageAttachments.map((img) => {
                const isCover = coverUploadId === img.id;
                const isStyle = (useCoverAsStyleRef ? coverUploadId : styleRefUploadId) === img.id;
                return (
                  <div className="pmk-attach-card" key={img.id}>
                    <img src={img.url ?? `/api/uploads/${img.id}/file`} alt="" />
                    <button
                      type="button"
                      className="pmk-x-btn"
                      aria-label="Remover imagem"
                      onClick={() => {
                        setImageAttachments((prev) => prev.filter((x) => x.id !== img.id));
                        if (coverUploadId === img.id) {
                          setCoverUploadId(null);
                          setCoverPreviewUrl(null);
                        }
                        if (styleRefUploadId === img.id) {
                          setStyleRefUploadId(null);
                          setStyleRefPreviewUrl(null);
                        }
                      }}
                    >
                      <X size={10} />
                    </button>
                    <div className="pmk-card-actions">
                      <button
                        type="button"
                        className={`pmk-tag-btn ${isCover ? "active" : ""}`}
                        onClick={() => {
                          setCoverUploadId(img.id);
                          setCoverPreviewUrl(img.url ?? `/api/uploads/${img.id}/file`);
                          if (useCoverAsStyleRef) {
                            setStyleRefUploadId(img.id);
                            setStyleRefPreviewUrl(img.url ?? `/api/uploads/${img.id}/file`);
                          }
                        }}
                      >
                        Capa
                      </button>
                      <button
                        type="button"
                        className={`pmk-tag-btn ${isStyle ? "active" : ""}`}
                        onClick={() => {
                          setUseCoverAsStyleRef(false);
                          setStyleRefUploadId(img.id);
                          setStyleRefPreviewUrl(img.url ?? `/api/uploads/${img.id}/file`);
                        }}
                      >
                        Ref
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {videoAttachments.map((vid) => (
            <div className="pmk-video-box" key={vid.upload.id}>
              <div className="pmk-video-head">
                <span className="truncate">
                  <Film size={12} /> {vid.upload.fileName}
                </span>
                <button
                  type="button"
                  className="pp-mini-btn danger"
                  aria-label="Remover vídeo"
                  onClick={() =>
                    setVideoAttachments((prev) => prev.filter((x) => x.upload.id !== vid.upload.id))
                  }
                >
                  <X size={11} />
                </button>
              </div>
              {vid.loading ? (
                <div className="pmk-video-loading">
                  <Loader2 size={13} className="spin" />
                  <span>Extraindo keyframes…</span>
                </div>
              ) : (
                <div className="pmk-kf-strip">
                  {vid.keyframes.map((kf) => {
                    const selected = vid.selectedFiles.includes(kf.fileName);
                    return (
                      <div className={`pmk-kf-card ${selected ? "selected" : ""}`} key={kf.fileName}>
                        <button
                          type="button"
                          className="pmk-kf-pick"
                          onClick={() =>
                            setVideoAttachments((prev) =>
                              prev.map((v) =>
                                v.upload.id === vid.upload.id
                                  ? {
                                      ...v,
                                      selectedFiles: selected
                                        ? v.selectedFiles.filter((f) => f !== kf.fileName)
                                        : [...v.selectedFiles, kf.fileName],
                                    }
                                  : v,
                              ),
                            )
                          }
                          title={`${kf.timeSec}s — clique para incluir/remover da análise`}
                        >
                          <img src={kf.url} alt={`Frame ${kf.index}`} />
                          <span className="pmk-kf-time">{kf.timeSec}s</span>
                        </button>
                        <div className="pmk-card-actions">
                          <button
                            type="button"
                            className="pmk-tag-btn"
                            onClick={() => void promoteFrame(kf, "cover")}
                          >
                            Capa
                          </button>
                          <button
                            type="button"
                            className="pmk-tag-btn"
                            onClick={() => void promoteFrame(kf, "style_ref")}
                          >
                            Ref
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ))}

          <div className="pmk-messages">
            {messages.length === 0 ? (
              <div className="pmk-empty-chat">
                <Wand2 size={22} />
                <p>Anexe uma ou mais imagens (ou vídeo) e peça para extrair o estilo reutilizável.</p>
              </div>
            ) : (
              messages.map((msg, i) => (
                <div className={`pmk-msg ${msg.role}`} key={i}>
                  <span>{msg.text}</span>
                </div>
              ))
            )}
            {sending && (
              <div className="pmk-msg assistant loading">
                <Loader2 size={13} className="spin" />
                <span>Analisando referências…</span>
              </div>
            )}
          </div>

          <div className="pmk-quick-chips">
            {QUICK_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                className="pp-dept-chip"
                disabled={sending}
                onClick={() => void sendMessage(chip)}
              >
                {chip}
              </button>
            ))}
          </div>

          <div className="pmk-composer-row">
            <input
              className="s-field"
              placeholder="Refinar estilo, luz, textura…"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void sendMessage();
                }
              }}
            />
            <button
              type="button"
              className="btn-save pmk-send-btn"
              disabled={sending}
              aria-label="Enviar mensagem"
              onClick={() => void sendMessage()}
            >
              {sending ? <Loader2 size={13} className="spin" /> : <Send size={13} />}
              <span className="pmk-send-label">Enviar</span>
            </button>
          </div>
        </section>

        {/* Right: live preset draft */}
        <section className={`pmk-col pmk-draft-col surface ${mobileTab === "draft" ? "is-active" : ""}`}>
          <div className="pmk-draft-media">
            <div className="pmk-cover-box">
              {coverPreviewUrl ? (
                <img src={coverPreviewUrl} alt="Capa selecionada" />
              ) : (
                <div className="pdm-thumb-empty">
                  <ImagePlus size={18} />
                  <span>Capa</span>
                </div>
              )}
            </div>
            <div className="pmk-draft-media-opts">
              <label className="rsm-check">
                <input
                  type="checkbox"
                  checked={useCoverAsStyleRef}
                  onChange={(e) => {
                    setUseCoverAsStyleRef(e.target.checked);
                    if (e.target.checked) {
                      setStyleRefUploadId(coverUploadId);
                      setStyleRefPreviewUrl(coverPreviewUrl);
                    }
                  }}
                />
                <span>Usar capa como ref. de estilo</span>
              </label>
              <label className="rsm-check">
                <input
                  type="checkbox"
                  checked={styleRefEnabled}
                  onChange={(e) => setStyleRefEnabled(e.target.checked)}
                />
                <span>Anexar ref. por padrão</span>
              </label>
              {!useCoverAsStyleRef && styleRefPreviewUrl && (
                <div className="pmk-sref-mini">
                  <img src={styleRefPreviewUrl} alt="Ref de estilo" />
                  <span>Ref. separada selecionada</span>
                </div>
              )}
            </div>
          </div>

          {warnings.length > 0 && (
            <div className="pmk-warnings">
              {warnings.map((w, idx) => (
                <div key={idx}>{w}</div>
              ))}
            </div>
          )}

          <div className="pdm-field">
            <label className="meta-k" htmlFor="pmk-kind">Categoria</label>
            <select
              id="pmk-kind"
              className="s-field"
              value={draft.kind}
              onChange={(e) => setDraft((prev) => ({ ...prev, kind: e.target.value as PromptPresetKind }))}
            >
              <optgroup label="Biblioteca">
                {CORE_CATEGORIES_UI.map((c) => (
                  <option key={c.id} value={c.id}>{c.label}</option>
                ))}
              </optgroup>
              <optgroup label="Cinema Atlas">
                {CINEMA_CATEGORIES_UI.map((c) => (
                  <option key={c.id} value={c.id}>{c.label}</option>
                ))}
              </optgroup>
            </select>
          </div>

          <div className="pdm-field">
            <label className="meta-k" htmlFor="pmk-title">Título</label>
            <input
              id="pmk-title"
              className="s-field"
              value={draft.title}
              placeholder="Nome do preset…"
              onChange={(e) => setDraft((prev) => ({ ...prev, title: e.target.value }))}
            />
          </div>

          <div className="pdm-field">
            <label className="meta-k" htmlFor="pmk-desc">Descrição curta</label>
            <input
              id="pmk-desc"
              className="s-field"
              value={draft.description}
              placeholder="1 frase resumindo o estilo"
              onChange={(e) => setDraft((prev) => ({ ...prev, description: e.target.value }))}
            />
          </div>

          <div className="pdm-field">
            <label className="meta-k" htmlFor="pmk-prompt">Prompt (Imagem / Padrão)</label>
            <textarea
              id="pmk-prompt"
              className="app-edit-textarea pdm-textarea"
              value={draft.prompt}
              placeholder="Prompt modular usando [Subject]…"
              onChange={(e) => setDraft((prev) => ({ ...prev, prompt: e.target.value }))}
            />
          </div>

          <div className="pdm-field">
            <label className="meta-k" htmlFor="pmk-prompt-video">Prompt (Vídeo — opcional)</label>
            <textarea
              id="pmk-prompt-video"
              className="app-edit-textarea pdm-textarea-sm"
              value={draft.promptVideo ?? ""}
              placeholder="Cadência de movimento e luz para vídeo…"
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, promptVideo: e.target.value || null }))
              }
            />
          </div>

          <div className="pdm-field">
            <span className="meta-k">Compatibilidade</span>
            <div className="chip-list">
              {FAMILY_OPTIONS.map((fam) => (
                <button
                  key={fam.id}
                  type="button"
                  className={`pill pill-sm ${draft.families.includes(fam.id) ? "active" : ""}`}
                  onClick={() => toggleFamily(fam.id)}
                >
                  {fam.label}
                </button>
              ))}
            </div>
          </div>

          <div className="pdm-field">
            <label className="meta-k" htmlFor="pmk-tags">Tags</label>
            <input
              id="pmk-tags"
              className="s-field"
              value={tagsRaw}
              placeholder="film, moody, warm, 35mm"
              onChange={(e) => setTagsRaw(e.target.value)}
            />
          </div>

          <div className="pmk-save-row">
            <button
              type="button"
              className="btn-save"
              disabled={saving}
              onClick={() => void handleSavePreset()}
            >
              <Check size={13} strokeWidth={2.5} />
              <span>{saving ? "Salvando…" : "Salvar na Biblioteca"}</span>
            </button>
          </div>
        </section>
      </div>

      {pickerMode && (
        <MediaSourcePicker
          kind={pickerMode}
          title={pickerMode === "image" ? "Anexar imagem de referência" : "Anexar vídeo de referência"}
          outputs={outputs}
          onUploadFile={async (file) => {
            try {
              const up = await api.uploadFile(file, file.name, file.type);
              if (pickerMode === "image") attachImage(up.upload);
              else void attachVideo(up.upload);
              setPickerMode(null);
            } catch (err) {
              onError(err instanceof Error ? err.message : String(err));
            }
          }}
          onPickOutput={async (out) => {
            try {
              // Convert gallery output into an upload record so keyframes/style_ref reuse the same pipeline.
              const res = await fetch(out.url);
              const blob = await res.blob();
              const up = await api.uploadFile(blob, out.fileName, out.mimeType);
              if (pickerMode === "image") attachImage(up.upload);
              else void attachVideo(up.upload);
              setPickerMode(null);
            } catch (err) {
              onError(err instanceof Error ? err.message : String(err));
            }
          }}
          onPickUpload={(up) => {
            if (pickerMode === "image") attachImage(up);
            else void attachVideo(up);
            setPickerMode(null);
          }}
          onClose={() => setPickerMode(null)}
        />
      )}
    </div>
  );
}
