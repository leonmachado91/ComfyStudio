import { Pause, Play, Repeat, Volume2, VolumeX } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";

const waveformCache = new Map<string, Promise<number[]>>();
const AUDIO_PLAY_EVENT = "comfystudio:audio-play";

function fallbackBars(seedText: string, count: number): number[] {
  let h = 2166136261;
  for (let i = 0; i < seedText.length; i += 1) {
    h ^= seedText.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < count; i += 1) {
    h ^= i * 1597334677;
    h = Math.imul(h, 2246822507);
    const norm = ((h >>> 0) % 100) / 100;
    const envelope = Math.sin((i / Math.max(1, count - 1)) * Math.PI);
    bars.push(Math.round(14 + (norm * 54 + 10) * (0.4 + envelope * 0.6)));
  }
  return bars;
}

async function computeWaveform(src: string, bucketCount: number): Promise<number[]> {
  const key = `${src}::${bucketCount}`;
  const cached = waveformCache.get(key);
  if (cached) return cached;

  const task = (async () => {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) throw new Error("Web Audio indisponível");
    const res = await fetch(src);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const arrayBuffer = await res.arrayBuffer();
    const ctx = new AudioCtx();
    try {
      const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
      const channels = Math.max(1, audioBuffer.numberOfChannels);
      const totalSamples = audioBuffer.length;
      const samplesPerBucket = Math.max(1, Math.floor(totalSamples / bucketCount));
      const rawPeaks: number[] = new Array(bucketCount).fill(0);
      const channelData = Array.from({ length: channels }, (_, ch) => audioBuffer.getChannelData(ch));

      let maxPeak = 0;
      for (let b = 0; b < bucketCount; b += 1) {
        const start = b * samplesPerBucket;
        const end = Math.min(totalSamples, start + samplesPerBucket);
        const step = Math.max(1, Math.floor((end - start) / 120));
        let sumSq = 0;
        let peak = 0;
        let count = 0;
        for (let i = start; i < end; i += step) {
          let amp = 0;
          for (let ch = 0; ch < channels; ch += 1) {
            const v = Math.abs(channelData[ch][i] ?? 0);
            if (v > amp) amp = v;
          }
          sumSq += amp * amp;
          if (amp > peak) peak = amp;
          count += 1;
        }
        const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
        const blended = rms * 0.55 + peak * 0.45;
        rawPeaks[b] = blended;
        if (blended > maxPeak) maxPeak = blended;
      }

      const normBase = maxPeak > 0.0001 ? maxPeak : 1;
      return rawPeaks.map((p) => Math.max(8, Math.min(100, Math.round((p / normBase) * 94 + 6))));
    } finally {
      void ctx.close().catch(() => {});
    }
  })();

  waveformCache.set(key, task);
  task.catch(() => {
    waveformCache.delete(key);
  });
  return task;
}

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "00:00.0";
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  const whole = Math.floor(rem);
  const tenths = Math.floor((rem - whole) * 10);
  return `${String(mins).padStart(2, "0")}:${String(whole).padStart(2, "0")}.${tenths}`;
}

