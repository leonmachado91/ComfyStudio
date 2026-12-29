import { CheckCircle2, AlertCircle, ListChecks, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { JobRecord, StudioApp } from "../types";
import {
  computeLiveElapsedMs,
  computeLiveEtaMs,
  deriveStageCaption,
  formatDurationCompact,
  formatElapsedClock,
  useLiveNow,
} from "../utils/metrics";

interface QueueDockProps {
  jobs: JobRecord[];
  appsById: Record<string, StudioApp>;
  onOpenJob: (job: JobRecord) => void;
  onCancelJob: (jobId: string) => void;
}

export function QueueDock({ jobs, appsById, onOpenJob, onCancelJob }: QueueDockProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [open]);

  const activeJobs = jobs.filter((j) => j.status === "running" || j.status === "queued");
  const recentJobs = jobs
    .filter((j) => j.status !== "running" && j.status !== "queued")
    .slice(0, 4);
  const now = useLiveNow(open && activeJobs.length > 0, 1000);

  return (
    <div className="queue-dock" ref={rootRef}>
      {open && (
        <div className="queue-popover surface" role="dialog" aria-label="Fila de gerações">
          <div className="pop-h">
            <span>Fila</span>
            <span className="l-val">{activeJobs.length}</span>
          </div>
          <div className="pop-scroll">
            {activeJobs.length === 0 && recentJobs.length === 0 && (
              <div className="queue-empty">Nenhuma geração em andamento.</div>
            )}

            {activeJobs.map((job) => {
              const appLabel = appsById[job.appId]?.short_name ?? job.appId;
              const pct = Math.round(Math.max(0, Math.min(1, job.progress)) * 100);
              const elapsed = formatElapsedClock(computeLiveElapsedMs(job, now));
              const etaMs = job.status === "running" ? computeLiveEtaMs(job, now) : null;
              const stage = deriveStageCaption(job, "Preparando…");
              return (
                <div
                  className="queue-row clickable"
                  key={job.id}
                  onClick={() => {
                    onOpenJob(job);
                    setOpen(false);
                  }}
                >
                  <div className="queue-meta">
                    <div className="queue-prompt">{job.prompt || "(sem prompt)"}</div>
                    <div className="queue-sub">
                      <span className="queue-app-tag">{appLabel}</span>
                      {" · "}
                      {job.status === "running"
                        ? `${pct}%${job.step && job.totalSteps ? ` · ${job.step}/${job.totalSteps}` : ""} · ${elapsed}${etaMs ? ` · ~${formatDurationCompact(etaMs)}` : ""}`
                        : "Na fila"}
                    </div>
                    {job.status === "running" && (
                      <div className="queue-stage-sub">{stage}</div>
                    )}
                  </div>
                  <button
                    type="button"
                    className="icon-chip"
                    title="Cancelar"
                    aria-label="Cancelar"
                    onClick={(e) => {
                      e.stopPropagation();
                      onCancelJob(job.id);
                    }}
                  >
                    <X size={13} />
                  </button>
                </div>
              );
            })}

            {recentJobs.length > 0 && (
              <>
                <div className="queue-section-label">Recentes</div>
                {recentJobs.map((job) => {
                  const appLabel = appsById[job.appId]?.short_name ?? job.appId;
                  return (
                    <div
                      className="queue-row clickable recent"
                      key={job.id}
                      onClick={() => {
                        onOpenJob(job);
                        setOpen(false);
                      }}
                    >
                      <div className="queue-meta">
                        <div className="queue-prompt">{job.prompt || "(sem prompt)"}</div>
                        <div className="queue-sub">
                          <span className="queue-app-tag">{appLabel}</span>
                          {" · "}
                          {job.status === "succeeded"
                            ? "Concluído"
                            : job.status === "failed"
                              ? "Erro"
                              : "Cancelado"}
                        </div>
                      </div>
                      <span className="queue-state-ic" aria-hidden="true">
                        {job.status === "succeeded" ? (
                          <CheckCircle2 size={14} color="var(--sage)" />
                        ) : job.status === "failed" ? (
                          <AlertCircle size={14} color="#fb8a7a" />
                        ) : (
                          <X size={13} color="var(--ink-muted)" />
                        )}
                      </span>
                    </div>
                  );
                })}
              </>
            )}
          </div>
        </div>
      )}

      <button
        type="button"
        className={`pill queue-trigger ${open || activeJobs.length > 0 ? "active" : ""} ${activeJobs.length > 0 ? "has-active" : ""}`}
        onClick={() => setOpen((v) => !v)}
        title="Fila de gerações"
        aria-label="Fila de gerações"
      >
        <ListChecks size={14} />
        <span className="pill-val">{activeJobs.length}</span>
      </button>
    </div>
  );
}
