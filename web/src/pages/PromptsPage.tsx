import { BookOpen, Clapperboard, Film, Image as ImageIcon, Palette, Plus, Search, Wand2, Wrench, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { PromptDetailModal } from "../components/PromptDetailModal";
import {
  CINEMA_CATEGORIES_UI,
  getPromptCategoryUI,
  isCinemaCategory,
} from "../promptCategories";
import type { OutputArtifact, PromptPreset, PromptPresetKind } from "../types";

interface PromptsPageProps {
  prompts: PromptPreset[];
  outputs: OutputArtifact[];
  onRefreshPrompts: () => void;
  onOpenPresetMaker?: () => void;
  onError: (msg: string) => void;
}

const FAMILY_LABELS: Record<string, string> = {
  all: "Universal",
  image: "Imagem",
  video: "Vídeo",
  audio: "Áudio",
  upscale: "Upscale",
  krea2: "Krea2",
  ideogram: "Ideogram",
  h3: "H3",
  qwen: "Qwen 2.1",
  "p-image": "P-Image",
};

const PAGE_BATCH = 48;

type TopScope = "all" | "style" | "function" | "cinema";

export function PromptsPage({
  prompts,
  outputs,
  onRefreshPrompts,
  onOpenPresetMaker,
  onError,
}: PromptsPageProps) {
  const [scope, setScope] = useState<TopScope>("all");
  const [cinemaDept, setCinemaDept] = useState<"all" | PromptPresetKind>("all");
  const [familyFilter, setFamilyFilter] = useState("all");
  const [onlyWithThumb, setOnlyWithThumb] = useState(false);
  const [query, setQuery] = useState("");
  const [visibleLimit, setVisibleLimit] = useState(PAGE_BATCH);
  const [editing, setEditing] = useState<PromptPreset | "new" | null>(null);

  useEffect(() => {
    setVisibleLimit(PAGE_BATCH);
  }, [scope, cinemaDept, familyFilter, onlyWithThumb, query]);

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    let styles = 0;
    let fns = 0;
    let cinema = 0;
    for (const p of prompts) {
      map.set(p.kind, (map.get(p.kind) ?? 0) + 1);
      if (p.kind === "style") styles += 1;
      else if (p.kind === "function") fns += 1;
      else cinema += 1;
    }
    return { map, styles, fns, cinema };
  }, [prompts]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return prompts.filter((p) => {
      if (scope === "style" && p.kind !== "style") return false;
      if (scope === "function" && p.kind !== "function") return false;
      if (scope === "cinema") {
        if (!isCinemaCategory(p.kind)) return false;
        if (cinemaDept !== "all" && p.kind !== cinemaDept) return false;
      }
      if (onlyWithThumb && !p.thumbnailUrl) return false;
      if (familyFilter !== "all") {
        const fams = p.families ?? [];
        if (!fams.includes("all") && !fams.includes(familyFilter)) return false;
      }
      if (q) {
        const hay = `${p.title} ${p.description} ${p.prompt} ${p.promptVideo ?? ""} ${(p.tags ?? []).join(" ")} ${p.atlasMeta?.definition ?? ""}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  }, [prompts, scope, cinemaDept, familyFilter, onlyWithThumb, query]);

  const visibleItems = useMemo(() => filtered.slice(0, visibleLimit), [filtered, visibleLimit]);
  const remainingCount = filtered.length - visibleItems.length;

  return (
    <div className="editorial-page prompts-page">
      <div className="head-bar">
        <h1 className="head-title">Prompts</h1>
        <div className="filter-row">
          <button
            type="button"
            className={`pill ${scope === "all" ? "active" : ""}`}
            onClick={() => {
              setScope("all");
              setCinemaDept("all");
            }}
          >
            <BookOpen size={13} />
            <span>Todos ({prompts.length})</span>
          </button>
          <button
            type="button"
            className={`pill ${scope === "style" ? "active" : ""}`}
            onClick={() => setScope("style")}
          >
            <Palette size={13} />
            <span>Estilos ({counts.styles})</span>
          </button>
          <button
            type="button"
            className={`pill ${scope === "function" ? "active" : ""}`}
            onClick={() => setScope("function")}
          >
            <Wrench size={13} />
            <span>Funções ({counts.fns})</span>
          </button>
          <button
            type="button"
            className={`pill ${scope === "cinema" ? "active" : ""}`}
            onClick={() => setScope("cinema")}
          >
            <Clapperboard size={13} />
            <span>Cinema ({counts.cinema})</span>
          </button>

          <select
            className="select-pill"
            value={familyFilter}
            aria-label="Filtrar por família"
            onChange={(e) => setFamilyFilter(e.target.value)}
          >
            <option value="all">Modelo: Todos</option>
            {Object.entries(FAMILY_LABELS)
              .filter(([k]) => k !== "all")
              .map(([k, lbl]) => (
                <option key={k} value={k}>
                  {lbl}
                </option>
              ))}
          </select>

          <button
            type="button"
            className={`pill ${onlyWithThumb ? "active" : ""}`}
            onClick={() => setOnlyWithThumb((v) => !v)}
            title="Mostrar apenas prompts com capa"
            aria-label="Somente com capa"
          >
            <ImageIcon size={13} />
            <span>Capa</span>
          </button>

          <div className="search-pill">
            <Search size={13} />
            <input
              placeholder="Buscar técnica, estilo ou tag…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                className="lora-clear-q"
                aria-label="Limpar busca"
                onClick={() => setQuery("")}
              >
                <X size={11} />
              </button>
            )}
          </div>

          {onOpenPresetMaker && (
            <button
              type="button"
              className="pill"
              onClick={onOpenPresetMaker}
              title="Abrir o assistente de criação de presets com IA"
            >
              <Wand2 size={13} />
              <span>Criar com IA</span>
            </button>
          )}

          <button
            type="button"
            className="btn-save prompts-new-btn"
            onClick={() => setEditing("new")}
          >
            <Plus size={14} strokeWidth={2.5} />
            <span>Novo</span>
          </button>
        </div>
      </div>

      {scope === "cinema" && (
        <div
          className="prompts-subbar"
          role="tablist"
          aria-label="Categorias do Cinema Atlas"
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
            className={`pill pill-sm ${cinemaDept === "all" ? "active" : ""}`}
            onClick={() => setCinemaDept("all")}
          >
            <span>Todos ({counts.cinema})</span>
          </button>
          {CINEMA_CATEGORIES_UI.map((cat) => {
            const Icon = cat.icon;
            const c = counts.map.get(cat.id) ?? 0;
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={cinemaDept === cat.id}
                className={`pill pill-sm ${cinemaDept === cat.id ? "active" : ""}`}
                onClick={() => setCinemaDept(cat.id)}
              >
                <Icon size={12} />
                <span>{cat.label} ({c})</span>
              </button>
            );
          })}
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="empty-stage">
          <BookOpen size={26} color="#a9c292" />
          <h1>Nenhum prompt encontrado</h1>
          <p>Ajuste os filtros ou crie um novo preset de estilo, função ou cinema.</p>
        </div>
      ) : (
        <>
          <section className="editorial-grid">
            {visibleItems.map((item) => {
              const cat = getPromptCategoryUI(item.kind);
              const Icon = cat.icon;
              const isVideoOnly =
                Array.isArray(item.families) &&
                item.families.includes("video") &&
                !item.families.includes("image") &&
                !item.families.includes("all");
              return (
                <article
                  key={item.id}
                  className="editorial-card grid-card prompt-card"
                  role="button"
                  tabIndex={0}
                  onClick={() => setEditing(item)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setEditing(item);
                    }
                  }}
                >
                  {item.thumbnailUrl ? (
                    <img src={item.thumbnailUrl} alt={item.title} className="editorial-bg" loading="lazy" />
                  ) : (
                    <div className="editorial-bg editorial-placeholder prompt-card-empty">
                      <Icon size={28} />
                    </div>
                  )}
                  <div className="editorial-scrim" />
                  <div className="lora-badges">
                    <span className={`lora-pill ${item.kind === "style" || cat.group === "cinema" ? "is-local" : ""}`}>
                      {cat.shortLabel}
                    </span>
                    {isVideoOnly && (
                      <span className="lora-pill prompt-vid-badge" title="Exclusivo para vídeo">
                        <Film size={10} />
                      </span>
                    )}
                  </div>
                  <div className="editorial-body">
                    <div className="editorial-kicker">
                      {(item.families ?? ["all"])
                        .slice(0, 3)
                        .map((f) => FAMILY_LABELS[f] ?? f)
                        .join(" · ")}
                    </div>
                    <h2 className="editorial-title">{item.title}</h2>
                    <p className="editorial-desc">
                      {item.description || item.prompt.slice(0, 110)}
                    </p>
                  </div>
                </article>
              );
            })}
          </section>

          {remainingCount > 0 && (
            <div className="prompts-more-row">
              <button
                type="button"
                className="pill"
                onClick={() => setVisibleLimit((v) => v + PAGE_BATCH)}
              >
                Mostrar mais ({remainingCount} restantes)
              </button>
            </div>
          )}
        </>
      )}

      {editing && (
        <PromptDetailModal
          preset={editing === "new" ? null : editing}
          defaultKind={scope === "cinema" && cinemaDept !== "all" ? cinemaDept : scope === "function" ? "function" : "style"}
          outputs={outputs}
          onSaved={() => onRefreshPrompts()}
          onDeleted={() => onRefreshPrompts()}
          onClose={() => setEditing(null)}
          onError={onError}
        />
      )}
    </div>
  );
}
