import { ArrowRight, Loader2, Minimize2, Plus, Sparkles, Volume2, X } from "lucide-react";
import type { MediaRef, StudioApp } from "../../types";
import { PromptEditor, type MentionOption } from "../PromptEditor";
import { VideoThumb } from "../VideoThumb";

interface ComposerPromptModalProps {
  app: StudioApp;
  prompt: string;
  placeholder: string;
  mode: "generate" | "edit";
  mentionOptions: MentionOption[];
  mentionRefs: MediaRef[];
  mediaRefs: MediaRef[];
  showMediaStrip: boolean;
  canAttachRefineRefs: boolean;
  maxMediaRefs: number;
  hasPromptContent: boolean;
  isUpscaleApp: boolean;
  isOutpaintApp: boolean;
  hasBaseSource: boolean;
  hasUpscaleSource: boolean;
  hasOutpaintSource: boolean;
  autoRefine: boolean;
  refining: boolean;
  onChangePrompt: (next: string) => void;
  onChangeMediaRefs: (next: MediaRef[]) => void;
  onUploadFile: (file: File) => void;
  onUnsupportedDrop?: () => void;
  onRefineNow: () => void;
  onGenerate: () => void;
  onInspectRef: (item: { ref: MediaRef; label: string }) => void;
  onOpenPicker: () => void;
  onClose: () => void;
}

export function ComposerPromptModal({
  app,
  prompt,
  placeholder,
  mode,
  mentionOptions,
  mentionRefs,
  mediaRefs,
  showMediaStrip,
  canAttachRefineRefs,
  maxMediaRefs,
  hasPromptContent,
  isUpscaleApp,
  isOutpaintApp,
  hasBaseSource,
  hasUpscaleSource,
  hasOutpaintSource,
  autoRefine,
  refining,
  onChangePrompt,
  onChangeMediaRefs,
  onUploadFile,
  onUnsupportedDrop,
  onRefineNow,
  onGenerate,
  onInspectRef,
  onOpenPicker,
  onClose,
}: ComposerPromptModalProps) {
  const canSubmit =
    (hasPromptContent || isUpscaleApp || isOutpaintApp) &&
    !refining &&
    (mode !== "edit" || hasBaseSource) &&
    (!isUpscaleApp || hasUpscaleSource) &&
    (!isOutpaintApp || hasOutpaintSource);

  return (
    <div
      className="prompt-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Editor de prompt"
      onClick={onClose}
    >
      <div
        className={`prompt-modal surface ${mentionOptions.length > 0 ? "with-refs" : ""}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="prompt-modal-head">
          <span className="prompt-modal-title">Prompt</span>
          <span className="prompt-modal-hint">Digite @ para mencionar referências · Ctrl+Enter para gerar</span>
          <button
            type="button"
            className="icon-chip"
            title="Fechar (Esc)"
            aria-label="Fechar editor de prompt"
            onClick={onClose}
          >
            <Minimize2 size={14} />
          </button>
        </div>
        <div className="prompt-modal-layout">
          {(mentionOptions.length > 0 || showMediaStrip) && (
            <aside className="prompt-modal-refs" aria-label="Referências anexadas">
              <div className="dr-sec-k">
                <span>{canAttachRefineRefs ? "Só Refine" : "Referências"}</span>
              </div>
              <div className="prompt-modal-refs-list">
                {mentionOptions.map((opt) => {
                  const canRemove = opt.ref.role !== "source";
                  const badgeText = canAttachRefineRefs
                    ? opt.ref.role === "style_ref"
                      ? "Estilo"
                      : "Refine"
                    : `${opt.label}${
                        opt.ref.role === "source"
                          ? " · Base"
                          : opt.ref.role === "style_ref"
                            ? " · Estilo"
                            : ""
                      }`;
                  return (
                    <div
                      key={opt.ref.id}
                      className="pm-ref-card"
                      role="button"
                      tabIndex={0}
                      title={`Ver ${badgeText} em tela cheia`}
                      onClick={() => onInspectRef({ ref: opt.ref, label: badgeText })}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onInspectRef({ ref: opt.ref, label: badgeText });
                        }
                      }}
                    >
                      {opt.thumbUrl ? (
                        <img src={opt.thumbUrl} alt={opt.ref.fileName} />
                      ) : opt.kind === "video" ? (
                        <VideoThumb
                          src={opt.ref.url ?? `/api/uploads/${opt.ref.id}/file`}
                          hoverPlay
                        />
                      ) : (
                        <div className="pm-ref-placeholder">
                          <Volume2 size={18} />
                          <span>AUDIO</span>
                        </div>
                      )}
                      <span className="pm-ref-badge">{badgeText}</span>
                      {canRemove && (
                        <button
                          type="button"
                          className="pm-ref-remove"
                          title="Remover referência"
                          aria-label="Remover referência"
                          onClick={(e) => {
                            e.stopPropagation();
                            onChangeMediaRefs(mediaRefs.filter((r) => r.id !== opt.ref.id));
                          }}
                        >
                          <X size={11} />
                        </button>
                      )}
                    </div>
                  );
                })}
                {showMediaStrip && mediaRefs.length < maxMediaRefs && (
                  <button
                    type="button"
                    className="pm-ref-add"
                    title="Adicionar referência"
                    aria-label="Adicionar referência"
                    onClick={onOpenPicker}
                  >
                    <Plus size={18} />
                  </button>
                )}
              </div>
            </aside>
          )}
          <div className="prompt-modal-body">
            <PromptEditor
              value={prompt}
              placeholder={placeholder}
              mentionRefs={app.has_media_refs ? mentionRefs : []}
              expanded
              autoFocus
              onChange={onChangePrompt}
              onSubmit={() => {
                if (canSubmit) {
                  onClose();
                  onGenerate();
                }
              }}
              onUploadImageFile={showMediaStrip ? onUploadFile : undefined}
              onUnsupportedDrop={onUnsupportedDrop}
            />
          </div>
        </div>
        <div className="prompt-modal-foot">
          <button
            type="button"
            className="pill"
            disabled={autoRefine || refining || !hasPromptContent}
            onClick={onRefineNow}
          >
            {refining ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />}
            <span>Refinar</span>
          </button>
          <button
            type="button"
            className="send-btn"
            title="Gerar (Ctrl+Enter)"
            aria-label="Gerar"
            disabled={!canSubmit}
            onClick={() => {
              onClose();
              onGenerate();
            }}
          >
            <ArrowRight size={17} strokeWidth={2.4} />
          </button>
        </div>
      </div>
    </div>
  );
}
