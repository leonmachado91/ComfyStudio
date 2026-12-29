import {
  ArrowRight,
  AudioWaveform,
  BookOpen,
  Compass,
  Expand,
  Film,
  Grid2x2,
  Heart,
  Image as ImageIcon,
  Images,
  ImageUp,
  Layers,
  PencilRuler,
  Scaling,
  Terminal,
  Trash2,
  Wand2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { AudioCard } from "../components/AudioCard";
import { buildJustifiedRows } from "../components/justifiedLayout";
import type { ActiveView } from "../components/Rail";
import { VideoThumb } from "../components/VideoThumb";
import type { JobRecord, OutputArtifact, StudioApp } from "../types";
import { pickOwnCovers, type AppCoverMedia } from "./AppsCatalog";

interface HomePageProps {
  apps: StudioApp[];
  outputs: OutputArtifact[];
  jobs: JobRecord[];
  loraCount: number;
  promptCount?: number;
  appCovers?: Record<string, string>;
  availableGroups: Set<string>;
  onOpenApp: (app: StudioApp) => void;
  onSelectView: (view: ActiveView) => void;
  onSelectOutput: (output: OutputArtifact, list: OutputArtifact[]) => void;
  onToggleFavorite: (output: OutputArtifact) => void;
  onDeleteOutput?: (output: OutputArtifact) => void;
  onEdit?: (output: OutputArtifact) => void;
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

function HomeCover({ cover, alt }: { cover: AppCoverMedia | null; alt: string }) {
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

export function HomePage({
  apps,
  outputs,
  jobs,
  loraCount,
  promptCount = 0,
  appCovers,
  availableGroups,
  onOpenApp,
  onSelectView,
  onSelectOutput,
  onToggleFavorite,
  onDeleteOutput,
  onEdit,
}: HomePageProps) {
  const recentRef = useRef<HTMLDivElement | null>(null);
  const [recentWidth, setRecentWidth] = useState(1240);

  useEffect(() => {
    const el = recentRef.current;
    if (!el) return;
    const update = () => setRecentWidth(Math.max(320, el.clientWidth));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const usageCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const o of outputs) map.set(o.appId, (map.get(o.appId) ?? 0) + 2);
    for (const j of jobs) map.set(j.appId, (map.get(j.appId) ?? 0) + 1);
    return map;
  }, [outputs, jobs]);

  const topApps = useMemo(() => {
    return [...apps]
      .sort((a, b) => {
        const diff = (usageCounts.get(b.id) ?? 0) - (usageCounts.get(a.id) ?? 0);
        if (diff !== 0) return diff;
        if (a.variant_order !== b.variant_order) return a.variant_order - b.variant_order;
        return a.name.localeCompare(b.name);
      })
      .slice(0, 3);
  }, [apps, usageCounts]);

  const covers = useMemo(() => pickOwnCovers(apps, outputs, appCovers), [apps, outputs, appCovers]);
  const heroApp = topApps[0];
  const spotlightApps = topApps.slice(1, 3);

  const categories = useMemo(() => {
    const list: Array<{
      view: ActiveView;
      label: string;
      count: number;
      icon: typeof ImageIcon;
    }> = [];
    if (availableGroups.has("image-gen")) {
      list.push({
        view: "image-gen",
        label: "Imagem",
        count: outputs.filter((o) => o.appGroup === "image-gen").length,
        icon: ImageIcon,
      });
    }
    if (availableGroups.has("image-edit")) {
      list.push({
        view: "image-edit",
        label: "Edição",
        count: outputs.filter((o) => o.appGroup === "image-edit").length,
        icon: PencilRuler,
      });
    }
    if (availableGroups.has("image-upscale")) {
      list.push({
        view: "image-upscale",
        label: "Refino & Upscale",
        count: outputs.filter((o) => o.appGroup === "image-upscale").length,
        icon: ImageUp,
      });
    }
    if (availableGroups.has("image-outpaint")) {
      list.push({
        view: "image-outpaint",
        label: "Outpaint",
        count: outputs.filter((o) => o.appGroup === "image-outpaint").length,
        icon: Expand,
      });
    }
    if (availableGroups.has("video")) {
      list.push({
        view: "video",
        label: "Vídeo",
        count: outputs.filter((o) => o.appGroup === "video").length,
        icon: Film,
      });
    }
    if (availableGroups.has("upscale")) {
      list.push({
        view: "upscale",
        label: "Upscale Vid",
        count: outputs.filter((o) => o.appGroup === "upscale").length,
        icon: Scaling,
      });
    }
    if (availableGroups.has("audio")) {
      list.push({
        view: "audio",
        label: "Som",
        count: outputs.filter((o) => o.appGroup === "audio").length,
        icon: AudioWaveform,
      });
    }
    if (availableGroups.has("standalone")) {
      list.push({
        view: "standalone",
        label: "Específicos",
        count: outputs.filter((o) => o.appGroup === "standalone").length,
        icon: Compass,
      });
    }
    list.push(
      { view: "apps", label: "Apps", count: apps.length, icon: Grid2x2 },
      { view: "gallery", label: "Galeria", count: outputs.length, icon: Images },
      { view: "loras", label: "LoRAs", count: loraCount, icon: Layers },
      { view: "prompts", label: "Prompts", count: promptCount, icon: BookOpen },
    );
    return list;
  }, [availableGroups, outputs, apps.length, loraCount, promptCount]);

  const recentOutputs = useMemo(() => outputs.slice(0, 12), [outputs]);
  const recentRows = useMemo(() => {
    const entries = recentOutputs.map((item) => {
      let ratio = 1;
      if (item.kind === "audio") {
        ratio = 1.9;
      } else if (item.width && item.height && item.height > 0) {
        ratio = item.width / item.height;
      } else {
        const m = String(item.params?.aspect_ratio ?? "").match(/(\d+):(\d+)/);
        if (m && Number(m[2]) > 0) ratio = Number(m[1]) / Number(m[2]);
      }
      return { item, ratio };
    });
    return buildJustifiedRows(entries, recentWidth, 210, 12);
  }, [recentOutputs, recentWidth]);

  return (
    <div className="editorial-page home-page">
      <div className="head-bar">
        <h1 className="head-title">ComfyStudio</h1>
      </div>

      {!heroApp && (
        <section className="zero-apps-hero surface" aria-label="Nenhum app instalado">
          <div className="zero-apps-badge">
            <Terminal size={13} />
            <span>Núcleo pronto · 0 apps em apps/</span>
          </div>
          <h2 className="zero-apps-title">Conecte seus próprios workflows do ComfyUI</h2>
          <p className="zero-apps-desc">
            O ComfyStudio vem limpo e agnóstico. Cada app é uma pasta em <code>apps/&lt;id&gt;/</code> com um <code>manifest.json</code> e um grafo de API (<code>workflow.api.json</code>) gerado a partir do seu ComfyUI — manualmente ou com ajuda de um agente de IA seguindo <code>docs/AI_AGENT_GUIDE.md</code>.
          </p>
          <div className="zero-apps-commands">
            <code>npm run new:app -- meu-app --template=basic --group=image-gen</code>
            <code>npm run validate:examples</code>
          </div>
          <div className="zero-apps-actions">
            <button type="button" className="pill" onClick={() => onSelectView("prompts")}>
              <BookOpen size={13} />
              <span>Explorar Prompts</span>
            </button>
            <button type="button" className="pill" onClick={() => onSelectView("preset-maker")}>
              <Wand2 size={13} />
              <span>Fabricar Preset</span>
            </button>
            <button type="button" className="pill" onClick={() => onSelectView("loras")}>
              <Layers size={13} />
              <span>Gerenciar LoRAs</span>
            </button>
          </div>
        </section>
      )}

      {heroApp && (
        <section className={`editorial-hero-grid ${spotlightApps.length === 0 ? "solo" : ""}`}>
          <article
            className="editorial-card hero-card"
            onClick={() => onOpenApp(heroApp)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === "Enter" && onOpenApp(heroApp)}
          >
            <HomeCover cover={covers[heroApp.id] ?? null} alt={heroApp.name} />
            <div className="editorial-scrim" />
            <span className="ed-badge">
              {GROUP_LABELS[heroApp.group] ?? heroApp.group} · Mais usado
            </span>
            <div className="editorial-body hero-copy">
              <div className="editorial-kicker">
                {heroApp.family_label} · {heroApp.variant_label}
              </div>
              <h2 className="editorial-title-lg">{heroApp.name}</h2>
              <p className="editorial-desc">{heroApp.description}</p>
            </div>
            <span className="ed-open" title="Abrir" aria-label="Abrir">
              <ArrowRight size={14} strokeWidth={2.4} />
            </span>
          </article>

          {spotlightApps.length > 0 && (
            <div className="editorial-spotlights">
              {spotlightApps.map((app) => (
                <article
                  key={app.id}
                  className="editorial-card spotlight-card"
                  onClick={() => onOpenApp(app)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => e.key === "Enter" && onOpenApp(app)}
                >
                  <HomeCover cover={covers[app.id] ?? null} alt={app.name} />
                  <div className="editorial-scrim" />
                  <div className="editorial-body">
                    <div className="editorial-kicker">
                      {GROUP_LABELS[app.group] ?? app.group} · {app.variant_label}
                    </div>
                    <h3 className="editorial-title">{app.name}</h3>
                    <p className="editorial-desc">{app.description}</p>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      <h3 className="day-label home-section-label">
        <span>Categorias</span>
      </h3>
      <section className="home-cats">
        {categories.map((cat) => {
          const Icon = cat.icon;
          return (
            <button
              key={cat.view}
              type="button"
              className="home-cat-card surface"
              onClick={() => onSelectView(cat.view)}
            >
              <span className="home-cat-ic">
                <Icon size={17} />
              </span>
              <span className="home-cat-meta">
                <span className="home-cat-name">{cat.label}</span>
                <span className="home-cat-count">{cat.count}</span>
              </span>
            </button>
          );
        })}
      </section>

      <h3 className="day-label home-section-label">
        <span>Recentes</span>
      </h3>
      <div className="justified-stack" ref={recentRef}>
        {recentOutputs.length === 0 ? (
          <div className="home-empty-recent surface">Nenhuma geração ainda.</div>
        ) : (
          recentRows.map((row, rowIdx) => (
            <div className="j-row" key={`home-row-${rowIdx}`} style={{ height: `${row.height}px` }}>
              {row.items.map(({ item: output, width }) => (
                <article
                  key={output.id}
                  className={`tile ${output.kind === "audio" ? "tile-audio" : ""}`}
                  style={{ width: `${Math.round(width)}px` }}
                  onClick={() => onSelectOutput(output, recentOutputs)}
                >
                  {output.kind === "image" && (
                    <img src={output.url} alt={output.prompt.slice(0, 80)} />
                  )}
                  {output.kind === "video" && (
                    <VideoThumb
                      src={output.url}
                      hoverPlay
                      className="tile-video"
                    />
                  )}
                  {output.kind === "audio" && (
                    <AudioCard src={output.url} title={output.prompt || output.fileName} />
                  )}
                  <div className={`tile-overlay ${output.kind === "audio" ? "is-audio" : ""}`}>
                    <span className="hb-pill">
                      <ImageIcon size={12} />
                    </span>
                    <div className="hb-icons">
                      <button
                        type="button"
                        className={`hb-ic ${output.favorite ? "active" : ""}`}
                        title={output.favorite ? "Remover favorito" : "Favoritar"}
                        aria-label={output.favorite ? "Remover favorito" : "Favoritar"}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFavorite(output);
                        }}
                      >
                        <Heart size={13} fill={output.favorite ? "currentColor" : "none"} />
                      </button>
                      {output.kind === "image" && onEdit && (
                        <button
                          type="button"
                          className="hb-ic"
                          title="Editar"
                          aria-label="Editar imagem"
                          onClick={(e) => {
                            e.stopPropagation();
                            onEdit(output);
                          }}
                        >
                          <PencilRuler size={12} />
                        </button>
                      )}
                      {onDeleteOutput && (
                        <button
                          type="button"
                          className="hb-ic danger"
                          title="Excluir"
                          aria-label="Excluir"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteOutput(output);
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
