import {
  ArrowRight,
  ChevronUp,
  Clock,
  Copy,
  Dices,
  Eraser,
  Film,
  Hexagon,
  ImagePlus,
  Layers,
  Link2,
  Loader2,
  Maximize2,
  Minimize2,
  Monitor,
  Plus,
  RotateCcw,
  RotateCw,
  Scaling,
  SlidersHorizontal,
  Sparkles,
  Square,
  Volume2,
  X,
  Zap,
} from "lucide-react";
import type { ComponentType } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ExtensionErrorBoundary } from "../extensions/ExtensionErrorBoundary";
import type { ExtensionComposerProps, ExtensionInspectorProps } from "../extensions/sdk";
import type { JobRecord, LoraItem, LoraSelection, MediaRef, OutputArtifact, SelectOption, StudioApp } from "../types";
import { AspectIcon } from "./AspectIcon";
import { MediaSourcePicker } from "./MediaSourcePicker";
import { buildMentionOptions, PromptEditor } from "./PromptEditor";
import { PromptPresetsPill } from "./PromptPresetsPill";
import { RangeSlider } from "./RangeSlider";
import { RecipePill } from "./RecipePill";
import { RefLightbox } from "./RefLightbox";
import { VideoThumb } from "./VideoThumb";
import type { GenerationRecipe, PromptPreset } from "../types";

interface ComposerProps {
  app: StudioApp;
  siblingApps: StudioApp[];
  appsById?: Record<string, StudioApp>;
  values: Record<string, unknown>;
  availableLoras: LoraItem[];
  promptPresets?: PromptPreset[];
  activePromptPresetIds?: string[];
  disabledStyleRefIds?: string[];
  recipes?: GenerationRecipe[];
  appliedRecipeId?: string | null;
  appliedRecipeDirty?: boolean;
  galleryOutputs?: OutputArtifact[];
  activeJobs: JobRecord[];
  autoRefine: boolean;
  refining: boolean;
  refineFlash: boolean;
  globalRefMaxMp: number;
  mode?: "generate" | "edit";
  hasMask?: boolean;
  hasBaseSource?: boolean;
  baseSourceRef?: MediaRef | null;
  hasUpscaleSource?: boolean;
  hasOutpaintSource?: boolean;
  outpaintControls?: {
    sourceWidth: number;
    sourceHeight: number;
    padLeft: number;
    padRight: number;
    padTop: number;
    padBottom: number;
    rotateDeg: number;
    onApplyAspect: (ratio: number) => void;
    onExpandUniform: (pct: number) => void;
    onChangeRotate: (deg: number) => void;
    onResetFrame: () => void;
  } | null;
  canRepeatLast?: boolean;
  comfyUrl?: string;
  composerSlot?: ComponentType<ExtensionComposerProps>;
  inspectorSlot?: ComponentType<ExtensionInspectorProps>;
  onSelectApp: (appId: string) => void;
  onChange: (key: string, value: unknown) => void;
  onUploadFile: (file: File) => void;
  onPickMediaRef?: (mediaRef: MediaRef, role?: "reference" | "first_frame" | "last_frame") => void;
  onPickMediaRefs?: (mediaRefs: MediaRef[]) => void;
  onPickGalleryRef?: (output: OutputArtifact, role?: "reference" | "first_frame" | "last_frame") => void;
  onPickGalleryRefs?: (outputs: OutputArtifact[]) => void;
  onUploadKeyframe?: (file: File, role: "first_frame" | "last_frame") => void;
  onUnsupportedDrop?: () => void;
  onToggleAutoRefine: () => void;
  onRefineNow: () => void;
  onChangePromptPresetIds?: (nextIds: string[] | ((prev: string[]) => string[])) => void;
  onToggleStyleRef?: (presetId: string) => void;
  onOpenPromptsLibrary?: () => void;
  onApplyRecipe?: (recipe: GenerationRecipe) => void;
  onSaveNewRecipe?: () => void;
  onUpdateAppliedRecipe?: (recipe: GenerationRecipe) => void;
  onEditRecipe?: (recipe: GenerationRecipe) => void;
  onToggleRecipeFavorite?: (recipe: GenerationRecipe) => void;
  onDeleteRecipe?: (recipe: GenerationRecipe) => void;
  onToggleOutputFavorite?: (output: OutputArtifact) => void;
  onDeleteOutput?: (output: OutputArtifact) => void;
  onRepeatLast?: () => void;
  onClearAll?: () => void;
  onGenerate: () => void;
  onCancelJob: (jobId: string) => void;
}

type PopoverKind =
  | "model"
  | "speed"
  | "aspect"
  | "resolution"
  | "duration"
  | "scale"
  | "denoise"
  | "prompts"
  | "recipes"
  | "loras"
  | "params"
  | "quantity"
  | null;

const OUTPAINT_ASPECT_OPTIONS: Array<{ value: string; label: string; icon: string; ratio: number }> = [
  { value: "1:1", label: "1:1", icon: "square", ratio: 1 },
  { value: "4:3", label: "4:3", icon: "landscape", ratio: 4 / 3 },
  { value: "3:2", label: "3:2", icon: "landscape", ratio: 3 / 2 },
  { value: "16:9", label: "16:9", icon: "wide", ratio: 16 / 9 },
  { value: "2:3", label: "2:3", icon: "portrait", ratio: 2 / 3 },
  { value: "3:4", label: "3:4", icon: "portrait", ratio: 3 / 4 },
  { value: "9:16", label: "9:16", icon: "tall", ratio: 9 / 16 },
  { value: "21:9", label: "21:9", icon: "ultrawide", ratio: 21 / 9 },
];

function normalizeOptions(raw: Array<string | SelectOption> | undefined): SelectOption[] {
  if (!raw) return [];
  return raw.map((opt) => (typeof opt === "string" ? { value: opt, label: opt } : opt));
}

function shortAspectLabel(raw: string): string {
  const m = raw.match(/(\d+:\d+)/);
  return m ? m[1] : raw;
}

