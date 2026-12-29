import {
  ArrowRight,
  AudioWaveform,
  Compass,
  Expand,
  Film,
  Grid2x2,
  Image as ImageIcon,
  ImageUp,
  Pencil,
  PencilRuler,
  Scaling,
  Search,
} from "lucide-react";
import { useMemo, useState } from "react";
import type { OutputArtifact, StudioApp } from "../types";

interface AppsCatalogProps {
  apps: StudioApp[];
  outputs: OutputArtifact[];
  appCovers?: Record<string, string>;
  onOpenApp: (app: StudioApp) => void;
  onEditApp?: (app: StudioApp) => void;
}

const GROUP_LABELS: Record<string, string> = {
  "image-gen": "Imagem",
  "image-edit": "Edição",
  "image-upscale": "Refino & Upscale",
  "image-outpaint": "Outpaint",
  video: "Vídeo",
  upscale: "Upscale Vídeo",
  audio: "Som",
  standalone: "Específico",
};

export interface AppCoverMedia {
  url: string;
  kind: "image" | "video";
}

export function pickOwnCovers(
  apps: StudioApp[],
  outputs: OutputArtifact[],
  appCovers?: Record<string, string>,
): Record<string, AppCoverMedia | null> {
  const byId = new Map<string, OutputArtifact>();
  for (const o of outputs) byId.set(o.id, o);
  const result: Record<string, AppCoverMedia | null> = {};

  for (const app of apps) {
    const manualId = appCovers?.[app.id];
    const manual = manualId ? byId.get(manualId) : undefined;
    if (manual && (manual.kind === "image" || manual.kind === "video")) {
      result[app.id] = { url: manual.url, kind: manual.kind };
      continue;
    }
    const desiredKind = app.output_kind === "video" ? "video" : "image";
    const own = outputs.find((o) => o.appId === app.id && o.kind === desiredKind);
    result[app.id] = own ? { url: own.url, kind: desiredKind } : null;
  }
  return result;
}

function CoverMedia({ cover, alt }: { cover: AppCoverMedia | null; alt: string }) {
  if (!cover) {
    return (
      <div className="editorial-bg editorial-placeholder" aria-hidden="true">
        <Film size={28} />
      </div>
    );
  }
  if (cover.kind === "video") {
    const poster = /^\/api\/(outputs|uploads)\/[^/]+\/file$/.test(cover.url)
      ? cover.url.replace(/\/file$/, "/poster")
      : undefined;
    return (
      <video
        src={cover.url}
        poster={poster}
        autoPlay
        muted
        loop
        playsInline
        preload="auto"
        className="editorial-bg"
      />
    );
  }
  return <img src={cover.url} alt={alt} className="editorial-bg" />;
}

