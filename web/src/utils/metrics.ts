import { useEffect, useState } from "react";
import type { JobRecord } from "../types";

export function formatElapsedClock(ms: number): string {
  const safe = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function formatDurationCompact(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0s";
  const totalSec = ms / 1000;
  if (totalSec < 10) return `${totalSec.toFixed(1)}s`;
  if (totalSec < 60) return `${Math.round(totalSec)}s`;
  const whole = Math.round(totalSec);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  if (h > 0) return `${h}h${String(m).padStart(2, "0")}m`;
  return s > 0 ? `${m}m${String(s).padStart(2, "0")}s` : `${m}m`;
}

export function formatStepRate(avgStepMs: number | undefined): string | null {
  if (!avgStepMs || avgStepMs <= 0) return null;
  if (avgStepMs >= 1000) return `${(avgStepMs / 1000).toFixed(1)}s/passo`;
  return `${Math.round(avgStepMs)}ms/passo`;
}

export function useLiveNow(active: boolean, intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [active, intervalMs]);
  return now;
}

export function computeLiveElapsedMs(job: JobRecord, nowMs: number): number {
  const startIso = job.startedAt ?? job.createdAt;
  const startMs = Date.parse(startIso);
  if (!Number.isFinite(startMs)) return 0;
  const endMs = job.finishedAt ? Date.parse(job.finishedAt) : nowMs;
  return Math.max(0, (Number.isFinite(endMs) ? endMs : nowMs) - startMs);
}

export function deriveStageCaption(job: JobRecord, fallback = "Preparando…"): string {
  if (job.status === "queued") return "Na fila";
  if (job.metrics?.stageLabel) return job.metrics.stageLabel;
  if (job.message) {
    // Strip redundant step suffix when step count is already shown beside the clock
    return job.message.replace(/\s*·\s*\d+\/\d+$/, "").trim() || fallback;
  }
  return fallback;
}

export function computeLiveEtaMs(job: JobRecord, nowMs: number): number | null {
  const m = job.metrics;
  if (!m) return null;
  if (m.etaMs && m.etaMs > 0 && m.stageStartedAt) {
    // Gently count down between server updates so the ETA feels alive
    const refIso = m.stepStartedAt ?? m.stageStartedAt;
    const refMs = Date.parse(refIso);
    const drift = Number.isFinite(refMs) ? Math.max(0, nowMs - refMs) : 0;
    const adjusted = Math.max(1000, m.etaMs - Math.min(drift, m.etaMs - 1000));
    return adjusted;
  }
  if (m.historicalAvgMs && m.historicalAvgMs > 0) {
    const elapsed = computeLiveElapsedMs(job, nowMs);
    return Math.max(2000, m.historicalAvgMs - elapsed);
  }
  return null;
}

const STAGE_COLORS: Record<string, string> = {
  prepare: "#928374",
  upload: "#a89984",
  queue: "#7c6f64",
  load_model: "#d79921",
  load_clip: "#fabd2f",
  load_vae: "#fe8019",
  load_media: "#b16286",
  encode: "#83a598",
  cleanup: "#665c54",
  sample: "#a9c292",
  decode: "#8ec07c",
  deflicker: "#d3869b",
  compose: "#458588",
  save: "#689d6a",
  other: "#928374",
};

export function stageColor(stage: string): string {
  return STAGE_COLORS[stage] ?? "#928374";
}
