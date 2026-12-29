import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  Film,
  Image as ImageIcon,
  Layers,
  Plus,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  CINEMA_CATEGORIES_UI,
  getPromptCategoryUI,
  isCinemaCategory,
} from "../promptCategories";
import type { PromptPreset, PromptPresetKind, StudioApp } from "../types";

interface PromptPresetsPillProps {
  app: StudioApp;
  presets: PromptPreset[];
  activeIds: string[];
  disabledStyleRefIds?: string[];
  open: boolean;
  onToggleOpen: () => void;
  onClose: () => void;
  onChangeActiveIds: (nextIds: string[] | ((prev: string[]) => string[])) => void;
  onToggleStyleRef?: (presetId: string) => void;
  onOpenLibrary?: () => void;
}

type PopScope = "all" | "style" | "function" | "cinema";
const LIST_BATCH = 60;

function appFamiliesSet(app: StudioApp): Set<string> {
  const fams = new Set<string>(["all"]);
  const idLower = `${app.id} ${app.model_family ?? ""}`.toLowerCase();
  if (app.output_kind === "image") fams.add("image");
  if (app.output_kind === "video") fams.add("video");
  if (app.output_kind === "audio") fams.add("audio");
  if (app.group === "image-upscale" || app.group === "upscale") fams.add("upscale");
  if (idLower.includes("qwen")) fams.add("qwen");
  if (idLower.includes("ideogram")) fams.add("ideogram");
  if (idLower.includes("krea")) fams.add("krea2");
  if (idLower.includes("p-image")) fams.add("p-image");
  if (idLower.includes("h3")) fams.add("h3");
  return fams;
}

function isCompatible(preset: PromptPreset, appFams: Set<string>): boolean {
  if (!preset.families || preset.families.length === 0 || preset.families.includes("all")) {
    return true;
  }
  return preset.families.some((f) => appFams.has(f.toLowerCase()));
}

