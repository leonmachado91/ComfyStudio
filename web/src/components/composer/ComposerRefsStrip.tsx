import { Film, ImagePlus, Link2, Plus, Sparkles, Volume2, X } from "lucide-react";
import type { RefObject } from "react";
import type { MediaRef } from "../../types";
import type { MentionOption } from "../PromptEditor";
import { VideoThumb } from "../VideoThumb";

interface KeyframeSlotProps {
  role: "first_frame" | "last_frame";
  label: string;
  mediaRef: MediaRef | null;
  inputRef: RefObject<HTMLInputElement | null>;
  onUploadKeyframe?: (file: File, role: "first_frame" | "last_frame") => void;
  onInspect: (item: { ref: MediaRef; label: string; onRemove?: () => void }) => void;
  onOpenPicker: (role: "first_frame" | "last_frame") => void;
  onRemove: (role: "first_frame" | "last_frame") => void;
}

export function ComposerKeyframeSlot({
  role,
  label,
  mediaRef: ref,
  inputRef,
  onUploadKeyframe,
  onInspect,
  onOpenPicker,
  onRemove,
}: KeyframeSlotProps) {
  return (
    <div
      className={`kf-slot surface ${ref ? "filled" : ""}`}
      title={ref ? `${label}: ${ref.fileName} (clique para ver)` : `Anexar ${label.toLowerCase()}`}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const f = Array.from(e.dataTransfer.files ?? []).find((x) => x.type.startsWith("image/"));
        if (f && onUploadKeyframe) onUploadKeyframe(f, role);
      }}
      onClick={() => {
        if (ref) {
          onInspect({ ref, label, onRemove: () => onRemove(role) });
        } else {
          onOpenPicker(role);
        }
      }}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          if (ref) onInspect({ ref, label, onRemove: () => onRemove(role) });
          else onOpenPicker(role);
        }
      }}
    >
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f && onUploadKeyframe) onUploadKeyframe(f, role);
          e.target.value = "";
        }}
      />
      {ref ? (
        <>
          <img src={ref.url ?? `/api/uploads/${ref.id}/file`} alt={label} />
          <span className="kf-badge">{label}</span>
          <button
            type="button"
            className="ref-remove"
            title={`Remover ${label.toLowerCase()}`}
            aria-label={`Remover ${label.toLowerCase()}`}
            onClick={(e) => {
              e.stopPropagation();
              onRemove(role);
            }}
          >
            <X size={10} />
          </button>
        </>
      ) : (
        <div className="kf-empty">
          <ImagePlus size={18} />
          <span>{label}</span>
        </div>
      )}
    </div>
  );
}

interface ComposerRefsStripProps {
  mediaRefs: MediaRef[];
  mentionOptions: MentionOption[];
  mode: "generate" | "edit";
  canAttachRefineRefs: boolean;
  lockRefAspect: boolean;
  maxMediaRefs: number;
  mediaAccept: string;
  acceptsVideoOrAudio: boolean;
  fileInputRef: RefObject<HTMLInputElement | null>;
  onChangeMediaRefs: (next: MediaRef[]) => void;
  onUploadFile: (file: File) => void;
  onInspect: (item: { ref: MediaRef; label: string; onRemove?: () => void }) => void;
  onOpenPicker: () => void;
}