export function AudioCard({
  src,
  title,
  meta,
  large = false,
  compact = false,
  actions,
}: {
  src: string;
  title: string;
  meta?: string;
  large?: boolean;
  compact?: boolean;
  actions?: ReactNode;
}) {
  const playerId = useId();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const scrubbingRef = useRef(false);

  const barCount = large ? 96 : compact ? 64 : 36;
  const initialBars = useMemo(() => fallbackBars(title || src, barCount), [title, src, barCount]);
  const [bars, setBars] = useState<number[]>(initialBars);
  const [waveReady, setWaveReady] = useState(false);

  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [loop, setLoop] = useState(large);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);

  const progress = duration > 0 ? Math.min(1, Math.max(0, currentTime / duration)) : 0;

  useEffect(() => {
    setBars(initialBars);
    setWaveReady(false);
    let cancelled = false;
    computeWaveform(src, barCount)
      .then((peaks) => {
        if (!cancelled) {
          setBars(peaks);
          setWaveReady(true);
        }
      })
      .catch(() => {
        // Keep subtle fallback bars if decoding fails
      });
    return () => {
      cancelled = true;
    };
  }, [src, barCount, initialBars]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    const onTime = () => {
      if (!scrubbingRef.current) setCurrentTime(el.currentTime);
    };
    const onMeta = () => setDuration(Number.isFinite(el.duration) ? el.duration : 0);
    const onEnded = () => {
      if (!el.loop) {
        setPlaying(false);
        setCurrentTime(0);
      }
    };
    const onPause = () => setPlaying(false);
    const onPlay = () => setPlaying(true);

    el.addEventListener("timeupdate", onTime);
    el.addEventListener("loadedmetadata", onMeta);
    el.addEventListener("ended", onEnded);
    el.addEventListener("pause", onPause);
    el.addEventListener("play", onPlay);
    return () => {
      el.removeEventListener("timeupdate", onTime);
      el.removeEventListener("loadedmetadata", onMeta);
      el.removeEventListener("ended", onEnded);
      el.removeEventListener("pause", onPause);
      el.removeEventListener("play", onPlay);
    };
  }, [src]);

  useEffect(() => {
    const onOtherPlay = (ev: Event) => {
      const otherId = (ev as CustomEvent<string>).detail;
      if (otherId !== playerId) {
        audioRef.current?.pause();
      }
    };
    window.addEventListener(AUDIO_PLAY_EVENT, onOtherPlay);
    return () => window.removeEventListener(AUDIO_PLAY_EVENT, onOtherPlay);
  }, [playerId]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.loop = loop;
    el.muted = muted;
    el.volume = volume;
  }, [loop, muted, volume, src]);

  const toggle = useCallback(() => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      window.dispatchEvent(new CustomEvent(AUDIO_PLAY_EVENT, { detail: playerId }));
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, [playerId]);

  const seekRatio = useCallback((ratio: number) => {
    const el = audioRef.current;
    if (!el || !Number.isFinite(el.duration) || el.duration <= 0) return;
    const clamped = Math.max(0, Math.min(1, ratio));
    el.currentTime = clamped * el.duration;
    setCurrentTime(el.currentTime);
  }, []);

  const seekFromClientX = (el: HTMLElement, clientX: number) => {
    const rect = el.getBoundingClientRect();
    seekRatio((clientX - rect.left) / Math.max(1, rect.width));
  };

  if (compact) {
    return (
      <div className={`audio-track ${playing ? "is-playing" : ""}`}>
        <audio ref={audioRef} src={src} preload="metadata" />
        <button
          type="button"
          className={`audio-play-btn ${playing ? "active" : ""}`}
          onClick={(e) => {
            e.stopPropagation();
            toggle();
          }}
          aria-label={playing ? "Pausar áudio" : "Tocar áudio"}
        >
          {playing ? <Pause size={13} fill="currentColor" /> : <Play size={13} fill="currentColor" />}
        </button>

        <div className="audio-track-info">
          <span className="audio-title" title={title}>
            {title}
          </span>
          <span className="audio-track-sub">
            {meta ? <span>{meta}</span> : null}
            <span className="audio-dur">
              {playing || currentTime > 0
                ? `${formatSec(currentTime)} / ${formatSec(duration)}`
                : duration > 0
                  ? formatSec(duration)
                  : "SFX"}
            </span>
          </span>
        </div>

        <div
          className={`wave-bars compact ${waveReady ? "is-real" : ""}`}
          role="slider"
          tabIndex={0}
          aria-label="Posição do áudio"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => {
            e.stopPropagation();
            scrubbingRef.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            seekFromClientX(e.currentTarget, e.clientX);
          }}
          onPointerMove={(e) => {
            if (!scrubbingRef.current) return;
            e.stopPropagation();
            seekFromClientX(e.currentTarget, e.clientX);
          }}
          onPointerUp={(e) => {
            if (!scrubbingRef.current) return;
            scrubbingRef.current = false;
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") {
              e.preventDefault();
              seekRatio(progress - 0.05);
            } else if (e.key === "ArrowRight") {
              e.preventDefault();
              seekRatio(progress + 0.05);
            }
          }}
        >
          {bars.map((pct, i) => {
            const barPos = i / Math.max(1, bars.length - 1);
            const lit = barPos <= progress && progress > 0;
            return (
              <span
                key={i}
                className={`wave-bar ${lit ? "lit" : ""}`}
                style={{ height: `${pct}%` }}
              />
            );
          })}
        </div>

        {actions && (
          <div className="audio-track-actions" onClick={(e) => e.stopPropagation()}>
            {actions}
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      className={`audio-player ${large ? "large" : ""} ${playing ? "is-playing" : ""}`}
      onClick={(e) => e.stopPropagation()}
    >
      <audio ref={audioRef} src={src} preload="metadata" />
      <div
        className={`wave-bars ${waveReady ? "is-real" : ""}`}
        role="slider"
        tabIndex={0}
        aria-label="Progresso do áudio"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress * 100)}
        onPointerDown={(e) => {
          scrubbingRef.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          seekFromClientX(e.currentTarget, e.clientX);
        }}
        onPointerMove={(e) => {
          if (!scrubbingRef.current) return;
          seekFromClientX(e.currentTarget, e.clientX);
        }}
        onPointerUp={(e) => {
          if (!scrubbingRef.current) return;
          scrubbingRef.current = false;
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") {
            e.preventDefault();
            seekRatio(progress - 0.05);
          } else if (e.key === "ArrowRight") {
            e.preventDefault();
            seekRatio(progress + 0.05);
          }
        }}
      >
        {bars.map((pct, i) => {
          const barPos = i / Math.max(1, bars.length - 1);
          const lit = barPos <= progress && progress > 0;
          return (
            <span
              key={i}
              className={`wave-bar ${lit ? "lit" : ""}`}
              style={{ height: `${pct}%` }}
            />
          );
        })}
      </div>

      <div className="audio-controls">
        <button
          type="button"
          className={`audio-play-btn ${playing ? "active" : ""}`}
          onClick={toggle}
          aria-label={playing ? "Pausar áudio" : "Tocar áudio"}
        >
          {playing ? <Pause size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" />}
        </button>

        <div className="audio-meta">
          <span className="audio-title" title={title}>{title}</span>
          <span className="audio-dur">
            {duration > 0 ? `${formatSec(currentTime)} / ${formatSec(duration)}` : "SFX"}
          </span>
        </div>

        {large && (
          <div className="audio-extra-controls">
            <button
              type="button"
              className={`vp-btn ${loop ? "active" : ""}`}
              title={loop ? "Loop ativo" : "Ativar loop"}
              aria-label="Alternar loop"
              onClick={() => setLoop((v) => !v)}
            >
              <Repeat size={13} />
            </button>
            <button
              type="button"
              className={`vp-btn ${muted ? "active" : ""}`}
              title={muted ? "Ativar som" : "Silenciar"}
              aria-label="Alternar mudo"
              onClick={() => setMuted((v) => !v)}
            >
              {muted || volume === 0 ? <VolumeX size={13} /> : <Volume2 size={13} />}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              aria-label="Volume"
              className="audio-vol-slider"
              onChange={(e) => {
                const next = Number(e.target.value);
                setVolume(next);
                if (next > 0 && muted) setMuted(false);
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
