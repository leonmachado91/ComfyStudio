import { X } from "lucide-react";
import type { JobRecord } from "../types";
import {
  computeLiveElapsedMs,
  computeLiveEtaMs,
  deriveStageCaption,
  formatDurationCompact,
  formatElapsedClock,
  formatStepRate,
  useLiveNow,
} from "../utils/metrics";

interface GenerationProgressReadoutProps {
  job: JobRecord;
  fallbackLabel?: string;
  cancelLabel?: string;
  onCancel: (jobId: string) => void;
}

export function GenerationProgressReadout({
  job,
  fallbackLabel = "Preparando…",
  cancelLabel = "Cancelar geração",
  onCancel,
}: GenerationProgressReadoutProps) {
  const isActive = job.status === "running" || job.status === "queued";
  const now = useLiveNow(isActive, 1000);
  const pct = Math.round(Math.max(0, Math.min(1, job.progress)) * 100);
  const elapsedMs = computeLiveElapsedMs(job, now);
  const stageCaption = deriveStageCaption(job, fallbackLabel);
  const stepRate = formatStepRate(job.metrics?.avgStepMs);
  const etaMs = job.status === "running" ? computeLiveEtaMs(job, now) : null;
  const hasSteps = Boolean(job.step && job.totalSteps);

  return (
    <div className="gen-readout">
      <span className="gen-percent">{pct}%</span>
      <span className="gen-step">
        {hasSteps ? (
          <>
            <span>{job.step}/{job.totalSteps}</span>
            <span className="gen-dot">·</span>
          </>
        ) : null}
        <span className="gen-elapsed" title="Tempo decorrido">
          {formatElapsedClock(elapsedMs)}
        </span>
      </span>
      <span className="gen-stage" title={job.message ?? stageCaption}>
        {stageCaption}
        {hasSteps && stepRate ? ` · ${stepRate}` : ""}
      </span>
      {etaMs !== null && (
        <span className="gen-eta">
          {job.metrics?.etaBasis === "history" ? "est. " : "~"}
          {formatDurationCompact(etaMs)} rest.
        </span>
      )}
      <button
        type="button"
        className="gen-cancel"
        title={cancelLabel}
        aria-label={cancelLabel}
        onClick={() => onCancel(job.id)}
      >
        <X size={12} />
      </button>
    </div>
  );
}