export function PromptPresetsPill({
  app,
  presets,
  activeIds,
  disabledStyleRefIds = [],
  open,
  onToggleOpen,
  onClose,
  onChangeActiveIds,
  onToggleStyleRef,
  onOpenLibrary,
}: PromptPresetsPillProps) {
  const [scope, setScope] = useState<PopScope>("all");
  const [cinemaDept, setCinemaDept] = useState<"all" | PromptPresetKind>("all");
  const [onlyCompatible, setOnlyCompatible] = useState(true);
  const [query, setQuery] = useState("");
  const [visibleLimit, setVisibleLimit] = useState(LIST_BATCH);

  useEffect(() => {
    setVisibleLimit(LIST_BATCH);
  }, [scope, cinemaDept, onlyCompatible, query, app.id]);

  const appFams = useMemo(() => appFamiliesSet(app), [app]);
  const isVideoApp = app.output_kind === "video";

  const byId = useMemo(() => {
    const map = new Map<string, PromptPreset>();
    for (const p of presets) map.set(p.id, p);
    return map;
  }, [presets]);

  const activeItems = useMemo(
    () => activeIds.map((id) => byId.get(id)).filter((p): p is PromptPreset => Boolean(p)),
    [activeIds, byId],
  );

  // Detect duplicate selections within single-choice cinema departments (non-blocking warning).
  const conflictedKinds = useMemo(() => {
    const kindCounts = new Map<PromptPresetKind, number>();
    for (const item of activeItems) {
      const cat = getPromptCategoryUI(item.kind);
      if (cat.conflictMode === "single") {
        kindCounts.set(item.kind, (kindCounts.get(item.kind) ?? 0) + 1);
      }
    }
    const set = new Set<PromptPresetKind>();
    for (const [k, cnt] of kindCounts.entries()) {
      if (cnt > 1) set.add(k);
    }
    return set;
  }, [activeItems]);

  const firstActive = activeItems[0] ?? null;
  const FirstIcon = firstActive ? getPromptCategoryUI(firstActive.kind).icon : BookOpen;

  const availableCinemaDepts = useMemo(() => {
    const countMap = new Map<PromptPresetKind, number>();
    for (const p of presets) {
      if (!isCinemaCategory(p.kind)) continue;
      if (onlyCompatible && !isCompatible(p, appFams)) continue;
      countMap.set(p.kind, (countMap.get(p.kind) ?? 0) + 1);
    }
    return CINEMA_CATEGORIES_UI.filter((c) => (countMap.get(c.id) ?? 0) > 0).map((c) => ({
      ...c,
      count: countMap.get(c.id) ?? 0,
    }));
  }, [presets, onlyCompatible, appFams]);

  useEffect(() => {
    if (
      cinemaDept !== "all" &&
      !availableCinemaDepts.some((d) => d.id === cinemaDept)
    ) {
      setCinemaDept("all");
    }
  }, [availableCinemaDepts, cinemaDept]);

  const filteredCatalog = useMemo(() => {
    const q = query.trim().toLowerCase();
    return presets.filter((p) => {
      if (scope === "style" && p.kind !== "style") return false;
      if (scope === "function" && p.kind !== "function") return false;
      if (scope === "cinema") {
        if (!isCinemaCategory(p.kind)) return false;
        if (cinemaDept !== "all" && p.kind !== cinemaDept) return false;
      }
      if (onlyCompatible && !isCompatible(p, appFams)) return false;
      if (q) {
        const hay = `${p.title} ${p.description} ${p.prompt} ${p.promptVideo ?? ""} ${(p.tags ?? []).join(" ")}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  }, [presets, scope, cinemaDept, onlyCompatible, query, appFams]);

  const visibleCatalog = useMemo(
    () => filteredCatalog.slice(0, visibleLimit),
    [filteredCatalog, visibleLimit],
  );
  const remainingCount = filteredCatalog.length - visibleCatalog.length;

  const togglePreset = (id: string) => {
    onChangeActiveIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const moveItem = (idx: number, delta: -1 | 1) => {
    onChangeActiveIds((prev) => {
      const nextIdx = idx + delta;
      if (nextIdx < 0 || nextIdx >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(nextIdx, 0, moved);
      return next;
    });
  };

  return (
    <>
      {open && (
        <div className="popover surface pop-prompts" role="dialog" aria-label="Prompts e estilos">
          <div className="pop-h">
            <span className="pop-h-left">
              <Sparkles size={13} />
              <span>Prompts</span>
            </span>
            <div className="pop-prompts-head-right">
              <span className="l-val">{activeItems.length}</span>
              {onOpenLibrary && (
                <button
                  type="button"
                  className="pop-link-btn"
                  title="Gerenciar biblioteca de prompts"
                  aria-label="Abrir biblioteca de prompts"
                  onClick={() => {
                    onClose();
                    onOpenLibrary();
                  }}
                >
                  <BookOpen size={12} />
                </button>
              )}
            </div>
          </div>

          {activeItems.length > 0 && (
            <div className="pp-active-stack" aria-label="Ordem de montagem dos prompts">
              <div className="pp-sec-label">
                <span>Pilha ativa ({activeItems.length})</span>
                {activeItems.length > 1 && (
                  <button
                    type="button"
                    className="pp-clear-btn"
                    onClick={() => onChangeActiveIds([])}
                  >
                    Limpar
                  </button>
                )}
              </div>
              {conflictedKinds.size > 0 && (
                <div className="pp-conflict-hint" role="status">
                  <AlertTriangle size={11} />
                  <span>
                    Mais de 1 item em:{" "}
                    {[...conflictedKinds]
                      .map((k) => getPromptCategoryUI(k).shortLabel)
                      .join(", ")}
                  </span>
                </div>
              )}
              {activeItems.map((item, idx) => {
                const cat = getPromptCategoryUI(item.kind);
                const Icon = cat.icon;
                const isConflict = conflictedKinds.has(item.kind);
                return (
                  <div
                    className={`pp-active-row ${isConflict ? "has-conflict" : ""}`}
                    key={`act-${item.id}`}
                  >
                    <span className="pp-order-num">{idx + 1}</span>
                    <div className="pp-thumb sm">
                      {item.thumbnailUrl ? (
                        <img src={item.thumbnailUrl} alt="" />
                      ) : (
                        <Icon size={12} />
                      )}
                    </div>
                    <span className="pp-row-title truncate">{item.title}</span>
                    <span className="pp-cat-tag">{cat.shortLabel}</span>
                    <div className="pp-order-actions">
                      {item.styleRefUrl && onToggleStyleRef && (
                        <button
                          type="button"
                          className={`pp-mini-btn pp-sref-toggle ${
                            item.styleRefEnabled !== false && !disabledStyleRefIds.includes(item.id)
                              ? "active"
                              : ""
                          }`}
                          aria-pressed={
                            item.styleRefEnabled !== false && !disabledStyleRefIds.includes(item.id)
                          }
                          title={
                            item.styleRefEnabled !== false && !disabledStyleRefIds.includes(item.id)
                              ? "Referência de estilo será anexada (clique para desativar)"
                              : "Referência de estilo desativada nesta geração (clique para ativar)"
                          }
                          aria-label={`Alternar referência de estilo de ${item.title}`}
                          onClick={() => onToggleStyleRef(item.id)}
                        >
                          <ImageIcon size={11} />
                        </button>
                      )}
                      <button
                        type="button"
                        className="pp-mini-btn"
                        disabled={idx === 0}
                        title="Subir na ordem"
                        aria-label={`Mover ${item.title} para cima`}
                        onClick={() => moveItem(idx, -1)}
                      >
                        <ArrowUp size={11} />
                      </button>
                      <button
                        type="button"
                        className="pp-mini-btn"
                        disabled={idx === activeItems.length - 1}
                        title="Descer na ordem"
                        aria-label={`Mover ${item.title} para baixo`}
                        onClick={() => moveItem(idx, 1)}
                      >
                        <ArrowDown size={11} />
                      </button>
                      <button
                        type="button"
                        className="pp-mini-btn danger"
                        title="Remover"
                        aria-label={`Remover ${item.title}`}
                        onClick={() =>
                          onChangeActiveIds((prev) => prev.filter((x) => x !== item.id))
                        }
                      >
                        <X size={11} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="pp-filter-bar">
            <div className="pp-kind-tabs" role="tablist" aria-label="Tipo de prompt">
              {(
                [
                  ["all", "Todos"],
                  ["style", "Estilos"],
                  ["function", "Funções"],
                  ["cinema", "Cinema"],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={scope === k}
                  className={`pop-tab ${scope === k ? "active" : ""}`}
                  onClick={() => setScope(k)}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <button
              type="button"
              className={`pp-compat-btn ${onlyCompatible ? "active" : ""}`}
              title="Mostrar apenas compatíveis com este modelo"
              aria-label="Filtrar compatíveis"
              onClick={() => setOnlyCompatible((v) => !v)}
            >
              <Layers size={11} />
            </button>
          </div>

          {scope === "cinema" && availableCinemaDepts.length > 0 && (
            <div
              className="pp-dept-strip"
              role="tablist"
              aria-label="Departamentos de cinema"
              onWheel={(e) => {
                if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                  e.currentTarget.scrollLeft += e.deltaY;
                }
              }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={cinemaDept === "all"}
                className={`pp-dept-chip ${cinemaDept === "all" ? "active" : ""}`}
                onClick={() => setCinemaDept("all")}
              >
                Todos
              </button>
              {availableCinemaDepts.map((dept) => {
                const DeptIcon = dept.icon;
                return (
                  <button
                    key={dept.id}
                    type="button"
                    role="tab"
                    aria-selected={cinemaDept === dept.id}
                    className={`pp-dept-chip ${cinemaDept === dept.id ? "active" : ""}`}
                    onClick={() => setCinemaDept(dept.id)}
                  >
                    <DeptIcon size={11} />
                    <span>{dept.shortLabel}</span>
                  </button>
                );
              })}
            </div>
          )}

          <div className="search-inline pp-search">
            <Search size={12} />
            <input
              placeholder="Buscar técnica, estilo ou função…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          <div className="pop-scroll pp-list">
            {visibleCatalog.map((item) => {
              const selected = activeIds.includes(item.id);
              const cat = getPromptCategoryUI(item.kind);
              const Icon = cat.icon;
              const hasVideoVariant = Boolean(item.promptVideo && item.promptVideo !== item.prompt);
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`l-row pp-catalog-row ${selected ? "active" : ""}`}
                  onClick={() => togglePreset(item.id)}
                  title={item.description || item.prompt.slice(0, 120)}
                >
                  <div className="pp-thumb">
                    {item.thumbnailUrl ? (
                      <img src={item.thumbnailUrl} alt="" loading="lazy" />
                    ) : (
                      <Icon size={13} />
                    )}
                  </div>
                  <div className="l-body">
                    <div className="l-top">
                      <span className="l-title truncate">{item.title}</span>
                      <span className="pp-row-meta">
                        <span className="pp-cat-tag">{cat.shortLabel}</span>
                        {hasVideoVariant && (
                          <span
                            className="pp-variant-dot"
                            title={
                              isVideoApp
                                ? "Usa prompt específico de vídeo"
                                : "Usa prompt de imagem (possui variante vídeo)"
                            }
                          >
                            {isVideoApp ? <Film size={9} /> : "IMG"}
                          </span>
                        )}
                        {selected ? (
                          <X size={12} className="pp-sel-ic" />
                        ) : (
                          <Plus size={12} className="l-add-ic" />
                        )}
                      </span>
                    </div>
                    {item.description && (
                      <span className="pp-row-desc truncate">{item.description}</span>
                    )}
                  </div>
                </button>
              );
            })}
            {remainingCount > 0 && (
              <button
                type="button"
                className="pp-more-btn"
                onClick={() => setVisibleLimit((v) => v + LIST_BATCH)}
              >
                Mostrar mais ({remainingCount})
              </button>
            )}
            {filteredCatalog.length === 0 && (
              <div className="queue-sub" style={{ padding: "10px 4px" }}>
                Nenhum prompt encontrado.
              </div>
            )}
          </div>
        </div>
      )}

      {firstActive ? (
        <button
          type="button"
          className={`pill prompt-pill has-active ${conflictedKinds.size > 0 ? "has-conflict" : ""} ${open ? "active" : ""}`}
          onClick={onToggleOpen}
          title={activeItems.map((i) => i.title).join(" → ")}
          aria-label="Prompts ativos"
        >
          <span className="prompt-pill-thumb">
            {firstActive.thumbnailUrl ? (
              <img src={firstActive.thumbnailUrl} alt="" />
            ) : (
              <FirstIcon size={11} />
            )}
          </span>
          <span className="prompt-pill-label">{firstActive.title}</span>
          {activeItems.length > 1 && (
            <span className="prompt-pill-count">{activeItems.length}</span>
          )}
        </button>
      ) : (
        <button
          type="button"
          className={`pill-ic ${open ? "active" : ""}`}
          onClick={onToggleOpen}
          title="Prompts & Estilos"
          aria-label="Prompts e estilos"
        >
          <BookOpen size={14} />
        </button>
      )}
    </>
  );
}