export function ComposerRefsStrip({
  mediaRefs,
  mentionOptions,
  mode,
  canAttachRefineRefs,
  lockRefAspect,
  maxMediaRefs,
  mediaAccept,
  acceptsVideoOrAudio,
  fileInputRef,
  onChangeMediaRefs,
  onUploadFile,
  onInspect,
  onOpenPicker,
}: ComposerRefsStripProps) {
  const orderedStripRefs = [...mediaRefs].sort((a, b) => {
    const ra = a.role === "source" ? 0 : a.role === "style_ref" ? 2 : 1;
    const rb = b.role === "source" ? 0 : b.role === "style_ref" ? 2 : 1;
    return ra - rb;
  });

  return (
    <div className={`refs-strip ${canAttachRefineRefs ? "is-refine-only" : ""}`}>
      {canAttachRefineRefs && (
        <span
          className="refs-refine-only-tag"
          title="Este app é só texto — estas imagens são lidas apenas pelo AI Refine para descrever o estilo ou contexto no prompt."
        >
          <Sparkles size={10} />
          <span>Só Refine</span>
        </span>
      )}
      {orderedStripRefs.map((ref, idx) => {
        const mentionOpt = mentionOptions.find((m) => m.ref.id === ref.id);
        const label =
          mentionOpt?.label ?? (mode === "edit" ? `image${idx + 2}` : `image${idx + 1}`);
        const isStyleRef = ref.role === "style_ref";
        const refUrl = ref.url ?? `/api/uploads/${ref.id}/file`;
        const isVideo = (ref.mimeType ?? "").startsWith("video/");
        const isAudio = (ref.mimeType ?? "").startsWith("audio/");
        const displayTitle = isStyleRef
          ? `${label} · ${ref.label ?? "Referência de estilo"}`
          : `Ver ${label} (${ref.fileName})`;
        const inspectLabel = canAttachRefineRefs
          ? isStyleRef
            ? `Só Refine · ${ref.label ?? "Estilo"}`
            : "Só Refine"
          : isStyleRef
            ? `${label} · ${ref.label ?? "Estilo"}`
            : label;
        return (
          <div
            className={`ref-thumb ref-thumb-btn ${isAudio ? "is-audio" : ""} ${isStyleRef ? "is-style-ref" : ""} ${canAttachRefineRefs ? "is-refine-only" : ""}`}
            key={ref.id}
            title={
              canAttachRefineRefs
                ? `${isStyleRef ? ref.label ?? "Estilo" : ref.fileName} (lida só pelo AI Refine)`
                : displayTitle
            }
            role="button"
            tabIndex={0}
            onClick={() =>
              onInspect({
                ref,
                label: inspectLabel,
                onRemove: () => onChangeMediaRefs(mediaRefs.filter((r) => r.id !== ref.id)),
              })
            }
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onInspect({ ref, label: inspectLabel });
              }
            }}
          >
            {isVideo ? (
              <>
                <VideoThumb src={refUrl} />
                <span className="ref-kind-badge" title="Vídeo">
                  <Film size={9} />
                </span>
              </>
            ) : isAudio ? (
              <div className="ref-audio-tile">
                <Volume2 size={14} />
              </div>
            ) : (
              <img src={refUrl} alt={ref.fileName} />
            )}
            {isStyleRef && (
              <span className="ref-style-badge" title={ref.label ?? "Referência de estilo"}>
                Estilo
              </span>
            )}
            {!isVideo && !isAudio && !isStyleRef && !canAttachRefineRefs && idx === 0 && lockRefAspect && mode !== "edit" && (
              <span className="ref-lock-badge" title="Proporção travada na Ref 1">
                <Link2 size={9} />
              </span>
            )}
            <button
              type="button"
              className="ref-remove"
              title="Remover referência"
              aria-label="Remover referência"
              onClick={(e) => {
                e.stopPropagation();
                onChangeMediaRefs(mediaRefs.filter((r) => r.id !== ref.id));
              }}
            >
              <X size={10} />
            </button>
          </div>
        );
      })}
      {mediaRefs.length < maxMediaRefs && (
        <>
          <input
            ref={fileInputRef}
            type="file"
            accept={mediaAccept}
            multiple
            hidden
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              for (const f of files.slice(0, maxMediaRefs - mediaRefs.length)) {
                onUploadFile(f);
              }
              e.target.value = "";
            }}
          />
          <button
            type="button"
            className="ref-add"
            title={
              canAttachRefineRefs
                ? "Adicionar imagem guia para o AI Refine (não vai pro modelo)"
                : acceptsVideoOrAudio
                  ? "Adicionar referência (imagem, vídeo ou áudio)"
                  : "Adicionar imagem de referência"
            }
            aria-label={
              canAttachRefineRefs
                ? "Adicionar imagem para AI Refine"
                : acceptsVideoOrAudio
                  ? "Adicionar referência de mídia"
                  : "Adicionar imagem de referência"
            }
            onClick={onOpenPicker}
          >
            <Plus size={16} />
          </button>
        </>
      )}
    </div>
  );
}