export function Composer({
  app,
  siblingApps,
  appsById,
  values,
  availableLoras,
  promptPresets = [],
  activePromptPresetIds = [],
  disabledStyleRefIds = [],
  recipes = [],
  appliedRecipeId = null,
  appliedRecipeDirty = false,
  galleryOutputs = [],
  activeJobs,
  autoRefine,
  refining,
  refineFlash,
  globalRefMaxMp,
  mode = "generate",
  hasMask = false,
  hasBaseSource = false,
  baseSourceRef = null,
  hasUpscaleSource = false,
  hasOutpaintSource = false,
  outpaintControls = null,
  canRepeatLast = false,
  comfyUrl,
  composerSlot: ComposerSlot,
  inspectorSlot: InspectorSlot,
  onSelectApp,
  onChange,
  onUploadFile,
  onPickMediaRef,
  onPickMediaRefs,
  onPickGalleryRef,
  onPickGalleryRefs,
  onUploadKeyframe,
  onUnsupportedDrop,
  onToggleAutoRefine,
  onRefineNow,
  onChangePromptPresetIds,
  onToggleStyleRef,
  onOpenPromptsLibrary,
  onApplyRecipe,
  onSaveNewRecipe,
  onUpdateAppliedRecipe,
  onEditRecipe,
  onToggleRecipeFavorite,
  onDeleteRecipe,
  onToggleOutputFavorite,
  onDeleteOutput,
  onRepeatLast,
  onClearAll,
  onGenerate,
  onCancelJob,
}: ComposerProps) {
  const [popover, setPopover] = useState<PopoverKind>(null);
  const [promptExpanded, setPromptExpanded] = useState(false);
  const [inspectedRef, setInspectedRef] = useState<{
    ref: MediaRef;
    label: string;
    onRemove?: () => void;
  } | null>(null);
  const [mediaPickerTarget, setMediaPickerTarget] = useState<"reference" | "first_frame" | "last_frame" | null>(null);
  const [paramsTab, setParamsTab] = useState<"general" | "advanced">("general");
  const [loraQuery, setLoraQuery] = useState("");
  const [expandPct, setExpandPct] = useState(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const firstFrameInputRef = useRef<HTMLInputElement | null>(null);
  const lastFrameInputRef = useRef<HTMLInputElement | null>(null);
  const activeAnchorRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!promptExpanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !inspectedRef) setPromptExpanded(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [promptExpanded, inspectedRef]);

  useEffect(() => {
    if (!popover) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPopover(null);
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (activeAnchorRef.current?.contains(target)) {
        return;
      }
      setPopover(null);
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [popover]);

  const prompt = String(values.prompt ?? "");
  const hasPromptContent = Boolean(prompt.trim() || activePromptPresetIds.length > 0);
  const loras = (Array.isArray(values.loras) ? values.loras : []) as LoraSelection[];
  const mediaRefsModule = app.modules.find((m) => m.kind === "media_refs");
  const canAttachRefineRefs =
    !app.has_media_refs &&
    !app.has_keyframes &&
    Boolean(app.refine_multimodal) &&
    (app.group === "image-gen" || app.group === "video") &&
    app.output_kind !== "audio";
  const showMediaStrip = app.has_media_refs || canAttachRefineRefs;
  const maxMediaRefs = app.has_media_refs
    ? typeof mediaRefsModule?.options?.max === "number"
      ? mediaRefsModule.options.max
      : 4
    : 6;
  const mediaAccept = app.has_media_refs
    ? typeof mediaRefsModule?.options?.accept === "string"
      ? mediaRefsModule.options.accept
      : "image/*"
    : "image/*";
  const acceptsVideoOrAudio =
    mediaAccept.includes("video/") || mediaAccept.includes("audio/");
  const isSupportedRefFile = (file: File) => {
    if (file.type.startsWith("image/")) return true;
    if (mediaAccept.includes("video/") && file.type.startsWith("video/")) return true;
    if (mediaAccept.includes("audio/") && file.type.startsWith("audio/")) return true;
    return false;
  };

  const allMediaRefs = (Array.isArray(values.media_refs) ? values.media_refs : []) as MediaRef[];
  const firstFrameRef = app.has_keyframes
    ? allMediaRefs.find((r) => r.role === "first_frame") ?? null
    : null;
  const lastFrameRef = app.has_keyframes
    ? allMediaRefs.find((r) => r.role === "last_frame") ?? null
    : null;
  const mediaRefs = mode === "edit"
    ? allMediaRefs.filter((r) => r.role !== "source" && r.role !== "mask")
    : app.has_keyframes
      ? []
      : allMediaRefs;
  const mentionRefs = useMemo(() => {
    if (mode === "edit" && baseSourceRef) {
      return [{ ...baseSourceRef, role: "source" as const }, ...mediaRefs];
    }
    return mediaRefs;
  }, [mode, baseSourceRef, mediaRefs]);
  const mentionOptions = useMemo(() => buildMentionOptions(mentionRefs), [mentionRefs]);
  const quantity = Number(values.quantity ?? 1);
  const isGenerating = activeJobs.some((j) => j.status === "running" || j.status === "queued");
  const runningJob = activeJobs.find((j) => j.status === "running");

  const familyGroups = useMemo(() => {
    const map = new Map<string, { family: string; label: string; apps: StudioApp[] }>();
    for (const item of siblingApps) {
      const fam = item.model_family || item.id;
      const existing = map.get(fam);
      if (existing) {
        existing.apps.push(item);
      } else {
        map.set(fam, { family: fam, label: item.family_label || item.short_name, apps: [item] });
      }
    }
    for (const group of map.values()) {
      group.apps.sort((a, b) => (a.variant_order ?? 0) - (b.variant_order ?? 0));
    }
    return Array.from(map.values());
  }, [siblingApps]);

  const currentFamily = useMemo(
    () => familyGroups.find((g) => g.family === (app.model_family || app.id)),
    [familyGroups, app],
  );
  const familyVariants = currentFamily?.apps ?? [app];

  const aspectParam = app.params.find((p) => p.key === "aspect_ratio");
  const aspectOptions = normalizeOptions(aspectParam?.options);
  const currentAspectVal = String(values.aspect_ratio ?? aspectParam?.default ?? "");
  const currentAspectOpt = aspectOptions.find((o) => o.value === currentAspectVal);
  const lockRefAspect = Boolean(values.lock_ref_aspect);
  const canLockRef = app.has_aspect_lock;

  const resolutionParam = app.params.find((p) => p.key === "resolution" && p.type === "select");
  const resolutionOptions = normalizeOptions(resolutionParam?.options);
  const currentResolutionVal = String(values.resolution ?? resolutionParam?.default ?? "");
  const durationParam = app.params.find((p) => p.key === "seconds" && (p.type === "number" || p.type === "integer"));
  const currentDurationVal = Number(values.seconds ?? durationParam?.default ?? 5);

  const isUpscaleApp = Boolean(app.has_upscale_video || app.has_upscale_latent || app.has_upscale_image);
  const isRefineImageApp = Boolean(app.has_upscale_image && !app.params.some((p) => p.key === "scale"));
  const isOutpaintApp = Boolean(app.has_outpaint);
  const hasPromptModule = app.modules.some((m) => m.kind === "prompt");
  const scaleParam = app.params.find((p) => p.key === "scale" && p.type === "select");
  const scaleOptions = normalizeOptions(scaleParam?.options);
  const currentScaleVal = String(values.scale ?? scaleParam?.default ?? "");
  const denoiseParam = app.params.find((p) => p.key === "denoise" && (p.type === "number" || p.type === "integer"));
  const currentDenoiseVal = Number(values.denoise ?? denoiseParam?.default ?? 0.15);

  const activeOutpaintAspect = useMemo(() => {
    if (!isOutpaintApp || !outpaintControls) return null;
    const rad = (Math.abs(outpaintControls.rotateDeg) * Math.PI) / 180;
    const rotW = outpaintControls.rotateDeg === 0
      ? outpaintControls.sourceWidth
      : Math.ceil(outpaintControls.sourceWidth * Math.cos(rad) + outpaintControls.sourceHeight * Math.sin(rad));
    const rotH = outpaintControls.rotateDeg === 0
      ? outpaintControls.sourceHeight
      : Math.ceil(outpaintControls.sourceWidth * Math.sin(rad) + outpaintControls.sourceHeight * Math.cos(rad));
    const totalW = Math.max(1, rotW + outpaintControls.padLeft + outpaintControls.padRight);
    const totalH = Math.max(1, rotH + outpaintControls.padTop + outpaintControls.padBottom);
    const r = totalW / totalH;
    return OUTPAINT_ASPECT_OPTIONS.find((opt) => Math.abs(opt.ratio - r) < 0.035) ?? null;
  }, [isOutpaintApp, outpaintControls]);

  // Reset the uniform expand slider when the source image changes or pads are zeroed
  useEffect(() => {
    if (!outpaintControls) {
      setExpandPct(0);
      return;
    }
    const { padLeft, padRight, padTop, padBottom, sourceWidth, sourceHeight } = outpaintControls;
    if (padLeft === 0 && padRight === 0 && padTop === 0 && padBottom === 0) {
      setExpandPct(0);
      return;
    }
    const pctX = ((padLeft + padRight) / Math.max(1, sourceWidth)) * 100;
    const pctY = ((padTop + padBottom) / Math.max(1, sourceHeight)) * 100;
    const approx = Math.round((pctX + pctY) / 2);
    if (Math.abs(approx - expandPct) > 40) {
      setExpandPct(Math.max(0, Math.min(100, approx)));
    }
  }, [outpaintControls?.sourceWidth, outpaintControls?.sourceHeight, outpaintControls?.padLeft, outpaintControls?.padRight, outpaintControls?.padTop, outpaintControls?.padBottom]);

  const generalSelects = app.params.filter(
    (p) =>
      p.type === "select" &&
      p.key !== "aspect_ratio" &&
      p.key !== "resolution" &&
      p.key !== "scale" &&
      p.section === "params",
  );
  const generalSliders = app.params.filter(
    (p) =>
      (p.type === "number" || p.type === "integer") &&
      p.key !== "seconds" &&
      p.key !== "denoise" &&
      p.key !== "outpaint_mp" &&
      p.section === "params",
  );
  const advancedSliders = app.params.filter(
    (p) =>
      (p.type === "number" || p.type === "integer") &&
      p.key !== "outpaint_max_mp" &&
      p.section === "advanced",
  );
  const advancedSelects = app.params.filter(
    (p) => p.type === "select" && p.key !== "aspect_ratio" && p.section === "advanced",
  );
  const advancedToggles = app.params.filter(
    (p) => p.type === "boolean" && p.key !== "lock_ref_aspect",
  );
  const seedParam = app.params.find((p) => p.type === "seed");

  const loraMetaByName = useMemo(() => {
    const map = new Map<string, LoraItem>();
    for (const item of availableLoras) map.set(item.name, item);
    return map;
  }, [availableLoras]);

  const filteredLoras = useMemo(() => {
    const hint = (app.base_model_hint ?? "").toLowerCase().trim();
    const normHint = hint.includes("minimax") || hint.includes("h3")
      ? "minimax-h3"
      : hint.includes("krea")
        ? "krea2"
        : hint.includes("ideogram")
          ? "ideogram-4.6"
          : hint.includes("qwen")
            ? "qwen-image-2.1"
            : hint.includes("flux")
              ? "flux3"
              : hint;
    const q = loraQuery.trim().toLowerCase();
    const matches = availableLoras.filter((item) => {
      if (item.catalogHidden || item.category === "technical") return false;
      if (q) {
        const hay = `${item.name} ${item.label ?? ""} ${(item.trainedWords ?? []).join(" ")}`.toLowerCase();
        return hay.includes(q);
      }
      if (!normHint) return true;
      const itemFam = (item.baseFamily ?? "").toLowerCase();
      const itemBase = (item.baseModel ?? "").toLowerCase();
      const itemPath = item.name.toLowerCase();
      return (
        itemFam === normHint ||
        itemPath.includes(normHint) ||
        (hint ? itemBase.includes(hint) || itemPath.includes(hint) : false)
      );
    });
    return matches.slice(0, 60);
  }, [availableLoras, app.base_model_hint, loraQuery]);

  const toggleLora = (name: string) => {
    const exists = loras.find((l) => l.name === name);
    if (exists) {
      onChange(
        "loras",
        loras.filter((l) => l.name !== name),
      );
    } else {
      const meta = loraMetaByName.get(name);
      const weight =
        typeof meta?.recommendedWeight === "number" && Number.isFinite(meta.recommendedWeight)
          ? meta.recommendedWeight
          : 1.0;
      onChange("loras", [...loras, { name, strength_model: weight }]);
    }
  };

  const updateLoraStrength = (name: string, strength: number) => {
    onChange(
      "loras",
      loras.map((l) => (l.name === name ? { ...l, strength_model: strength } : l)),
    );
  };

  const togglePopover = (kind: PopoverKind) => {
    setPopover((prev) => (prev === kind ? null : kind));
  };

  const activeRefMaxMp =
    values.ref_max_mp !== undefined ? Number(values.ref_max_mp) : globalRefMaxMp;

  const removeKeyframe = (role: "first_frame" | "last_frame") => {
    onChange(
      "media_refs",
      allMediaRefs.filter((r) => r.role !== role),
    );
  };

  const renderKeyframeSlot = (role: "first_frame" | "last_frame", label: string) => {
    const ref = role === "first_frame" ? firstFrameRef : lastFrameRef;
    const inputRef = role === "first_frame" ? firstFrameInputRef : lastFrameInputRef;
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
            setInspectedRef({ ref, label, onRemove: () => removeKeyframe(role) });
          } else {
            setMediaPickerTarget(role);
          }
        }}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            if (ref) setInspectedRef({ ref, label, onRemove: () => removeKeyframe(role) });
            else setMediaPickerTarget(role);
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
                removeKeyframe(role);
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
  };

  return (
    <>
      <div className="bottom-scrim" aria-hidden="true" />

      <div className={`composer-wrap ${app.has_keyframes ? "has-keyframes" : ""}`}>
        <div className="flare-left" aria-hidden="true" />
        <div className="flare-right" aria-hidden="true" />

        {app.has_keyframes && renderKeyframeSlot("first_frame", "Início")}

        <div
          className={`composer ${popover ? "has-popover" : ""} ${isGenerating ? "is-generating" : ""} ${refineFlash ? "refine-flash" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
          }}
          onDrop={(e) => {
            e.preventDefault();
            const files = Array.from(e.dataTransfer.files ?? []).filter(isSupportedRefFile);
            if (files.length === 0) return;
            if (app.has_keyframes && onUploadKeyframe) {
              const images = files.filter((f) => f.type.startsWith("image/"));
              if (images.length === 0) return;
              if (!firstFrameRef) {
                onUploadKeyframe(images[0], "first_frame");
                if (images[1]) onUploadKeyframe(images[1], "last_frame");
              } else {
                onUploadKeyframe(images[0], "last_frame");
              }
              return;
            }
            if (!showMediaStrip) {
              onUnsupportedDrop?.();
              return;
            }
            for (const file of files.slice(0, maxMediaRefs)) onUploadFile(file);
          }}
        >
          {showMediaStrip && (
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
              {(() => {
                const orderedStripRefs = [...mediaRefs].sort((a, b) => {
                  const ra = a.role === "source" ? 0 : a.role === "style_ref" ? 2 : 1;
                  const rb = b.role === "source" ? 0 : b.role === "style_ref" ? 2 : 1;
                  return ra - rb;
                });
                return orderedStripRefs.map((ref, idx) => {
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
            setInspectedRef({
              ref,
              label: canAttachRefineRefs
                ? isStyleRef
                  ? `Só Refine · ${ref.label ?? "Estilo"}`
                  : "Só Refine"
                : isStyleRef
                  ? `${label} · ${ref.label ?? "Estilo"}`
                  : label,
              onRemove: () =>
                onChange(
                  "media_refs",
                  mediaRefs.filter((r) => r.id !== ref.id),
                ),
            })
          }
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setInspectedRef({
                          ref,
                          label: canAttachRefineRefs
                            ? isStyleRef
                              ? `Só Refine · ${ref.label ?? "Estilo"}`
                              : "Só Refine"
                            : isStyleRef
                              ? `${label} · ${ref.label ?? "Estilo"}`
                              : label,
                        });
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
                        onChange(
                          "media_refs",
                          mediaRefs.filter((r) => r.id !== ref.id),
                        );
                      }}
                    >
                      <X size={10} />
                    </button>
                  </div>
                );
              });
              })()}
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
                    onClick={() => setMediaPickerTarget("reference")}
                  >
                    <Plus size={16} />
                  </button>
                </>
              )}
            </div>
          )}

          {hasPromptModule && (
            <div className="composer-prompt-row">
              <PromptEditor
                value={prompt}
                placeholder={
                  mode === "edit"
                    ? "Descreva o que deseja editar… (use @ para citar mídias)"
                    : isOutpaintApp
                      ? "Descreva o que entra na área nova (opcional)…"
                      : isRefineImageApp
                        ? "Instrução opcional (ou deixe vazio para refino automático)…"
                        : isUpscaleApp
                          ? "Prompt opcional para guiar o detalhe no upscale…"
                        : app.group === "audio"
                          ? "Descreva o som ou efeito que deseja gerar…"
                          : app.has_media_refs
                            ? "Descreva a cena que deseja gerar… (use @ para citar mídias)"
                            : "Descreva a cena que deseja gerar…"
                }
                mentionRefs={app.has_media_refs ? mentionRefs : []}
                onChange={(next) => onChange("prompt", next)}
                onFocus={() => {
                  if (popover) setPopover(null);
                }}
                onSubmit={() => {
                  if (
                    (hasPromptContent || isUpscaleApp || isOutpaintApp) &&
                    !refining &&
                    (mode !== "edit" || hasBaseSource) &&
                    (!isUpscaleApp || hasUpscaleSource) &&
                    (!isOutpaintApp || hasOutpaintSource)
                  ) {
                    onGenerate();
                  }
                }}
                onUploadImageFile={showMediaStrip ? onUploadFile : undefined}
                onUnsupportedDrop={onUnsupportedDrop}
              />
              <button
                type="button"
                className="prompt-expand-btn"
                title="Expandir editor de prompt"
                aria-label="Expandir editor de prompt"
                onClick={() => {
                  setPopover(null);
                  setPromptExpanded(true);
                }}
              >
                <Maximize2 size={13} />
              </button>
            </div>
          )}

          <div className="composer-bar">
            <div className="composer-pills">
              {/* 1. Model Family Switcher */}
              <div className="pill-anchor" ref={popover === "model" ? activeAnchorRef : undefined}>
                {popover === "model" && (
                  <div className="popover surface pop-model" role="menu" aria-label="Modelos">
                    {familyGroups.map((group) => {
                      const isActive = group.family === (app.model_family || app.id);
                      const target = isActive ? app : group.apps[0];
                      return (
                        <button
                          key={group.family}
                          type="button"
                          className={`pop-row ${isActive ? "active" : ""}`}
                          onClick={() => {
                            onSelectApp(target.id);
                            setPopover(null);
                          }}
                        >
                          <span className="pop-row-left">
                            <Hexagon size={13} />
                            <span>{group.label}</span>
                          </span>
                          {isActive && <span className="pop-dot" />}
                        </button>
                      );
                    })}
                  </div>
                )}
                <button
                  type="button"
                  className={`pill ${popover === "model" ? "active" : ""}`}
                  onClick={() => togglePopover("model")}
                  title="Selecionar modelo"
                >
                  <Hexagon size={12} />
                  <span>{currentFamily?.label ?? app.short_name}</span>
                  <ChevronUp size={12} className={`chev ${popover === "model" ? "open" : ""}`} />
                </button>
              </div>

              {/* 1b. Speed / Step Profile Pill */}
              {(app.speed_profiles?.length ?? 0) > 1 && (() => {
                const profiles = app.speed_profiles ?? [];
                const activeSpeedId = String(values.speed_profile ?? "");
                const activeProfile =
                  profiles.find((p) => p.id === activeSpeedId) ??
                  profiles.find((p) => p.default) ??
                  profiles[0];
                return (
                  <div className="pill-anchor" ref={popover === "speed" ? activeAnchorRef : undefined}>
                    {popover === "speed" && (
                      <div className="popover surface pop-speed" role="menu" aria-label="Perfil de velocidade">
                        {profiles.map((prof) => {
                          const isActive = prof.id === activeProfile.id;
                          const isUnavailable = prof.available === false;
                          return (
                            <button
                              key={prof.id}
                              type="button"
                              className={`pop-row ${isActive ? "active" : ""} ${isUnavailable ? "is-disabled" : ""}`}
                              disabled={isUnavailable}
                              title={
                                isUnavailable
                                  ? `LoRA ausente: ${(prof.missing_loras ?? []).join(", ")}`
                                  : prof.loras?.length
                                    ? prof.loras.map((l) => l.name.split(/[\\/]/).pop()).join(", ")
                                    : "Sem LoRA extra (nativo)"
                              }
                              onClick={() => {
                                onChange("speed_profile", prof.id);
                                if (prof.sync_params) {
                                  for (const [k, v] of Object.entries(prof.sync_params)) {
                                    onChange(k, v);
                                  }
                                } else if (prof.steps !== undefined) {
                                  onChange("steps", prof.steps);
                                }
                                setPopover(null);
                              }}
                            >
                              <span className="pop-row-left">
                                <Zap size={13} />
                                <span>{prof.label.replace(/\s*·\s*[^·]+$/, "")}</span>
                              </span>
                              <span className="pop-speed-meta">
                                {isUnavailable ? "Ausente" : prof.short_label}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <button
                      type="button"
                      className={`pill ${popover === "speed" || !activeProfile.default ? "active" : ""}`}
                      onClick={() => togglePopover("speed")}
                      title={`Velocidade: ${activeProfile.label}`}
                      aria-label="Perfil de velocidade"
                    >
                      <Zap size={12} />
                      <span className="pill-val">{activeProfile.short_label}</span>
                    </button>
                  </div>
                );
              })()}

              {/* 2. Standalone Aspect Ratio Pill (+ standardized Lock Ref 1 or Outpaint frame controls) */}
              {(!isRefineImageApp && (aspectOptions.length > 0 || (isOutpaintApp && outpaintControls))) && (
                <div className="pill-anchor" ref={popover === "aspect" ? activeAnchorRef : undefined}>
                  {popover === "aspect" && (
                    <div className={`popover surface pop-aspect ${isOutpaintApp && outpaintControls ? "has-extra" : ""}`} role="dialog" aria-label="Proporção">
                      <div className="aspect-grid">
                        {(isOutpaintApp && outpaintControls ? OUTPAINT_ASPECT_OPTIONS : aspectOptions).map((opt) => {
                          const isActive = isOutpaintApp && outpaintControls
                            ? activeOutpaintAspect?.value === opt.value
                            : !lockRefAspect && currentAspectVal === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              className={`aspect-btn ${isActive ? "active" : ""}`}
                              title={opt.value}
                              onClick={() => {
                                if (isOutpaintApp && outpaintControls && "ratio" in opt) {
                                  outpaintControls.onApplyAspect(Number(opt.ratio));
                                  return;
                                }
                                if (lockRefAspect) onChange("lock_ref_aspect", false);
                                onChange("aspect_ratio", opt.value);
                              }}
                            >
                              <AspectIcon icon={opt.icon} size={18} />
                              <span>{opt.label}</span>
                            </button>
                          );
                        })}
                      </div>
                      {isOutpaintApp && outpaintControls && (
                        <div className="pop-aspect-extra">
                          <RangeSlider
                            icon={<Scaling size={12} />}
                            label="Expandir"
                            value={expandPct}
                            min={0}
                            max={100}
                            step={5}
                            suffix="%"
                            displayValue={`${expandPct}%`}
                            onChange={(v) => {
                              setExpandPct(v);
                              outpaintControls.onExpandUniform(v);
                            }}
                          />
                          <RangeSlider
                            icon={<RotateCw size={12} />}
                            label="Rotação"
                            value={outpaintControls.rotateDeg}
                            min={-25}
                            max={25}
                            step={0.5}
                            suffix="°"
                            displayValue={`${outpaintControls.rotateDeg.toFixed(1)}°`}
                            onChange={(v) => outpaintControls.onChangeRotate(v)}
                          />
                          <button
                            type="button"
                            className="pill pill-sm pop-aspect-reset"
                            onClick={() => {
                              setExpandPct(0);
                              outpaintControls.onResetFrame();
                            }}
                          >
                            <RotateCcw size={12} />
                            <span>Zerar moldura</span>
                          </button>
                        </div>
                      )}
                      {!isOutpaintApp && canLockRef && (
                        <div className="ctrl-pair">
                          <span className="lock-label">
                            <Link2 size={13} />
                            <span>Seguir Ref 1</span>
                          </span>
                          <button
                            type="button"
                            className={`tg ${lockRefAspect ? "on" : ""}`}
                            role="switch"
                            aria-checked={lockRefAspect}
                            aria-label="Seguir proporção da referência 1"
                            onClick={() => onChange("lock_ref_aspect", !lockRefAspect)}
                          >
                            <span className="tg-k" />
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                  <button
                    type="button"
                    className={`pill ${popover === "aspect" || lockRefAspect || (isOutpaintApp && activeOutpaintAspect) ? "active" : ""}`}
                    onClick={() => togglePopover("aspect")}
                    title={
                      isOutpaintApp
                        ? "Proporção, expansão e rotação da moldura"
                        : lockRefAspect
                          ? "Proporção travada na Ref 1"
                          : "Proporção"
                    }
                  >
                    {lockRefAspect && !isOutpaintApp ? (
                      <Link2 size={13} />
                    ) : (
                      <AspectIcon
                        icon={isOutpaintApp ? activeOutpaintAspect?.icon : currentAspectOpt?.icon}
                        size={15}
                      />
                    )}
                    <span className="pill-val">
                      {isOutpaintApp
                        ? activeOutpaintAspect?.label ?? "Livre"
                        : lockRefAspect
                          ? "Ref 1"
                          : shortAspectLabel(currentAspectVal)}
                    </span>
                  </button>
                </div>
              )}

              {/* 2b. Standalone Resolution Pill */}
              {resolutionOptions.length > 0 && (
                <div className="pill-anchor" ref={popover === "resolution" ? activeAnchorRef : undefined}>
                  {popover === "resolution" && (
                    <div className="popover surface pop-resolution" role="dialog" aria-label="Resolução">
                      <div className="chip-list">
                        {resolutionOptions.map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            className={`pill pill-sm ${currentResolutionVal === opt.value ? "active" : ""}`}
                            onClick={() => {
                              onChange("resolution", opt.value);
                              setPopover(null);
                            }}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <button
                    type="button"
                    className={`pill ${popover === "resolution" ? "active" : ""}`}
                    onClick={() => togglePopover("resolution")}
                    title="Resolução"
                  >
                    <Monitor size={13} />
                    <span className="pill-val">{currentResolutionVal}</span>
                  </button>
                </div>
              )}

              {/* 2c. Standalone Duration Pill */}
              {durationParam && (
                <div className="pill-anchor" ref={popover === "duration" ? activeAnchorRef : undefined}>
                  {popover === "duration" && (
                    <div className="popover surface pop-duration" role="dialog" aria-label="Duração">
                      <RangeSlider
                        icon={<Clock size={13} />}
                        label={durationParam.label}
                        value={currentDurationVal}
                        min={durationParam.min ?? 1}
                        max={durationParam.max ?? 15}
                        step={durationParam.step ?? 0.5}
                        displayValue={`${currentDurationVal}s`}
                        onChange={(v) => onChange("seconds", v)}
                      />
                    </div>
                  )}
                  <button
                    type="button"
                    className={`pill ${popover === "duration" ? "active" : ""}`}
                    onClick={() => togglePopover("duration")}
                    title="Duração"
                  >
                    <Clock size={13} />
                    <span className="pill-val">{currentDurationVal}s</span>
                  </button>
                </div>
              )}

              {/* 2d. Standalone Scale Pill (Upscale) */}
              {scaleOptions.length > 0 && (
                <div className="pill-anchor" ref={popover === "scale" ? activeAnchorRef : undefined}>
                  {popover === "scale" && (
                    <div className="popover surface pop-scale" role="dialog" aria-label="Escala">
                      <div className="chip-list">
                        {scaleOptions.map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            className={`pill pill-sm ${currentScaleVal === opt.value ? "active" : ""}`}
                            onClick={() => {
                              onChange("scale", opt.value);
                              setPopover(null);
                            }}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <button
                    type="button"
                    className={`pill ${popover === "scale" ? "active" : ""}`}
                    onClick={() => togglePopover("scale")}
                    title="Escala do upscale"
                  >
                    <Scaling size={13} />
                    <span className="pill-val">
                      {scaleOptions.find((o) => o.value === currentScaleVal)?.label ?? `${currentScaleVal}×`}
                    </span>
                  </button>
                </div>
              )}

              {/* 2e. Standalone Denoise Pill (H3 Upscale) */}
              {denoiseParam && (
                <div className="pill-anchor" ref={popover === "denoise" ? activeAnchorRef : undefined}>
                  {popover === "denoise" && (
                    <div className="popover surface pop-duration" role="dialog" aria-label="Denoise">
                      <RangeSlider
                        icon={<Zap size={13} />}
                        label={denoiseParam.label}
                        value={currentDenoiseVal}
                        min={denoiseParam.min ?? 0.05}
                        max={denoiseParam.max ?? 0.6}
                        step={denoiseParam.step ?? 0.01}
                        displayValue={currentDenoiseVal.toFixed(2)}
                        onChange={(v) => onChange("denoise", v)}
                      />
                    </div>
                  )}
                  <button
                    type="button"
                    className={`pill ${popover === "denoise" ? "active" : ""}`}
                    onClick={() => togglePopover("denoise")}
                    title="Denoise"
                  >
                    <Zap size={13} />
                    <span className="pill-val">{currentDenoiseVal.toFixed(2)}</span>
                  </button>
                </div>
              )}

              {/* 2f. Prompts & Styles Stack Pill */}
              {hasPromptModule && onChangePromptPresetIds && (
                <div className="pill-anchor" ref={popover === "prompts" ? activeAnchorRef : undefined}>
                  <PromptPresetsPill
                    app={app}
                    presets={promptPresets}
                    activeIds={activePromptPresetIds}
                    disabledStyleRefIds={disabledStyleRefIds}
                    open={popover === "prompts"}
                    onToggleOpen={() => togglePopover("prompts")}
                    onClose={() => setPopover(null)}
                    onChangeActiveIds={onChangePromptPresetIds}
                    onToggleStyleRef={onToggleStyleRef}
                    onOpenLibrary={onOpenPromptsLibrary}
                  />
                </div>
              )}

              {/* 3. LoRAs Pill */}
              {app.has_loras && (
                <div className="pill-anchor" ref={popover === "loras" ? activeAnchorRef : undefined}>
                  {popover === "loras" && (
                    <div className="popover surface pop-lora" role="dialog" aria-label="LoRAs">
                      <div className="pop-h">
                        <span className="pop-h-left">
                          <Layers size={13} />
                          <span>LoRAs</span>
                        </span>
                        <span className="l-val">{loras.length}</span>
                      </div>
                      <input
                        className="text-input pop-search"
                        placeholder="Buscar LoRA…"
                        value={loraQuery}
                        onChange={(e) => setLoraQuery(e.target.value)}
                      />
                      <div className="pop-scroll">
                        {loras.map((sel) => {
                          const meta = loraMetaByName.get(sel.name);
                          return (
                            <div className="l-row active" key={sel.name}>
                              <div className="l-thumb" onClick={() => toggleLora(sel.name)} title="Remover">
                                {meta?.previewUrl ? (
                                  <img src={meta.previewUrl} alt="" />
                                ) : (
                                  <Layers size={14} />
                                )}
                              </div>
                              <div className="l-body">
                                <div className="l-top">
                                  <span className="l-title">
                                    {meta?.label ?? sel.name.split(/[\\/]/).pop()}
                                  </span>
                                  <button
                                    type="button"
                                    className="l-remove"
                                    onClick={() => toggleLora(sel.name)}
                                    aria-label="Remover LoRA"
                                  >
                                    <X size={12} />
                                  </button>
                                </div>
                                <RangeSlider
                                  value={sel.strength_model}
                                  min={-1}
                                  max={2}
                                  step={0.05}
                                  displayValue={sel.strength_model.toFixed(2)}
                                  onChange={(v) => updateLoraStrength(sel.name, v)}
                                />
                              </div>
                            </div>
                          );
                        })}

                        {filteredLoras.map((item) => {
                          if (loras.some((l) => l.name === item.name)) return null;
                          return (
                            <button
                              type="button"
                              className="l-row"
                              key={item.name}
                              onClick={() => toggleLora(item.name)}
                            >
                              <div className="l-thumb">
                                {item.previewUrl ? (
                                  <img src={item.previewUrl} alt="" loading="lazy" />
                                ) : (
                                  <Layers size={14} />
                                )}
                              </div>
                              <div className="l-body">
                                <div className="l-top">
                                  <span className="l-title" title={item.name}>
                                    {item.label ?? item.name.split(/[\\/]/).pop()}
                                  </span>
                                  <Plus size={13} className="l-add-ic" />
                                </div>
                              </div>
                            </button>
                          );
                        })}
                        {filteredLoras.length === 0 && (
                          <div className="queue-sub" style={{ padding: "8px 4px" }}>
                            Nenhuma LoRA encontrada.
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                  <button
                    type="button"
                    className={`pill ${popover === "loras" || loras.length > 0 ? "active" : ""}`}
                    onClick={() => togglePopover("loras")}
                    title="LoRAs"
                    aria-label="LoRAs"
                  >
                    <Layers size={13} />
                    <span className="pill-val">{loras.length}</span>
                  </button>
                </div>
              )}

              {/* 3b. Recipes Pill */}
              {onApplyRecipe && onSaveNewRecipe && (
                <div className="pill-anchor" ref={popover === "recipes" ? activeAnchorRef : undefined}>
                  <RecipePill
                    app={app}
                    appsById={appsById ?? {}}
                    recipes={recipes}
                    appliedRecipeId={appliedRecipeId}
                    isDirty={appliedRecipeDirty}
                    open={popover === "recipes"}
                    onToggleOpen={() => togglePopover("recipes")}
                    onClose={() => setPopover(null)}
                    onApply={onApplyRecipe}
                    onSaveNew={onSaveNewRecipe}
                    onUpdateApplied={onUpdateAppliedRecipe ?? (() => {})}
                    onEditRecipe={onEditRecipe ?? (() => {})}
                    onToggleFavorite={onToggleRecipeFavorite ?? (() => {})}
                    onDeleteRecipe={onDeleteRecipe ?? (() => {})}
                  />
                </div>
              )}

              {/* 4. Parameters & Advanced Pill */}
              <div className="pill-anchor" ref={popover === "params" ? activeAnchorRef : undefined}>
                {popover === "params" && (
                  <div className="popover surface pop-params" role="dialog" aria-label="Parâmetros">
                    <div className="pop-tabs">
                      <button
                        type="button"
                        className={`pop-tab ${paramsTab === "general" ? "active" : ""}`}
                        onClick={() => setParamsTab("general")}
                      >
                        Geral
                      </button>
                      <button
                        type="button"
                        className={`pop-tab ${paramsTab === "advanced" ? "active" : ""}`}
                        onClick={() => setParamsTab("advanced")}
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
                                {[
                                  { label: "1.5 MP", value: 1.5 },
                                  { label: "2.0 MP", value: 2.0 },
                                  { label: "3.0 MP", value: 3.0 },
                                  { label: "4.0 MP", value: 4.0 },
                                  { label: "Orig", value: 0 },
                                ].map((opt) => (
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
                              {[
                                { label: "0.5 MP", value: 0.5 },
                                { label: "1.0 MP", value: 1.0 },
                                { label: "1.5 MP", value: 1.5 },
                                { label: "2.0 MP", value: 2.0 },
                                { label: "Orig", value: 0 },
                              ].map((opt) => (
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
                            <ExtensionErrorBoundary
                              appId={app.id}
                              slot="inspector"
                              comfyUrl={comfyUrl}
                            >
                              <InspectorSlot
                                app={app}
                                values={values}
                                onChange={onChange}
                              />
                            </ExtensionErrorBoundary>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
                <button
                  type="button"
                  className={`pill-ic ${popover === "params" ? "active" : ""}`}
                  onClick={() => togglePopover("params")}
                  title="Parâmetros & Avançado"
                  aria-label="Parâmetros e Avançado"
                >
                  <SlidersHorizontal size={14} />
                </button>
              </div>

              {/* 5. Quantity Pill */}
              <div className="pill-anchor" ref={popover === "quantity" ? activeAnchorRef : undefined}>
                {popover === "quantity" && (
                  <div className="popover surface pop-qty" role="menu" aria-label="Quantidade">
                    {[1, 2, 3, 4].map((q) => (
                      <button
                        key={q}
                        type="button"
                        className={`qty-btn ${quantity === q ? "active" : ""}`}
                        onClick={() => {
                          onChange("quantity", q);
                          setPopover(null);
                        }}
                      >
                        {q}×
                      </button>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  className={`pill ${popover === "quantity" || quantity > 1 ? "active" : ""}`}
                  onClick={() => togglePopover("quantity")}
                  title="Quantidade (execução sequencial)"
                >
                  <Copy size={12} />
                  <span className="pill-val">{quantity}</span>
                </button>
              </div>

              {ComposerSlot && (
                <ExtensionErrorBoundary appId={app.id} slot="composer" comfyUrl={comfyUrl}>
                  <ComposerSlot
                    app={app}
                    values={values}
                    activeJobs={activeJobs}
                    onChange={onChange}
                    onGenerate={onGenerate}
                    onUploadFile={onUploadFile}
                  />
                </ExtensionErrorBoundary>
              )}
            </div>

            {/* Right cluster: Clear + Repeat last + Inverted Refine + Generate CTA */}
            <div className="dock-right">
              {onClearAll && (
                <button
                  type="button"
                  className="pill-ic"
                  title="Limpar tudo e começar do zero"
                  aria-label="Limpar tudo"
                  disabled={refining}
                  onClick={onClearAll}
                >
                  <Eraser size={14} />
                </button>
              )}

              {canRepeatLast && onRepeatLast && (
                <button
                  type="button"
                  className="pill-ic"
                  title="Re-gerar igual (mantém base, refs, máscara e prompt)"
                  aria-label="Re-gerar igual"
                  disabled={refining}
                  onClick={onRepeatLast}
                >
                  <RotateCcw size={14} />
                </button>
              )}

              {hasPromptModule && (
                <div className="refine-wrap">
                  <div className="refine-toggle-pop">
                    <span className="refine-pop-label">Auto</span>
                    <button
                      type="button"
                      className={`tg tg-sm ${autoRefine ? "on" : ""}`}
                      role="switch"
                      aria-checked={autoRefine}
                      aria-label="Refinar automaticamente ao gerar"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleAutoRefine();
                      }}
                    >
                      <span className="tg-k" />
                    </button>
                  </div>
                  <button
                    type="button"
                    className={`pill-ic refine-btn ${autoRefine ? "auto-on" : ""}`}
                    disabled={autoRefine || refining || !hasPromptContent}
                    title={
                      autoRefine
                        ? "Auto-refino ativo (passe o mouse para desligar)"
                        : "Refinar prompt agora (passe o mouse para modo automático)"
                    }
                    aria-label="Refinar prompt"
                    onClick={onRefineNow}
                  >
                    {refining ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />}
                  </button>
                </div>
              )}

              {isGenerating && runningJob && (!hasPromptContent || !hasPromptModule || isOutpaintApp) ? (
                <button
                  type="button"
                  className="send-btn stop"
                  title="Interromper geração"
                  aria-label="Interromper geração"
                  onClick={() => onCancelJob(runningJob.id)}
                >
                  <Square size={14} fill="currentColor" />
                </button>
              ) : (
                <button
                  type="button"
                  className="send-btn"
                  title={
                    mode === "edit" && !hasBaseSource
                      ? "Envie uma imagem para editar"
                      : isOutpaintApp && !hasOutpaintSource
                        ? "Escolha a imagem para expandir"
                        : isUpscaleApp && !hasUpscaleSource
                          ? app.has_upscale_image
                            ? isRefineImageApp
                              ? "Escolha a imagem para refinar"
                              : "Escolha a imagem para fazer upscale"
                            : "Escolha o vídeo ou latent para fazer upscale"
                          : app.has_keyframes && !firstFrameRef && !lastFrameRef
                            ? "Envie ao menos o 1º ou último frame"
                            : "Gerar (Ctrl+Enter)"
                  }
                  aria-label={
                    isOutpaintApp
                      ? "Executar outpaint"
                      : isRefineImageApp
                        ? "Executar refino"
                        : isUpscaleApp
                          ? "Executar upscale"
                          : "Gerar"
                  }
                  disabled={
                    (!isUpscaleApp && !isOutpaintApp && !hasPromptContent) ||
                    refining ||
                    (mode === "edit" && !hasBaseSource) ||
                    (isOutpaintApp && !hasOutpaintSource) ||
                    (isUpscaleApp && !hasUpscaleSource) ||
                    (Boolean(app.has_keyframes) && !firstFrameRef && !lastFrameRef)
                  }
                  onClick={onGenerate}
                >
                  <ArrowRight size={17} strokeWidth={2.4} />
                </button>
              )}
            </div>
          </div>
        </div>

        {app.has_keyframes && renderKeyframeSlot("last_frame", "Fim")}
      </div>

      {promptExpanded && (
        <div
          className="prompt-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Editor de prompt"
          onClick={() => setPromptExpanded(false)}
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
                onClick={() => setPromptExpanded(false)}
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
                          onClick={() => setInspectedRef({ ref: opt.ref, label: badgeText })}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setInspectedRef({ ref: opt.ref, label: badgeText });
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
                                onChange(
                                  "media_refs",
                                  mediaRefs.filter((r) => r.id !== opt.ref.id),
                                );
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
                        onClick={() => setMediaPickerTarget("reference")}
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
                  placeholder={
                    mode === "edit"
                      ? "Descreva o que deseja editar…"
                      : isOutpaintApp
                        ? "Descreva o que entra na área nova (opcional)…"
                        : isRefineImageApp
                          ? "Instrução opcional (ou deixe vazio para refino automático)…"
                          : isUpscaleApp
                            ? "Prompt opcional para guiar o detalhe no upscale…"
                            : "Descreva a cena que deseja gerar…"
                  }
                  mentionRefs={app.has_media_refs ? mentionRefs : []}
                  expanded
                  autoFocus
                  onChange={(next) => onChange("prompt", next)}
                  onSubmit={() => {
                    if (
                      (hasPromptContent || isUpscaleApp || isOutpaintApp) &&
                      !refining &&
                      (mode !== "edit" || hasBaseSource) &&
                      (!isUpscaleApp || hasUpscaleSource) &&
                      (!isOutpaintApp || hasOutpaintSource)
                    ) {
                      setPromptExpanded(false);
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
                disabled={
                  (!isUpscaleApp && !isOutpaintApp && !hasPromptContent) ||
                  refining ||
                  (mode === "edit" && !hasBaseSource) ||
                  (isOutpaintApp && !hasOutpaintSource) ||
                  (isUpscaleApp && !hasUpscaleSource)
                }
                onClick={() => {
                  setPromptExpanded(false);
                  onGenerate();
                }}
              >
                <ArrowRight size={17} strokeWidth={2.4} />
              </button>
            </div>
          </div>
        </div>
      )}

      {inspectedRef && (
        <RefLightbox
          mediaRef={inspectedRef.ref}
          label={inspectedRef.label}
          onRemove={inspectedRef.onRemove}
          onClose={() => setInspectedRef(null)}
        />
      )}

      {mediaPickerTarget && (
        <MediaSourcePicker
          kind={
            mediaPickerTarget !== "reference"
              ? "image"
              : acceptsVideoOrAudio
                ? "any"
                : "image"
          }
          title={
            mediaPickerTarget === "first_frame"
              ? "Escolher 1º frame"
              : mediaPickerTarget === "last_frame"
                ? "Escolher último frame"
                : "Adicionar referência"
          }
          outputs={galleryOutputs}
          appsById={appsById}
          multiple={mediaPickerTarget === "reference" && maxMediaRefs - mediaRefs.length > 1}
          maxSelection={Math.max(1, maxMediaRefs - mediaRefs.length)}
          onUploadFile={(file) => {
            if (mediaPickerTarget !== "reference" && onUploadKeyframe) {
              onUploadKeyframe(file, mediaPickerTarget);
            } else {
              onUploadFile(file);
            }
          }}
          onPickOutput={(output) => {
            onPickGalleryRef?.(output, mediaPickerTarget);
          }}
          onPickOutputs={
            mediaPickerTarget === "reference" && onPickGalleryRefs
              ? (outs) => onPickGalleryRefs(outs)
              : undefined
          }
          onPickUpload={(upload) => {
            onPickMediaRef?.(upload, mediaPickerTarget);
          }}
          onPickUploads={
            mediaPickerTarget === "reference" && onPickMediaRefs
              ? (ups) => onPickMediaRefs(ups)
              : undefined
          }
          onToggleFavorite={onToggleOutputFavorite}
          onDeleteOutput={onDeleteOutput}
          onClose={() => setMediaPickerTarget(null)}
        />
      )}
    </>
  );
}
