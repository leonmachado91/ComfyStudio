import { Bookmark, Check, ImagePlus, Layers, Trash2, Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import type {
  GenerationRecipe,
  LoraSelection,
  MediaRef,
  OutputArtifact,
  RecipeIncludedSections,
  StudioApp,
} from "../types";
import { MediaSourcePicker } from "./MediaSourcePicker";

export interface RecipeSaveSeed {
  recipe?: GenerationRecipe | null;
  sourceApp: StudioApp;
  loras: LoraSelection[];
  speedProfile?: string | null;
  params: Record<string, unknown>;
  promptPresetIds?: string[];
  styleRefDisabledIds?: string[];
  coverOutputId?: string | null;
  coverPreviewUrl?: string | null;
}

interface RecipeSaveModalProps {
  seed: RecipeSaveSeed;
  outputs: OutputArtifact[];
  onSaved: (recipe: GenerationRecipe) => void;
  onDeleted?: (id: string) => void;
  onClose: () => void;
  onError: (msg: string) => void;
}

export function RecipeSaveModal({
  seed,
  outputs,
  onSaved,
  onDeleted,
  onClose,
  onError,
}: RecipeSaveModalProps) {
  const existing = seed.recipe ?? null;
  const isNew = !existing;
  const [name, setName] = useState(existing?.name ?? "");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [includeAspect, setIncludeAspect] = useState(existing?.includedSections.aspect ?? false);
  const [includeDimensions, setIncludeDimensions] = useState(
    existing?.includedSections.dimensions ?? false,
  );
  const [includePrompts, setIncludePrompts] = useState(
    existing?.includedSections.prompts ?? ((seed.promptPresetIds?.length ?? 0) > 0),
  );
  const [favorite, setFavorite] = useState(existing?.favorite ?? false);

  const [coverPreview, setCoverPreview] = useState<string | null>(
    existing?.coverUrl ?? seed.coverPreviewUrl ?? null,
  );
  const [pendingCoverFile, setPendingCoverFile] = useState<File | null>(null);
  const [pendingCoverOutputId, setPendingCoverOutputId] = useState<string | null>(
    !existing ? (seed.coverOutputId ?? null) : null,
  );
  const [pendingCoverUploadId, setPendingCoverUploadId] = useState<string | null>(null);
  const [clearCover, setClearCover] = useState(false);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const coverObjUrlRef = useRef<string | null>(null);

  const setCoverPreviewSafe = (next: string | null, isObjectUrl = false) => {
    if (coverObjUrlRef.current) {
      URL.revokeObjectURL(coverObjUrlRef.current);
      coverObjUrlRef.current = null;
    }
    if (isObjectUrl && next) coverObjUrlRef.current = next;
    setCoverPreview(next);
  };

  useEffect(() => {
    return () => {
      if (coverObjUrlRef.current) URL.revokeObjectURL(coverObjUrlRef.current);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !pickerOpen) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, pickerOpen]);

  const loras = existing ? existing.loras : seed.loras;
  const presetCount = existing
    ? existing.promptPresetIds.length
    : (seed.promptPresetIds?.length ?? 0);
  const speedLabel = existing ? existing.speedProfile : seed.speedProfile;

  const handleSave = async () => {
    const cleanName = name.trim();
    if (!cleanName) {
      onError("Informe um nome para a receita.");
      return;
    }
    setSaving(true);
    try {
      const includedSections: RecipeIncludedSections = {
        aspect: includeAspect,
        dimensions: includeDimensions,
        prompts: includePrompts,
      };
      const baseRes = isNew
        ? await api.createRecipe({
            name: cleanName,
            description: description.trim(),
            sourceAppId: seed.sourceApp.id,
            loras: seed.loras,
            speedProfile: seed.speedProfile ?? null,
            params: seed.params,
            includedSections,
            promptPresetIds: includePrompts ? (seed.promptPresetIds ?? []) : [],
            styleRefDisabledIds: includePrompts ? (seed.styleRefDisabledIds ?? []) : [],
            coverOutputId: pendingCoverOutputId ?? undefined,
            coverUploadId: pendingCoverUploadId ?? undefined,
            favorite,
          })
        : await api.updateRecipe(existing!.id, {
            name: cleanName,
            description: description.trim(),
            includedSections,
            favorite,
          });
      let savedRecipe = baseRes.recipe;

      if (pendingCoverFile) {
        const up = await api.setRecipeCoverFile(
          savedRecipe.id,
          pendingCoverFile,
          pendingCoverFile.name,
        );
        savedRecipe = up.recipe;
      } else if (!isNew && pendingCoverOutputId) {
        const up = await api.setRecipeCover(savedRecipe.id, { outputId: pendingCoverOutputId });
        savedRecipe = up.recipe;
      } else if (!isNew && pendingCoverUploadId) {
        const up = await api.setRecipeCover(savedRecipe.id, { uploadId: pendingCoverUploadId });
        savedRecipe = up.recipe;
      } else if (!isNew && clearCover) {
        const up = await api.setRecipeCover(savedRecipe.id, { clear: true });
        savedRecipe = up.recipe;
      }

      onSaved(savedRecipe);
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!existing) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      setTimeout(() => setConfirmDelete(false), 3000);
      return;
    }
    setSaving(true);
    try {
      await api.deleteRecipe(existing.id);
      onDeleted?.(existing.id);
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={isNew ? "Salvar receita" : `Editar ${existing!.name}`}
      onClick={onClose}
    >
      <div className="prompt-detail-modal recipe-save-modal surface" onClick={(e) => e.stopPropagation()}>
        <div className="sec-title">
          <span className="pdm-head-title">
            <Bookmark size={15} />
            <span>{isNew ? "Salvar receita de criação" : existing!.name}</span>
          </span>
          <button type="button" className="icon-chip" aria-label="Fechar" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <div className="pdm-grid">
          <div className="pdm-thumb-col">
            <div className="pdm-thumb-box">
              {coverPreview ? (
                <img src={coverPreview} alt={name || "Capa da receita"} />
              ) : (
                <div className="pdm-thumb-empty">
                  <Bookmark size={24} />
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
                  setPendingCoverFile(f);
                  setPendingCoverOutputId(null);
                  setPendingCoverUploadId(null);
                  setClearCover(false);
                  setCoverPreviewSafe(URL.createObjectURL(f), true);
                }
                e.target.value = "";
              }}
            />
            <div className="pdm-thumb-actions">
              <button type="button" className="pill pill-sm" onClick={() => setPickerOpen(true)}>
                <ImagePlus size={12} />
                <span>Galeria</span>
              </button>
              <button
                type="button"
                className="pill pill-sm"
                onClick={() => fileRef.current?.click()}
              >
                <Upload size={12} />
                <span>Arquivo</span>
              </button>
              {coverPreview && (
                <button
                  type="button"
                  className="pill pill-sm"
                  aria-label="Remover capa"
                  onClick={() => {
                    setCoverPreview(null);
                    setPendingCoverFile(null);
                    setPendingCoverOutputId(null);
                    setPendingCoverUploadId(null);
                    setClearCover(true);
                  }}
                >
                  <X size={12} />
                </button>
              )}
            </div>
            <div className="pdm-meta-tag">
              <span className="meta-k">Família</span>
              <span>{seed.sourceApp.family_label || seed.sourceApp.model_family || seed.sourceApp.id}</span>
            </div>
          </div>

          <div className="pdm-fields">
            <div className="pdm-field">
              <label className="meta-k" htmlFor="rsm-name">Nome</label>
              <input
                id="rsm-name"
                className="s-field"
                value={name}
                placeholder="Ex.: Retrato Filme 35mm, Anime Limpo…"
                onChange={(e) => setName(e.target.value)}
                autoFocus
              />
            </div>

            <div className="pdm-field">
              <label className="meta-k" htmlFor="rsm-desc">Notas (opcional)</label>
              <input
                id="rsm-desc"
                className="s-field"
                value={description}
                placeholder="Quando usar, triggers dos LoRAs…"
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>

            <div className="pdm-field">
              <span className="meta-k">Sempre incluído nesta receita</span>
              <div className="rsm-summary-chips">
                <span className="rsm-chip">
                  <Layers size={11} />
                  {loras.length} LoRA{loras.length === 1 ? "" : "s"}
                </span>
                {speedLabel && <span className="rsm-chip">Perfil: {speedLabel}</span>}
                <span className="rsm-chip">Parâmetros técnicos</span>
              </div>
              {loras.length > 0 && (
                <div className="rsm-lora-list">
                  {loras.map((l) => (
                    <div className="rsm-lora-row" key={l.name}>
                      <span className="truncate">{l.name.split(/[\\/]/).pop()}</span>
                      <span className="rsm-lora-w">{Number(l.strength_model ?? 1).toFixed(2)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="pdm-field">
              <span className="meta-k">Incluir também (opcional)</span>
              <div className="rsm-checks">
                <label className="rsm-check">
                  <input
                    type="checkbox"
                    checked={includeAspect}
                    onChange={(e) => setIncludeAspect(e.target.checked)}
                  />
                  <span>Proporção (aspect ratio)</span>
                </label>
                <label className="rsm-check">
                  <input
                    type="checkbox"
                    checked={includeDimensions}
                    onChange={(e) => setIncludeDimensions(e.target.checked)}
                  />
                  <span>Resolução / megapixels / duração</span>
                </label>
                <label className="rsm-check">
                  <input
                    type="checkbox"
                    checked={includePrompts}
                    onChange={(e) => setIncludePrompts(e.target.checked)}
                  />
                  <span>
                    Presets de prompt e cinema{presetCount > 0 ? ` (${presetCount})` : ""}
                  </span>
                </label>
                <label className="rsm-check">
                  <input
                    type="checkbox"
                    checked={favorite}
                    onChange={(e) => setFavorite(e.target.checked)}
                  />
                  <span>Fixar como favorita</span>
                </label>
              </div>
              <span className="pdm-sref-hint">
                Prompt, seed e mídias anexadas nunca são sobrescritos ao aplicar uma receita.
              </span>
            </div>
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
            <span>{saving ? "Salvando…" : isNew ? "Salvar receita" : "Atualizar"}</span>
          </button>
        </div>
      </div>

      {pickerOpen && (
        <MediaSourcePicker
          kind="image"
          title="Capa da receita"
          outputs={outputs}
          onUploadFile={(file) => {
            setPendingCoverFile(file);
            setPendingCoverOutputId(null);
            setPendingCoverUploadId(null);
            setClearCover(false);
            setCoverPreviewSafe(URL.createObjectURL(file), true);
            setPickerOpen(false);
          }}
          onPickOutput={(out) => {
            setPendingCoverOutputId(out.id);
            setPendingCoverFile(null);
            setPendingCoverUploadId(null);
            setClearCover(false);
            setCoverPreview(out.url);
            setPickerOpen(false);
          }}
          onPickUpload={(up: MediaRef) => {
            setPendingCoverUploadId(up.id);
            setPendingCoverFile(null);
            setPendingCoverOutputId(null);
            setClearCover(false);
            setCoverPreview(up.url ?? `/api/uploads/${up.id}/file`);
            setPickerOpen(false);
          }}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </div>
  );
}
