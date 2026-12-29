import {
  AudioWaveform,
  BookOpen,
  Compass,
  Expand,
  Film,
  Grid2x2,
  Image as ImageIcon,
  Images,
  ImageUp,
  Layers,
  LogOut,
  PencilRuler,
  Scaling,
  Settings,
  Wand2,
} from "lucide-react";
import { postMessageToParent } from "../utils/parentOrigin";

export type ActiveView =
  | "home"
  | "image-gen"
  | "image-edit"
  | "image-upscale"
  | "image-outpaint"
  | "video"
  | "upscale"
  | "audio"
  | "standalone"
  | "apps"
  | "gallery"
  | "loras"
  | "prompts"
  | "preset-maker";

export interface RailProps {
  activeView: ActiveView;
  availableGroups: Set<string>;
  comfyOnline: boolean;
  comfyUrl: string;
  settingsOpen: boolean;
  onSelectView: (view: ActiveView) => void;
  onOpenSettings: () => void;
}

export function Rail({
  activeView,
  availableGroups,
  comfyOnline,
  comfyUrl,
  settingsOpen,
  onSelectView,
  onOpenSettings,
}: RailProps) {
  const hasEdit = availableGroups.has("image-edit");
  const hasImageUpscale = availableGroups.has("image-upscale");
  const hasOutpaint = availableGroups.has("image-outpaint");
  const hasVideo = availableGroups.has("video");
  const hasUpscale = availableGroups.has("upscale");
  const hasAudio = availableGroups.has("audio");
  const hasStandalone = availableGroups.has("standalone");

  return (
    <nav className="rail surface" aria-label="Navegação principal">
      <button
        type="button"
        className={`rail-brand ${activeView === "home" ? "active" : ""}`}
        aria-label="Início"
        data-tip="Início"
        onClick={() => onSelectView("home")}
      >
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <polygon points="12 2 21 7 21 17 12 22 3 17 3 7 12 2" />
          <circle cx="12" cy="12" r="2.8" fill="currentColor" />
        </svg>
      </button>

      <button
        type="button"
        className={`rail-btn ${activeView === "image-gen" ? "active" : ""}`}
        aria-label="Imagem"
        data-tip="Imagem"
        onClick={() => onSelectView("image-gen")}
      >
        <ImageIcon size={18} />
      </button>

      {hasEdit && (
        <button
          type="button"
          className={`rail-btn ${activeView === "image-edit" ? "active" : ""}`}
          aria-label="Edição"
          data-tip="Edição"
          onClick={() => onSelectView("image-edit")}
        >
          <PencilRuler size={18} />
        </button>
      )}

      {hasImageUpscale && (
        <button
          type="button"
          className={`rail-btn ${activeView === "image-upscale" ? "active" : ""}`}
          aria-label="Refino & Upscale Imagem"
          data-tip="Refino & Upscale"
          onClick={() => onSelectView("image-upscale")}
        >
          <ImageUp size={18} />
        </button>
      )}

      {hasOutpaint && (
        <button
          type="button"
          className={`rail-btn ${activeView === "image-outpaint" ? "active" : ""}`}
          aria-label="Outpaint"
          data-tip="Outpaint"
          onClick={() => onSelectView("image-outpaint")}
        >
          <Expand size={17} />
        </button>
      )}

      {hasVideo && (
        <button
          type="button"
          className={`rail-btn ${activeView === "video" ? "active" : ""}`}
          aria-label="Vídeo"
          data-tip="Vídeo"
          onClick={() => onSelectView("video")}
        >
          <Film size={18} />
        </button>
      )}

      {hasUpscale && (
        <button
          type="button"
          className={`rail-btn ${activeView === "upscale" ? "active" : ""}`}
          aria-label="Upscale Vídeo"
          data-tip="Upscale Vídeo"
          onClick={() => onSelectView("upscale")}
        >
          <Scaling size={17} />
        </button>
      )}

      {hasAudio && (
        <button
          type="button"
          className={`rail-btn ${activeView === "audio" ? "active" : ""}`}
          aria-label="Som"
          data-tip="Som"
          onClick={() => onSelectView("audio")}
        >
          <AudioWaveform size={18} />
        </button>
      )}

      {hasStandalone && (
        <button
          type="button"
          className={`rail-btn ${activeView === "standalone" ? "active" : ""}`}
          aria-label="Específicos"
          data-tip="Específicos"
          onClick={() => onSelectView("standalone")}
        >
          <Compass size={17} />
        </button>
      )}

      <div className="rail-sep" />

      <button
        type="button"
        className={`rail-btn ${activeView === "apps" ? "active" : ""}`}
        aria-label="Apps"
        data-tip="Apps"
        onClick={() => onSelectView("apps")}
      >
        <Grid2x2 size={18} />
      </button>

      <button
        type="button"
        className={`rail-btn ${activeView === "gallery" ? "active" : ""}`}
        aria-label="Galeria Geral"
        data-tip="Galeria Geral"
        onClick={() => onSelectView("gallery")}
      >
        <Images size={17} />
      </button>

      <button
        type="button"
        className={`rail-btn ${activeView === "loras" ? "active" : ""}`}
        aria-label="LoRAs & CivitAI"
        data-tip="LoRAs & CivitAI"
        onClick={() => onSelectView("loras")}
      >
        <Layers size={17} />
      </button>

      <button
        type="button"
        className={`rail-btn ${activeView === "prompts" ? "active" : ""}`}
        aria-label="Biblioteca de Prompts"
        data-tip="Prompts"
        onClick={() => onSelectView("prompts")}
      >
        <BookOpen size={17} />
      </button>

      <button
        type="button"
        className={`rail-btn ${activeView === "preset-maker" ? "active" : ""}`}
        aria-label="Fabricar Preset com IA"
        data-tip="Fabricar Preset"
        onClick={() => onSelectView("preset-maker")}
      >
        <Wand2 size={17} />
      </button>

      <div className="rail-sep" />

      <button
        type="button"
        className={`rail-btn ${settingsOpen ? "active" : ""}`}
        aria-label="Configurações"
        data-tip="Configurações"
        onClick={onOpenSettings}
      >
        <Settings size={17} />
      </button>

      <a
        href={comfyUrl}
        className="rail-btn rail-exit"
        aria-label="Voltar para o ComfyUI"
        data-tip={comfyOnline ? "Voltar ao ComfyUI" : "ComfyUI offline"}
        onClick={(e) => {
          if (window.parent !== window) {
            e.preventDefault();
            postMessageToParent({ type: "comfy-studio:open-comfyui" });
          }
        }}
      >
        <LogOut size={16} />
        <span className={`comfy-led ${comfyOnline ? "" : "offline"}`} />
      </a>
    </nav>
  );
}
