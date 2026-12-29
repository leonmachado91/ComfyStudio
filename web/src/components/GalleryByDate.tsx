import { AlertCircle, Calendar, Download, Heart, Hexagon, PencilRuler, RotateCcw, Send, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { JobRecord, OutputArtifact, StudioApp } from "../types";
import { AudioCard } from "./AudioCard";
import { GenerationProgressReadout } from "./GenerationProgressReadout";
import { buildJustifiedRows } from "./justifiedLayout";
import { VideoThumb } from "./VideoThumb";

interface GalleryByDateProps {
  outputs: OutputArtifact[];
  activeJobs: JobRecord[];
  failedJobs: JobRecord[];
  appsById: Record<string, StudioApp>;
  emptyTitle?: string;
  emptyText?: string;
  onSelectOutput: (output: OutputArtifact) => void;
  onToggleFavorite: (output: OutputArtifact) => void;
  onDeleteOutput?: (output: OutputArtifact) => void;
  onUseIn?: (output: OutputArtifact, targetAppId: string) => void;
  onEdit?: (output: OutputArtifact) => void;
  onCancelJob: (jobId: string) => void;
  onRetryJob: (jobId: string) => void;
  onDeleteJob?: (jobId: string) => void;
}

function formatDayKey(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleDateString("pt-BR", { day: "2-digit", month: "short" }).replace(".", "");
}

function ratioFromOutput(item: OutputArtifact): number {
  if (item.kind === "audio") return 1.9;
  if (item.width && item.height && item.height > 0) return item.width / item.height;
  const raw = String(item.params?.aspect_ratio ?? "");
  const m = raw.match(/(\d+):(\d+)/);
  if (m && Number(m[2]) > 0) return Number(m[1]) / Number(m[2]);
  return 1;
}

function ratioFromParams(job: JobRecord): number {
  const raw = String(job.params.aspect_ratio ?? "1:1");
  const match = raw.match(/(\d+):(\d+)/);
  if (!match) return 1;
  const w = Number(match[1]);
  const h = Number(match[2]);
  return h > 0 ? w / h : 1;
}

export function GalleryByDate({
  outputs,
  activeJobs,
  failedJobs,
  appsById,
  emptyTitle = "ComfyStudio",
  emptyText = "Escreva um prompt abaixo para gerar direto no seu ComfyUI.",
  onSelectOutput,
  onToggleFavorite,
  onDeleteOutput,
  onUseIn,
  onEdit,
  onCancelJob,
  onRetryJob,
  onDeleteJob,
}: GalleryByDateProps) {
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

  const groups = new Map<string, OutputArtifact[]>();
  for (const output of outputs) {
    const key = formatDayKey(output.createdAt);
    const list = groups.get(key) ?? [];
    list.push(output);
    groups.set(key, list);
  }

  const hasTodaySection = activeJobs.length > 0 || failedJobs.length > 0;
  const todayKey = formatDayKey(new Date().toISOString());

  if (!hasTodaySection && outputs.length === 0) {
    return (
      <div className="empty-stage" ref={containerRef}>
        <Sparkles size={26} color="#a9c292" />
        <h1>{emptyTitle}</h1>
        <p>{emptyText}</p>
      </div>
    );
  }

  const dayKeys = Array.from(groups.keys());
  if (hasTodaySection && !groups.has(todayKey)) {
    dayKeys.unshift(todayKey);
  }

  const audioRefTargetId = Object.values(appsById).find(
    (a) => a.output_kind === "video" && a.has_media_refs,
  )?.id;

  return (
    <div className="gallery-sections" ref={containerRef}>
      {dayKeys.map((day) => {
        const dayItems = groups.get(day) ?? [];
        const showLive = day === todayKey;
        const allAudioDay = dayItems.length > 0 && dayItems.every((it) => it.kind === "audio");

        const entries = dayItems.map((item) => ({
          item,
          ratio: ratioFromOutput(item),
        }));
        const rows = allAudioDay ? [] : buildJustifiedRows(entries, containerWidth, 236, 12);

        return (
          <section className="day-section" key={day}>
            <h2 className="day-label">
              <Calendar size={11} />
              <span>{day}</span>
            </h2>

            {showLive && (activeJobs.length > 0 || failedJobs.length > 0) && (
              <div className="live-strip">
                {activeJobs.map((job) => {
                  const pct = Math.round(Math.max(0, Math.min(1, job.progress)) * 100);
                  const ratio = ratioFromParams(job);
                  return (
                    <div
                      key={job.id}
                      className="tile tile-generating"
                      style={{
                        width: `${Math.max(190, Math.min(420, Math.round(236 * ratio)))}px`,
                        height: "236px",
                      }}
                    >
                      <div className="wave-fill" style={{ height: `${Math.max(12, pct)}%` }}>
                        <div className="wave-sheet" aria-hidden="true" />
                      </div>
                      <GenerationProgressReadout
                        job={job}
                        fallbackLabel="Preparando…"
                        cancelLabel="Cancelar geração"
                        onCancel={onCancelJob}
                      />
                    </div>
                  );
                })}

                {failedJobs.map((job) => (
                  <div key={job.id} className="tile tile-error" style={{ height: "236px" }}>
                    <AlertCircle size={20} color="#fb8a7a" />
                    <div className="tile-error-msg">{job.error ?? "Falha na geração."}</div>
                    <div className="tile-error-actions">
                      <button
                        type="button"
                        className="retry-btn icon-only"
                        title="Tentar novamente"
                        aria-label="Tentar novamente"
                        onClick={() => onRetryJob(job.id)}
                      >
                        <RotateCcw size={13} />
                      </button>
                      {onDeleteJob && (
                        <button
                          type="button"
                          className="retry-btn icon-only danger"
                          title="Excluir tentativa"
                          aria-label="Excluir tentativa"
                          onClick={() => onDeleteJob(job.id)}
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {allAudioDay ? (
              <div className="audio-track-list">
                {dayItems.map((output) => {
                  const fmt = String(output.params?.format ?? output.fileName.split(".").pop() ?? "").toUpperCase();
                  const modelLabel = appsById[output.appId]?.family_label ?? appsById[output.appId]?.short_name ?? output.appId;
                  return (
                    <article
                      key={output.id}
                      className="audio-track-row surface"
                      onClick={() => onSelectOutput(output)}
                    >
                      <AudioCard
                        src={output.url}
                        title={output.prompt || output.fileName}
                        meta={[modelLabel, fmt].filter(Boolean).join(" · ")}
                        compact
                        actions={
                          <>
                            <button
                              type="button"
                              className={`hb-ic ${output.favorite ? "active" : ""}`}
                              title={output.favorite ? "Remover favorito" : "Favoritar"}
                              aria-label={output.favorite ? "Remover favorito" : "Favoritar"}
                              onClick={() => onToggleFavorite(output)}
                            >
                              <Heart size={13} fill={output.favorite ? "currentColor" : "none"} />
                            </button>
                            {onUseIn && audioRefTargetId && (
                              <button
                                type="button"
                                className="hb-ic"
                                title="Usar como referência em vídeo"
                                aria-label="Usar como referência em vídeo"
                                onClick={() => onUseIn(output, audioRefTargetId)}
                              >
                                <Send size={12} />
                              </button>
                            )}
                            <a
                              href={output.url}
                              download={output.fileName}
                              className="hb-ic"
                              title="Baixar áudio"
                              aria-label="Baixar áudio"
                            >
                              <Download size={12} />
                            </a>
                            {onDeleteOutput && (
                              <button
                                type="button"
                                className="hb-ic danger"
                                title="Excluir áudio"
                                aria-label="Excluir áudio"
                                onClick={() => onDeleteOutput(output)}
                              >
                                <Trash2 size={12} />
                              </button>
                            )}
                          </>
                        }
                      />
                    </article>
                  );
                })}
              </div>
            ) : (
            <div className="justified-stack">
              {rows.map((row, rowIdx) => (
                <div className="j-row" key={`${day}-${rowIdx}`} style={{ height: `${row.height}px` }}>
                  {row.items.map(({ item: output, width }) => {
                    const modelLabel = appsById[output.appId]?.family_label ?? appsById[output.appId]?.short_name ?? output.appId;
                    return (
                      <article
                        key={output.id}
                        className={`tile ${output.kind === "audio" ? "tile-audio" : ""}`}
                        style={{ width: `${Math.round(width)}px` }}
                        onClick={() => onSelectOutput(output)}
                      >
                        {output.kind === "image" && (
                          <img src={output.url} alt={output.prompt.slice(0, 80)} loading="lazy" />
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
                          <span className="hb-pill" title={modelLabel}>
                            <Hexagon size={13} />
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
                            {output.kind === "image" && onUseIn && (
                              <button
                                type="button"
                                className="hb-ic"
                                title="Usar como referência"
                                aria-label="Usar como referência"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onUseIn(output, output.appId);
                                }}
                              >
                                <Send size={12} />
                              </button>
                            )}
                            <a
                              className="hb-ic"
                              href={output.url}
                              download={output.fileName}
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
                                  onDeleteOutput(output);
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
            )}
          </section>
        );
      })}
    </div>
  );
}
