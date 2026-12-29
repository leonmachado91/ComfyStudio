import { AudioLines, Calendar, Download, Film, Grid2x2, Heart, Hexagon, Image as ImageIcon, PencilRuler, Search, Send, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { AudioCard } from "../components/AudioCard";
import { buildJustifiedRows } from "../components/justifiedLayout";
import { VideoThumb } from "../components/VideoThumb";
import type { OutputArtifact, OutputKind, StudioApp } from "../types";

interface GeneralGalleryProps {
  outputs: OutputArtifact[];
  appsById: Record<string, StudioApp>;
  onSelectOutput: (output: OutputArtifact, contextList: OutputArtifact[]) => void;
  onToggleFavorite: (output: OutputArtifact) => void;
  onDeleteOutput?: (output: OutputArtifact) => void;
  onUseIn: (output: OutputArtifact, targetAppId: string) => void;
  onEdit?: (output: OutputArtifact) => void;
}

function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" }).replace(".", "");
}

export function GeneralGallery({
  outputs,
  appsById,
  onSelectOutput,
  onToggleFavorite,
  onDeleteOutput,
  onUseIn,
  onEdit,
}: GeneralGalleryProps) {
  const [kindFilter, setKindFilter] = useState<"all" | OutputKind | "fav">("all");
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(1240);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => setContainerWidth(Math.max(320, el.clientWidth));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return outputs.filter((o) => {
      if (kindFilter === "fav" && !o.favorite) return false;
      if (kindFilter !== "all" && kindFilter !== "fav" && o.kind !== kindFilter) return false;
      if (q) {
        const appName = (appsById[o.appId]?.name ?? o.appId).toLowerCase();
        return o.prompt.toLowerCase().includes(q) || appName.includes(q);
      }
      return true;
    });
  }, [outputs, kindFilter, query, appsById]);

  const byDay = useMemo(() => {
    const map = new Map<string, OutputArtifact[]>();
    for (const item of filtered) {
      const key = formatDay(item.createdAt);
      const list = map.get(key) ?? [];
      list.push(item);
      map.set(key, list);
    }
    return map;
  }, [filtered]);

  return (
    <div className="editorial-page" ref={containerRef}>
      <div className="head-bar">
        <h1 className="head-title">Galeria</h1>
        <div className="filter-row">
          <button
            type="button"
            className={`f-pill ${kindFilter === "all" ? "active" : ""}`}
            title="Tudo"
            aria-label="Tudo"
            onClick={() => setKindFilter("all")}
          >
            <Grid2x2 size={13} />
          </button>
          <button
            type="button"
            className={`f-pill ${kindFilter === "image" ? "active" : ""}`}
            title="Imagens"
            aria-label="Imagens"
            onClick={() => setKindFilter("image")}
          >
            <ImageIcon size={13} />
          </button>
          <button
            type="button"
            className={`f-pill ${kindFilter === "video" ? "active" : ""}`}
            title="Vídeos"
            aria-label="Vídeos"
            onClick={() => setKindFilter("video")}
          >
            <Film size={13} />
          </button>
          <button
            type="button"
            className={`f-pill ${kindFilter === "audio" ? "active" : ""}`}
            title="Áudio"
            aria-label="Áudio"
            onClick={() => setKindFilter("audio")}
          >
            <AudioLines size={13} />
          </button>
          <button
            type="button"
            className={`f-pill ${kindFilter === "fav" ? "active" : ""}`}
            onClick={() => setKindFilter("fav")}
            title="Favoritos"
            aria-label="Favoritos"
          >
            <Heart size={13} />
          </button>
          <div className="search-pill">
            <Search size={13} />
            <input
              placeholder="Buscar prompt…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>
      </div>

      {filtered.length === 0 && (
        <div className="empty-stage">
          <h1>Nenhuma mídia aqui</h1>
          <p>Gere imagens, vídeos ou áudio em qualquer app para aparecerem nesta galeria.</p>
        </div>
      )}

      {Array.from(byDay.entries()).map(([day, items]) => {
        const entries = items.map((item) => {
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
        const rows = buildJustifiedRows(entries, containerWidth, 236, 12);

        return (
          <section className="day-section" key={day}>
            <h2 className="day-label">
              <Calendar size={11} />
              <span>{day}</span>
            </h2>
            <div className="justified-stack">
              {rows.map((row, rowIdx) => (
                <div className="j-row" key={`${day}-${rowIdx}`} style={{ height: `${row.height}px` }}>
                  {row.items.map(({ item, width }) => {
                    const modelLabel = appsById[item.appId]?.short_name ?? item.appId;
                    return (
                      <article
                        key={item.id}
                        className={`tile ${item.kind === "audio" ? "tile-audio" : ""}`}
                        style={{ width: `${Math.round(width)}px` }}
                        onClick={() => onSelectOutput(item, filtered)}
                      >
                        {item.kind === "image" && (
                          <img src={item.url} alt={item.prompt.slice(0, 80)} loading="lazy" />
                        )}
                        {item.kind === "video" && (
                          <VideoThumb
                            src={item.url}
                            hoverPlay
                            className="tile-video"
                          />
                        )}
                        {item.kind === "audio" && (
                          <AudioCard src={item.url} title={item.prompt || item.fileName} />
                        )}

                        <div className={`tile-overlay ${item.kind === "audio" ? "is-audio" : ""}`}>
                          <span className="hb-pill" title={modelLabel}>
                            <Hexagon size={13} />
                          </span>
                          <div className="hb-icons">
                            <button
                              type="button"
                              className={`hb-ic ${item.favorite ? "active" : ""}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleFavorite(item);
                              }}
                              title="Favoritar"
                              aria-label="Favoritar"
                            >
                              <Heart size={13} fill={item.favorite ? "currentColor" : "none"} />
                            </button>
                            {item.kind === "image" && onEdit && (
                              <button
                                type="button"
                                className="hb-ic"
                                title="Editar"
                                aria-label="Editar imagem"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onEdit(item);
                                }}
                              >
                                <PencilRuler size={12} />
                              </button>
                            )}
                            {item.kind === "image" && (
                              <button
                                type="button"
                                className="hb-ic"
                                title="Usar como referência"
                                aria-label="Usar como referência"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onUseIn(item, item.appId);
                                }}
                              >
                                <Send size={12} />
                              </button>
                            )}
                            <a
                              className="hb-ic"
                              href={item.url}
                              download={item.fileName}
                              title="Baixar"
                              aria-label="Baixar"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <Download size={13} />
                            </a>
                            {onDeleteOutput && (
                              <button
                                type="button"
                                className="hb-ic danger"
                                title="Excluir"
                                aria-label="Excluir"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onDeleteOutput(item);
                                }}
                              >
                                <Trash2 size={12} />
                              </button>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
