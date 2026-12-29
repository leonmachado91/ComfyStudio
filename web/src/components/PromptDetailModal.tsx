import { Check, ChevronDown, ChevronRight, ImagePlus, Trash2, Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import {
  CINEMA_CATEGORIES_UI,
  CORE_CATEGORIES_UI,
  getPromptCategoryUI,
  isCinemaCategory,
} from "../promptCategories";
import type {
  CinemaAtlasMeta,
  MediaRef,
  OutputArtifact,
  PromptPreset,
  PromptPresetKind,
} from "../types";
import { MediaSourcePicker } from "./MediaSourcePicker";

const FAMILY_OPTIONS = [
  { id: "all", label: "Universal" },
  { id: "image", label: "Imagem" },
  { id: "video", label: "Vídeo" },
  { id: "audio", label: "Áudio" },
  { id: "upscale", label: "Upscale" },
  { id: "krea2", label: "Krea2" },
  { id: "ideogram", label: "Ideogram" },
  { id: "h3", label: "MiniMax H3" },
  { id: "qwen", label: "Qwen 2.1" },
  { id: "p-image", label: "P-Image" },
];

const ATTR_LABELS: Record<string, string> = {
  code: "Código",
  framing_boundary: "Limite",
  dramatic_purpose: "Propósito",
  camera_height_angle: "Altura/Ângulo",
  psychological_effect: "Efeito",
  movement_type: "Tipo",
  movement_vector: "Vetor",
  speed_profile: "Velocidade",
  framing_rules: "Regras",
  end_condition: "Desfecho",
  focal_range: "Focal",
  field_of_view: "Campo",
  depth_of_field: "Profundidade",
  distortion_profile: "Distorção",
  cinematic_purpose: "Propósito",
  lighting_type: "Tipo de luz",
  contrast_ratio: "Contraste",
  shadow_profile: "Sombras",
  light_sources: "Fontes",
  dramatic_effect: "Efeito",
  category: "Subcategoria",
  cinematography_notes: "Notas",
};

interface PromptDetailModalProps {
  preset: PromptPreset | null;
  defaultKind?: PromptPresetKind;
  outputs: OutputArtifact[];
  onSaved: (preset: PromptPreset) => void;
  onDeleted?: (id: string) => void;
  onClose: () => void;
  onError: (msg: string) => void;
}

export function PromptDetailModal({
  preset,
  defaultKind = "style",
  outputs,
  onSaved,
  onDeleted,
  onClose,
  onError,
}: PromptDetailModalProps) {
  const isNew = !preset;
  const [kind, setKind] = useState<PromptPresetKind>(preset?.kind ?? defaultKind);
  const [title, setTitle] = useState(preset?.title ?? "");
  const [description, setDescription] = useState(preset?.description ?? "");
  const [promptText, setPromptText] = useState(preset?.prompt ?? "");
  const [promptVideoText, setPromptVideoText] = useState(preset?.promptVideo ?? "");
  const [families, setFamilies] = useState<string[]>(
    preset?.families ?? (isCinemaCategory(defaultKind) ? ["image", "video"] : ["all"]),
  );
  const [tagsRaw, setTagsRaw] = useState((preset?.tags ?? []).join(", "));
  const [dossierOpen, setDossierOpen] = useState(false);
  const [definition, setDefinition] = useState(preset?.atlasMeta?.definition ?? "");
  const [narrativeFunction, setNarrativeFunction] = useState(
    preset?.atlasMeta?.narrativeFunction ?? "",
  );
  const [whenToUse, setWhenToUse] = useState(preset?.atlasMeta?.whenToUse ?? "");
  const [whatGoesWrong, setWhatGoesWrong] = useState(preset?.atlasMeta?.whatGoesWrong ?? "");
  const [comparedWith, setComparedWith] = useState(preset?.atlasMeta?.comparedWith ?? "");
  const [examples, setExamples] = useState(preset?.atlasMeta?.examples ?? "");

  const [thumbPreview, setThumbPreview] = useState<string | null>(preset?.thumbnailUrl ?? null);
  const [pendingThumbFile, setPendingThumbFile] = useState<File | null>(null);
  const [pendingGalleryOutputId, setPendingGalleryOutputId] = useState<string | null>(null);
  const [pendingUploadId, setPendingUploadId] = useState<string | null>(null);
  const [pendingThumbUrl, setPendingThumbUrl] = useState("");
  const [clearThumb, setClearThumb] = useState(false);

  const [styleRefPreview, setStyleRefPreview] = useState<string | null>(preset?.styleRefUrl ?? null);
  const [styleRefEnabled, setStyleRefEnabled] = useState<boolean>(preset?.styleRefEnabled ?? true);
  const [pendingStyleRefFile, setPendingStyleRefFile] = useState<File | null>(null);
  const [pendingStyleRefOutputId, setPendingStyleRefOutputId] = useState<string | null>(null);
  const [pendingStyleRefUploadId, setPendingStyleRefUploadId] = useState<string | null>(null);
  const [pendingCopyFromThumb, setPendingCopyFromThumb] = useState(false);
  const [clearStyleRef, setClearStyleRef] = useState(false);

  const [pickerTarget, setPickerTarget] = useState<"thumb" | "styleRef" | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const styleRefFileRef = useRef<HTMLInputElement | null>(null);
  const thumbObjUrlRef = useRef<string | null>(null);
  const styleRefObjUrlRef = useRef<string | null>(null);

  const setThumbPreviewSafe = (next: string | null, isObjectUrl = false) => {
    if (thumbObjUrlRef.current) {
      URL.revokeObjectURL(thumbObjUrlRef.current);
      thumbObjUrlRef.current = null;
    }
    if (isObjectUrl && next) thumbObjUrlRef.current = next;
    setThumbPreview(next);
  };

  const setStyleRefPreviewSafe = (next: string | null, isObjectUrl = false) => {
    if (styleRefObjUrlRef.current) {
      URL.revokeObjectURL(styleRefObjUrlRef.current);
      styleRefObjUrlRef.current = null;
    }
    if (isObjectUrl && next) styleRefObjUrlRef.current = next;
    setStyleRefPreview(next);
  };

  useEffect(() => {
    return () => {
      if (thumbObjUrlRef.current) URL.revokeObjectURL(thumbObjUrlRef.current);
      if (styleRefObjUrlRef.current) URL.revokeObjectURL(styleRefObjUrlRef.current);
    };
  }, []);

  const catUI = getPromptCategoryUI(kind);
  const CatIcon = catUI.icon;
  const showVideoField =
    catUI.group === "cinema" || Boolean(preset?.promptVideo) || promptVideoText.trim().length > 0;
  const hasDossier =
    Boolean(preset?.atlasMeta) ||
    Boolean(definition || narrativeFunction || whenToUse || whatGoesWrong || comparedWith || examples);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !pickerTarget) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, pickerTarget]);

  const toggleFamily = (famId: string) => {
    setFamilies((prev) => {
      if (famId === "all") return ["all"];
      const withoutAll = prev.filter((f) => f !== "all");
      if (withoutAll.includes(famId)) {
        const next = withoutAll.filter((f) => f !== famId);
        return next.length === 0 ? ["all"] : next;
      }
      return [...withoutAll, famId];
    });
  };

  const handleSave = async () => {
    const cleanTitle = title.trim();
    const cleanPrompt = promptText.trim();
    const cleanPromptVideo = promptVideoText.trim() || null;
    if (!cleanTitle || (!cleanPrompt && !cleanPromptVideo)) {
      onError("Informe título e ao menos um prompt.");
      return;
    }
    setSaving(true);
    try {
      const tags = tagsRaw
        .split(",")
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean);

      const dossierChanged =
        definition !== (preset?.atlasMeta?.definition ?? "") ||
        narrativeFunction !== (preset?.atlasMeta?.narrativeFunction ?? "") ||
        whenToUse !== (preset?.atlasMeta?.whenToUse ?? "") ||
        whatGoesWrong !== (preset?.atlasMeta?.whatGoesWrong ?? "") ||
        comparedWith !== (preset?.atlasMeta?.comparedWith ?? "") ||
        examples !== (preset?.atlasMeta?.examples ?? "");

      let atlasMeta: CinemaAtlasMeta | null | undefined = undefined;
      if (preset?.atlasMeta || dossierChanged) {
        atlasMeta = {
          ...(preset?.atlasMeta ?? { source: "manual" as const }),
          definition: definition.trim() || null,
          narrativeFunction: narrativeFunction.trim() || null,
          whenToUse: whenToUse.trim() || null,
          whatGoesWrong: whatGoesWrong.trim() || null,
          comparedWith: comparedWith.trim() || null,
          examples: examples.trim() || null,
        };
      }

      const savedRes = isNew
        ? await api.createPrompt({
            kind,
            title: cleanTitle,
            description: description.trim(),
            prompt: cleanPrompt || cleanPromptVideo || "",
            promptVideo: cleanPromptVideo,
            families,
            tags,
            atlasMeta,
          })
        : await api.updatePrompt(preset!.id, {
            kind,
            title: cleanTitle,
            description: description.trim(),
            prompt: cleanPrompt || cleanPromptVideo || "",
            promptVideo: cleanPromptVideo,
            families,
            tags,
            ...(atlasMeta !== undefined ? { atlasMeta } : {}),
          });
      let finalPreset = savedRes.prompt;

      if (pendingThumbFile) {
        const up = await api.uploadPromptThumbFile(
          finalPreset.id,
          pendingThumbFile,
          pendingThumbFile.name,
        );
        finalPreset = up.prompt;
      } else if (pendingGalleryOutputId) {
        const up = await api.setPromptThumbRef(finalPreset.id, {
          outputId: pendingGalleryOutputId,
        });
        finalPreset = up.prompt;
      } else if (pendingUploadId) {
        const up = await api.setPromptThumbRef(finalPreset.id, { uploadId: pendingUploadId });
        finalPreset = up.prompt;
      } else if (pendingThumbUrl.trim()) {
        const up = await api.setPromptThumbRef(finalPreset.id, { url: pendingThumbUrl.trim() });
        finalPreset = up.prompt;
      } else if (clearThumb && !isNew) {
        const up = await api.setPromptThumbRef(finalPreset.id, { clear: true });
        finalPreset = up.prompt;
      }

      if (pendingStyleRefFile) {
        const up = await api.setPromptStyleRefFile(
          finalPreset.id,
          pendingStyleRefFile,
          pendingStyleRefFile.name,
        );
        finalPreset = up.prompt;
        if (!styleRefEnabled) {
          const tog = await api.setPromptStyleRef(finalPreset.id, { enabled: false });
          finalPreset = tog.prompt;
        }
      } else if (pendingStyleRefOutputId) {
        const up = await api.setPromptStyleRef(finalPreset.id, {
          outputId: pendingStyleRefOutputId,
          enabled: styleRefEnabled,
        });
        finalPreset = up.prompt;
      } else if (pendingStyleRefUploadId) {
        const up = await api.setPromptStyleRef(finalPreset.id, {
          uploadId: pendingStyleRefUploadId,
          enabled: styleRefEnabled,
        });
        finalPreset = up.prompt;
      } else if (pendingCopyFromThumb) {
        const up = await api.setPromptStyleRef(finalPreset.id, {
          copyFromThumb: true,
          enabled: styleRefEnabled,
        });
        finalPreset = up.prompt;
      } else if (clearStyleRef && !isNew) {
        const up = await api.setPromptStyleRef(finalPreset.id, { clear: true });
        finalPreset = up.prompt;
      } else if (!isNew && finalPreset.styleRefUploadId && styleRefEnabled !== (preset?.styleRefEnabled ?? true)) {
        const up = await api.setPromptStyleRef(finalPreset.id, { enabled: styleRefEnabled });
        finalPreset = up.prompt;
      }

      onSaved(finalPreset);
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!preset) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      setTimeout(() => setConfirmDelete(false), 3000);
      return;
    }
    setSaving(true);
    try {
      await api.deletePrompt(preset.id);
      onDeleted?.(preset.id);
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const attrs = Object.entries(preset?.atlasMeta?.attributes ?? {}).filter(
    ([, val]) => Boolean(val && val.trim()),
  );

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={isNew ? "Novo prompt" : `Editar ${preset!.title}`}
      onClick={onClose}
    >
      <div className="prompt-detail-modal surface" onClick={(e) => e.stopPropagation()}>
        <div className="sec-title">
          <span className="pdm-head-title">
            <CatIcon size={15} />
            <span>{isNew ? "Novo preset de prompt" : preset!.title}</span>
          </span>
          <button type="button" className="icon-chip" aria-label="Fechar" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <div className="pdm-grid">
          <div className="pdm-thumb-col">
            <div className="pdm-thumb-box">
              {thumbPreview ? (
                <img src={thumbPreview} alt={title || "Thumbnail"} />
              ) : (
                <div className="pdm-thumb-empty">
                  <CatIcon size={28} />
                  <span>Sem capa</span>
                </div>
              )}
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  setPendingThumbFile(f);
                  setPendingGalleryOutputId(null);
                  setPendingUploadId(null);
                  setPendingThumbUrl("");
                  setClearThumb(false);
                  setThumbPreviewSafe(URL.createObjectURL(f), true);
                }
                e.target.value = "";
              }}
            />
            <div className="pdm-thumb-actions">
              <button
                type="button"
                className="pill pill-sm"
                onClick={() => setPickerTarget("thumb")}
                title="Escolher da Galeria ou Enviados"
              >
                <ImagePlus size={12} />
                <span>Galeria</span>
              </button>
              <button
                type="button"
                className="pill pill-sm"
                onClick={() => fileRef.current?.click()}
                title="Enviar imagem do computador"
              >
                <Upload size={12} />
                <span>Arquivo</span>
              </button>
              {thumbPreview && (
                <button
                  type="button"
                  className="pill pill-sm"
                  aria-label="Remover capa"
                  onClick={() => {
                    setThumbPreview(null);
                    setPendingThumbFile(null);
                    setPendingGalleryOutputId(null);
                    setPendingUploadId(null);
                    setPendingThumbUrl("");
                    setClearThumb(true);
                  }}
                >
                  <X size={12} />
                </button>
              )}
            </div>
            <input
              className="s-field pdm-url-input"
              placeholder="Ou URL da imagem…"
              value={pendingThumbUrl}
              onChange={(e) => {
                setPendingThumbUrl(e.target.value);
                if (e.target.value.trim()) {
                  setPendingThumbFile(null);
                  setPendingGalleryOutputId(null);
                  setPendingUploadId(null);
                  setClearThumb(false);
                  setThumbPreview(e.target.value.trim());
                }
              }}
            />
            {preset?.atlasMeta?.code && (
              <div className="pdm-meta-tag">
                <span className="meta-k">Código Atlas</span>
                <span>{preset.atlasMeta.code}</span>
              </div>
            )}

            {(kind === "style" || Boolean(styleRefPreview)) && (
              <div className="pdm-sref-box">
                <div className="pdm-sref-head">
                  <span className="meta-k">Ref. de estilo (opcional)</span>
                  <label className="pdm-sref-switch" title="Anexar automaticamente quando o app aceitar imagem de referência">
                    <input
                      type="checkbox"
                      checked={styleRefEnabled}
                      onChange={(e) => setStyleRefEnabled(e.target.checked)}
                    />
                    <span>Ativa</span>
                  </label>
                </div>
                <div className="pdm-thumb-box pdm-sref-thumb">
                  {styleRefPreview ? (
                    <img src={styleRefPreview} alt="Referência de estilo" />
                  ) : (
                    <div className="pdm-thumb-empty">
                      <ImagePlus size={18} />
                      <span>Separada da capa</span>
                    </div>
                  )}
                </div>
                <input
                  ref={styleRefFileRef}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      setPendingStyleRefFile(f);
                      setPendingStyleRefOutputId(null);
                      setPendingStyleRefUploadId(null);
                      setPendingCopyFromThumb(false);
                      setClearStyleRef(false);
                      setStyleRefPreviewSafe(URL.createObjectURL(f), true);
                    }
                    e.target.value = "";
                  }}
                />
                <div className="pdm-thumb-actions">
                  <button
                    type="button"
                    className="pill pill-sm"
                    onClick={() => setPickerTarget("styleRef")}
                  >
                    <ImagePlus size={12} />
                    <span>Galeria</span>
                  </button>
                  <button
                    type="button"
                    className="pill pill-sm"
                    onClick={() => styleRefFileRef.current?.click()}
                  >
                    <Upload size={12} />
                    <span>Arquivo</span>
                  </button>
                  {thumbPreview && (
                    <button
                      type="button"
                      className="pill pill-sm"
                      title="Copiar a capa atual como imagem de referência de estilo"
                      onClick={() => {
                        if (pendingThumbFile) {
                          setPendingStyleRefFile(pendingThumbFile);
                          setPendingCopyFromThumb(false);
                        } else if (pendingGalleryOutputId) {
                          setPendingStyleRefOutputId(pendingGalleryOutputId);
                          setPendingCopyFromThumb(false);
                        } else if (pendingUploadId) {
                          setPendingStyleRefUploadId(pendingUploadId);
                          setPendingCopyFromThumb(false);
                        } else {
                          setPendingCopyFromThumb(true);
                          setPendingStyleRefFile(null);
                          setPendingStyleRefOutputId(null);
                          setPendingStyleRefUploadId(null);
                        }
                        setClearStyleRef(false);
                        setStyleRefPreview(thumbPreview);
                      }}
                    >
                      <span>Usar capa</span>
                    </button>
                  )}
                  {styleRefPreview && (
                    <button
                      type="button"
                      className="pill pill-sm"
                      aria-label="Remover referência de estilo"
                      onClick={() => {
                        setStyleRefPreview(null);
                        setPendingStyleRefFile(null);
                        setPendingStyleRefOutputId(null);
                        setPendingStyleRefUploadId(null);
                        setPendingCopyFromThumb(false);
                        setClearStyleRef(true);
                      }}
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
                <span className="pdm-sref-hint">
                  Entra após suas refs (preserva índices) só quando o app aceita imagem.
                </span>
              </div>
            )}
          </div>

          <div className="pdm-fields">
            <div className="pdm-field">
              <label className="meta-k" htmlFor="pdm-kind">Categoria</label>
              <select
                id="pdm-kind"
                className="s-field"
                value={kind}
                onChange={(e) => setKind(e.target.value as PromptPresetKind)}
              >
                <optgroup label="Biblioteca">
                  {CORE_CATEGORIES_UI.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Cinema Atlas">
                  {CINEMA_CATEGORIES_UI.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>

            <div className="pdm-field">
              <label className="meta-k" htmlFor="pdm-title">Título</label>
              <input
                id="pdm-title"
                className="s-field"
                value={title}
                placeholder="Ex.: Rembrandt Lighting, Dolly In…"
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            <div className="pdm-field">
              <label className="meta-k" htmlFor="pdm-desc">Descrição curta</label>
              <input
                id="pdm-desc"
                className="s-field"
                value={description}
                placeholder="Opcional — exibida no card e na pílula"
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>

            <div className="pdm-field">
              <label className="meta-k" htmlFor="pdm-prompt">
                {showVideoField ? "Prompt (Imagem / Padrão)" : "Prompt injetado"}
              </label>
              <textarea
                id="pdm-prompt"
                className="app-edit-textarea pdm-textarea"
                value={promptText}
                placeholder="Use [Subject] ou <Picture 1> — adaptados automaticamente para o modelo ativo."
                onChange={(e) => setPromptText(e.target.value)}
              />
            </div>

            {showVideoField && (
              <div className="pdm-field">
                <label className="meta-k" htmlFor="pdm-prompt-video">
                  Prompt (Vídeo — opcional)
                </label>
                <textarea
                  id="pdm-prompt-video"
                  className="app-edit-textarea pdm-textarea-sm"
                  value={promptVideoText}
                  placeholder="Sobrescreve o texto acima quando o app ativo gera vídeo."
                  onChange={(e) => setPromptVideoText(e.target.value)}
                />
              </div>
            )}

            <div className="pdm-field">
              <span className="meta-k">Compatibilidade</span>
              <div className="chip-list">
                {FAMILY_OPTIONS.map((fam) => (
                  <button
                    key={fam.id}
                    type="button"
                    className={`pill pill-sm ${families.includes(fam.id) ? "active" : ""}`}
                    onClick={() => toggleFamily(fam.id)}
                  >
                    {fam.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="pdm-field">
              <label className="meta-k" htmlFor="pdm-tags">Tags (separadas por vírgula)</label>
              <input
                id="pdm-tags"
                className="s-field"
                value={tagsRaw}
                placeholder="ex.: lighting, portrait, anamorphic"
                onChange={(e) => setTagsRaw(e.target.value)}
              />
            </div>

            {(hasDossier || catUI.group === "cinema") && (
              <div className="pdm-dossier">
                <button
                  type="button"
                  className="pdm-dossier-toggle"
                  aria-expanded={dossierOpen}
                  onClick={() => setDossierOpen((v) => !v)}
                >
                  {dossierOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  <span>Dossiê técnico (Atlas / Cinema Studio)</span>
                </button>
                {dossierOpen && (
                  <div className="pdm-dossier-body">
                    {attrs.length > 0 && (
                      <div className="pdm-attrs-grid">
                        {attrs.map(([k, v]) => (
                          <div className="pdm-attr-item" key={k}>
                            <span className="meta-k">{ATTR_LABELS[k] ?? k}</span>
                            <span className="pdm-attr-val">{v}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="pdm-field">
                      <label className="meta-k" htmlFor="pdm-def">Definição</label>
                      <textarea
                        id="pdm-def"
                        className="app-edit-textarea pdm-textarea-sm"
                        value={definition}
                        onChange={(e) => setDefinition(e.target.value)}
                      />
                    </div>
                    <div className="pdm-field">
                      <label className="meta-k" htmlFor="pdm-nf">Função narrativa</label>
                      <textarea
                        id="pdm-nf"
                        className="app-edit-textarea pdm-textarea-sm"
                        value={narrativeFunction}
                        onChange={(e) => setNarrativeFunction(e.target.value)}
                      />
                    </div>
                    <div className="pdm-field">
                      <label className="meta-k" htmlFor="pdm-when">Quando usar</label>
                      <textarea
                        id="pdm-when"
                        className="app-edit-textarea pdm-textarea-sm"
                        value={whenToUse}
                        onChange={(e) => setWhenToUse(e.target.value)}
                      />
                    </div>
                    <div className="pdm-field">
                      <label className="meta-k" htmlFor="pdm-wrong">O que costuma dar errado</label>
                      <textarea
                        id="pdm-wrong"
                        className="app-edit-textarea pdm-textarea-sm"
                        value={whatGoesWrong}
                        onChange={(e) => setWhatGoesWrong(e.target.value)}
                      />
                    </div>
                    <div className="pdm-field">
                      <label className="meta-k" htmlFor="pdm-cmp">Comparado com</label>
                      <textarea
                        id="pdm-cmp"
                        className="app-edit-textarea pdm-textarea-sm"
                        value={comparedWith}
                        onChange={(e) => setComparedWith(e.target.value)}
                      />
                    </div>
                    <div className="pdm-field">
                      <label className="meta-k" htmlFor="pdm-ex">Exemplos</label>
                      <textarea
                        id="pdm-ex"
                        className="app-edit-textarea pdm-textarea-sm"
                        value={examples}
                        onChange={(e) => setExamples(e.target.value)}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="m-foot">
          {!isNew ? (
            <button
              type="button"
              className={`pill ${confirmDelete ? "danger-pill" : ""}`}
              disabled={saving}
              onClick={() => void handleDelete()}
            >
              <Trash2 size={13} />
              <span>{confirmDelete ? "Confirmar exclusão" : "Excluir"}</span>
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            className="btn-save"
            disabled={saving}
            onClick={() => void handleSave()}
          >
            <Check size={13} strokeWidth={2.5} />
            <span>{saving ? "Salvando…" : isNew ? "Criar prompt" : "Salvar"}</span>
          </button>
        </div>
      </div>

      {pickerTarget && (
        <MediaSourcePicker
          kind="image"
          title={pickerTarget === "thumb" ? "Capa do prompt" : "Referência de estilo"}
          outputs={outputs}
          onUploadFile={(file) => {
            if (pickerTarget === "thumb") {
              setPendingThumbFile(file);
              setPendingGalleryOutputId(null);
              setPendingUploadId(null);
              setPendingThumbUrl("");
              setClearThumb(false);
              setThumbPreviewSafe(URL.createObjectURL(file), true);
            } else {
              setPendingStyleRefFile(file);
              setPendingStyleRefOutputId(null);
              setPendingStyleRefUploadId(null);
              setPendingCopyFromThumb(false);
              setClearStyleRef(false);
              setStyleRefPreviewSafe(URL.createObjectURL(file), true);
            }
            setPickerTarget(null);
          }}
          onPickOutput={(out) => {
            if (pickerTarget === "thumb") {
              setPendingGalleryOutputId(out.id);
              setPendingThumbFile(null);
              setPendingUploadId(null);
              setPendingThumbUrl("");
              setClearThumb(false);
              setThumbPreview(out.url);
            } else {
              setPendingStyleRefOutputId(out.id);
              setPendingStyleRefFile(null);
              setPendingStyleRefUploadId(null);
              setPendingCopyFromThumb(false);
              setClearStyleRef(false);
              setStyleRefPreview(out.url);
            }
            setPickerTarget(null);
          }}
          onPickUpload={(up: MediaRef) => {
            if (pickerTarget === "thumb") {
              setPendingUploadId(up.id);
              setPendingThumbFile(null);
              setPendingGalleryOutputId(null);
              setPendingThumbUrl("");
              setClearThumb(false);
              setThumbPreview(up.url ?? `/api/uploads/${up.id}/file`);
            } else {
              setPendingStyleRefUploadId(up.id);
              setPendingStyleRefFile(null);
              setPendingStyleRefOutputId(null);
              setPendingCopyFromThumb(false);
              setClearStyleRef(false);
              setStyleRefPreview(up.url ?? `/api/uploads/${up.id}/file`);
            }
            setPickerTarget(null);
          }}
          onClose={() => setPickerTarget(null)}
        />
      )}
    </div>
  );
}
