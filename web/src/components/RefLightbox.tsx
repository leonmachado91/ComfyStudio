import { Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { MediaRef } from "../types";

interface RefLightboxProps {
  mediaRef: MediaRef;
  label?: string;
  onRemove?: () => void;
  onClose: () => void;
}

export function RefLightbox({ mediaRef, label, onRemove, onClose }: RefLightboxProps) {
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    setBroken(false);
  }, [mediaRef.id, mediaRef.url]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const roleText =
    label ??
    (mediaRef.role === "mask"
      ? "Máscara"
      : mediaRef.role === "source"
        ? "Imagem base"
        : "Referência");
  const src = mediaRef.url ?? `/api/uploads/${mediaRef.id}/file`;
  const mime = (mediaRef.mimeType ?? "").toLowerCase();
  const isVideo = mime.startsWith("video/");
  const isAudio = mime.startsWith("audio/");

  return (
    <div
      className="ref-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label="Visualizar referência"
      onClick={onClose}
    >
      <button
        type="button"
        className="preview-close surface"
        title="Fechar (Esc)"
        aria-label="Fechar referência"
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
      >
        <X size={16} />
      </button>
      <div className="ref-lightbox-meta surface" onClick={(e) => e.stopPropagation()}>
        <span>
          {roleText}
          {" · "}
          {mediaRef.fileName}
        </span>
        {onRemove && (
          <button
            type="button"
            className="ref-lightbox-remove"
            title={`Remover ${roleText.toLowerCase()}`}
            aria-label={`Remover ${roleText.toLowerCase()}`}
            onClick={(e) => {
              e.stopPropagation();
              onRemove();
              onClose();
            }}
          >
            <Trash2 size={13} />
          </button>
        )}
      </div>
      {broken ? (
        <div className="ref-lightbox-audio surface" onClick={(e) => e.stopPropagation()}>
          <span className="queue-sub">Arquivo indisponível ou removido.</span>
        </div>
      ) : isVideo ? (
        <video
          src={src}
          controls
          autoPlay
          loop
          playsInline
          className="ref-lightbox-img"
          onError={() => setBroken(true)}
          onClick={(e) => e.stopPropagation()}
        />
      ) : isAudio ? (
        <div className="ref-lightbox-audio surface" onClick={(e) => e.stopPropagation()}>
          <audio src={src} controls autoPlay onError={() => setBroken(true)} />
        </div>
      ) : (
        <img
          src={src}
          alt={mediaRef.fileName}
          className="ref-lightbox-img"
          onError={() => setBroken(true)}
          onClick={(e) => e.stopPropagation()}
        />
      )}
    </div>
  );
}