export function AppsCatalog({ apps, outputs, appCovers, onOpenApp, onEditApp }: AppsCatalogProps) {
  const [query, setQuery] = useState("");
  const [groupFilter, setGroupFilter] = useState<string>("all");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return apps.filter((app) => {
      if (groupFilter !== "all" && app.group !== groupFilter) return false;
      if (!q) return true;
      return (
        app.name.toLowerCase().includes(q) ||
        app.short_name.toLowerCase().includes(q) ||
        app.description.toLowerCase().includes(q) ||
        app.family_label.toLowerCase().includes(q)
      );
    });
  }, [apps, query, groupFilter]);

  const covers = useMemo(() => pickOwnCovers(apps, outputs, appCovers), [apps, outputs, appCovers]);
  const hero = [...filtered].sort((a, b) => {
    if (a.variant_order !== b.variant_order) return a.variant_order - b.variant_order;
    return a.name.localeCompare(b.name);
  })[0];
  const others = filtered.filter((a) => a.id !== hero?.id);
  const compactBalanced = others.length === 3;
  const spotlights = compactBalanced ? [] : others.slice(0, 2);
  const rest = compactBalanced ? others : others.slice(2);

  return (
    <div className="editorial-page">
      <div className="head-bar">
        <h1 className="head-title">Apps</h1>
        <div className="filter-row">
          <button
            type="button"
            className={`f-pill ${groupFilter === "all" ? "active" : ""}`}
            title="Todos"
            aria-label="Todos"
            onClick={() => setGroupFilter("all")}
          >
            <Grid2x2 size={13} />
          </button>
          <button
            type="button"
            className={`f-pill ${groupFilter === "image-gen" ? "active" : ""}`}
            title="Imagem"
            aria-label="Imagem"
            onClick={() => setGroupFilter("image-gen")}
          >
            <ImageIcon size={13} />
          </button>
          <button
            type="button"
            className={`f-pill ${groupFilter === "image-edit" ? "active" : ""}`}
            title="Edição"
            aria-label="Edição"
            onClick={() => setGroupFilter("image-edit")}
          >
            <PencilRuler size={13} />
          </button>
          <button
            type="button"
            className={`f-pill ${groupFilter === "image-upscale" ? "active" : ""}`}
            title="Refino & Upscale"
            aria-label="Refino & Upscale"
            onClick={() => setGroupFilter("image-upscale")}
          >
            <ImageUp size={13} />
          </button>
          <button
            type="button"
            className={`f-pill ${groupFilter === "image-outpaint" ? "active" : ""}`}
            title="Outpaint"
            aria-label="Outpaint"
            onClick={() => setGroupFilter("image-outpaint")}
          >
            <Expand size={13} />
          </button>
          <button
            type="button"
            className={`f-pill ${groupFilter === "video" ? "active" : ""}`}
            title="Vídeo"
            aria-label="Vídeo"
            onClick={() => setGroupFilter("video")}
          >
            <Film size={13} />
          </button>
          <button
            type="button"
            className={`f-pill ${groupFilter === "upscale" ? "active" : ""}`}
            title="Upscale Vídeo"
            aria-label="Upscale Vídeo"
            onClick={() => setGroupFilter("upscale")}
          >
            <Scaling size={13} />
          </button>
          <button
            type="button"
            className={`f-pill ${groupFilter === "audio" ? "active" : ""}`}
            title="Som"
            aria-label="Som"
            onClick={() => setGroupFilter("audio")}
          >
            <AudioWaveform size={13} />
          </button>
          <button
            type="button"
            className={`f-pill ${groupFilter === "standalone" ? "active" : ""}`}
            title="Específicos"
            aria-label="Específicos"
            onClick={() => setGroupFilter("standalone")}
          >
            <Compass size={13} />
          </button>
          <div className="search-pill">
            <Search size={13} />
            <input
              placeholder="Buscar…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="empty-stage">
          <h1>Nenhum app encontrado</h1>
          <p>Ajuste o filtro ou a busca para ver os apps disponíveis.</p>
        </div>
      ) : (
        <>
          <section className={`editorial-hero-grid ${spotlights.length === 0 ? "solo" : ""}`}>
            {hero && (
              <article
                className="editorial-card hero-card"
                onClick={() => onOpenApp(hero)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => e.key === "Enter" && onOpenApp(hero)}
              >
                <CoverMedia cover={covers[hero.id] ?? null} alt={hero.name} />
                <div className="editorial-scrim" />
                <span className="ed-badge">
                  {GROUP_LABELS[hero.group] ?? hero.group} · Principal
                </span>
                <div className="editorial-body hero-copy">
                  <div className="editorial-kicker">
                    {hero.family_label} · {hero.variant_label}
                  </div>
                  <h2 className="editorial-title-lg">{hero.name}</h2>
                  <p className="editorial-desc">{hero.description}</p>
                </div>
                <span className="ed-open" title="Abrir" aria-label="Abrir">
                  <ArrowRight size={14} strokeWidth={2.4} />
                </span>
                {onEditApp && (
                  <button
                    type="button"
                    className={`app-edit-btn ${hero.has_config_override ? "has-override" : ""}`}
                    title="Editar system prompt (AI Refine)"
                    aria-label={`Editar ${hero.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onEditApp(hero);
                    }}
                  >
                    <Pencil size={13} />
                  </button>
                )}
              </article>
            )}

            {spotlights.length > 0 && (
              <div className="editorial-spotlights">
                {spotlights.map((app) => (
                  <article
                    key={app.id}
                    className="editorial-card spotlight-card"
                    onClick={() => onOpenApp(app)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => e.key === "Enter" && onOpenApp(app)}
                  >
                    <CoverMedia cover={covers[app.id] ?? null} alt={app.name} />
                    <div className="editorial-scrim" />
                    <div className="editorial-body">
                      <div className="editorial-kicker">
                        {GROUP_LABELS[app.group] ?? app.group} · {app.variant_label}
                      </div>
                      <h3 className="editorial-title">{app.name}</h3>
                      <p className="editorial-desc">{app.description}</p>
                    </div>
                    {onEditApp && (
                      <button
                        type="button"
                        className={`app-edit-btn ${app.has_config_override ? "has-override" : ""}`}
                        title="Editar system prompt (AI Refine)"
                        aria-label={`Editar ${app.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onEditApp(app);
                        }}
                      >
                        <Pencil size={13} />
                      </button>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>

          {rest.length > 0 && (
            <>
              <h3 className="day-label" style={{ marginTop: 22 }}>
                <span>Workflows</span>
              </h3>
              <section className={`editorial-grid ${rest.length === 3 ? "cols-3" : ""}`}>
                {rest.map((app) => (
                  <article
                    key={app.id}
                    className="editorial-card grid-card"
                    onClick={() => onOpenApp(app)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => e.key === "Enter" && onOpenApp(app)}
                  >
                    <CoverMedia cover={covers[app.id] ?? null} alt={app.name} />
                    <div className="editorial-scrim" />
                    <div className="editorial-body">
                      <div className="editorial-kicker">
                        {GROUP_LABELS[app.group] ?? app.group} · {app.variant_label}
                      </div>
                      <h3 className="editorial-title">{app.name}</h3>
                      <p className="editorial-desc">{app.description}</p>
                    </div>
                    {onEditApp && (
                      <button
                        type="button"
                        className={`app-edit-btn ${app.has_config_override ? "has-override" : ""}`}
                        title="Editar system prompt (AI Refine)"
                        aria-label={`Editar ${app.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onEditApp(app);
                        }}
                      >
                        <Pencil size={13} />
                      </button>
                    )}
                  </article>
                ))}
              </section>
            </>
          )}
        </>
      )}
    </div>
  );
}
