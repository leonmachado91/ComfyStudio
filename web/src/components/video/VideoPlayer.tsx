import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Repeat,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { CompareOverlay } from "../CompareOverlay";

interface VideoPlayerProps {
  src: string;
  fps?: number;
  autoPlay?: boolean;
  loop?: boolean;
  actions?: ReactNode;
  compareBeforeSrc?: string;
  compareOpen?: boolean;
  aspectRatio?: string;
  onCaptureFrame?: (blob: Blob, label: string) => Promise<void>;
}

const RATES = [0.5, 1, 1.5, 2] as const;

function formatTimecode(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "00:00.00";
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  const whole = Math.floor(rem);
  const cs = Math.floor((rem - whole) * 100);
  return `${String(mins).padStart(2, "0")}:${String(whole).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

export function VideoPlayer({
  src,
  fps = 24,
  autoPlay = false,
  loop: initialLoop = true,
  actions,
  compareBeforeSrc,
  compareOpen = false,
  aspectRatio,
  onCaptureFrame,
}: VideoPlayerProps) {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const beforeVideoRef = useRef<HTMLVideoElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const playedElRef = useRef<HTMLDivElement | null>(null);
  const playheadElRef = useRef<HTMLDivElement | null>(null);
  const tcElRef = useRef<HTMLSpanElement | null>(null);
  const framesElRef = useRef<HTMLSpanElement | null>(null);
  const hoverTipRef = useRef<HTMLSpanElement | null>(null);

  const scrubbingRef = useRef(false);
  const resumeAfterScrubRef = useRef(false);
  const hideTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const durationRef = useRef(0);
  const currentTimeRef = useRef(0);
  const pendingSeekRef = useRef<number | null>(null);
  const seekFallbackTimerRef = useRef<number | null>(null);

  const [playing, setPlaying] = useState(false);
  const [splitPos, setSplitPos] = useState(50);
  const [duration, setDuration] = useState(0);
  const [bufferedPct, setBufferedPct] = useState(0);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [loop, setLoop] = useState(initialLoop);
  const [rateIdx, setRateIdx] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [captureMenuOpen, setCaptureMenuOpen] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [capturedToast, setCapturedToast] = useState<string | null>(null);
  const [naturalAspect, setNaturalAspect] = useState<string | undefined>(undefined);

  const rate = RATES[rateIdx];
  const showCompare = Boolean(compareOpen && compareBeforeSrc);

  // Direct DOM timeline update avoids React re-renders during 60fps playback & scrubbing
  const paintTimeline = useCallback(
    (timeSec: number) => {
      const dur = durationRef.current;
      const pct = dur > 0 ? Math.min(100, Math.max(0, (timeSec / dur) * 100)) : 0;
      const totalFrames = Math.max(1, Math.round(dur * fps));
      const frame = Math.min(totalFrames, Math.max(0, Math.round(timeSec * fps)));
      if (playedElRef.current) playedElRef.current.style.width = `${pct}%`;
      if (playheadElRef.current) playheadElRef.current.style.left = `${pct}%`;
      if (tcElRef.current) tcElRef.current.textContent = formatTimecode(timeSec);
      if (framesElRef.current) {
        framesElRef.current.textContent = `f ${String(frame).padStart(3, "0")}/${String(totalFrames).padStart(3, "0")}`;
      }
      if (trackRef.current) {
        trackRef.current.setAttribute("aria-valuenow", String(Number(timeSec.toFixed(2))));
      }
      currentTimeRef.current = timeSec;
    },
    [fps],
  );

  // Coalesced hardware-friendly seek: never pile up seeks while the decoder is busy
  const flushSeek = useCallback(() => {
    const v = videoRef.current;
    const bv = beforeVideoRef.current;
    const target = pendingSeekRef.current;
    if (!v || target === null) return;
    if (v.seeking) return;
    pendingSeekRef.current = null;
    if (seekFallbackTimerRef.current) {
      window.clearTimeout(seekFallbackTimerRef.current);
      seekFallbackTimerRef.current = null;
    }
    try {
      v.currentTime = target;
    } catch {
      // ignore if media not seekable yet
    }
    if (bv && !bv.seeking) {
      try {
        bv.currentTime = target;
      } catch {
        // ignore compare sync errors
      }
    }
  }, []);

  const requestSeek = useCallback(
    (targetSec: number) => {
      const v = videoRef.current;
      const dur = durationRef.current || (v && Number.isFinite(v.duration) ? v.duration : 0);
      if (!v || dur <= 0) return;
      const clamped = Math.max(0, Math.min(dur, targetSec));
      paintTimeline(clamped);
      pendingSeekRef.current = clamped;
      if (!v.seeking) {
        flushSeek();
      } else if (!seekFallbackTimerRef.current) {
        // Safety fallback in case a codec swallows seeked during rapid drags
        seekFallbackTimerRef.current = window.setTimeout(() => {
          seekFallbackTimerRef.current = null;
          flushSeek();
        }, 90);
      }
    },
    [flushSeek, paintTimeline],
  );

  const bumpControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    if (isFullscreen && playing && !captureMenuOpen) {
      hideTimerRef.current = window.setTimeout(() => {
        setControlsVisible(false);
      }, 1500);
    }
  }, [isFullscreen, playing, captureMenuOpen]);

  useEffect(() => {
    if (!isFullscreen || !playing || captureMenuOpen) {
      setControlsVisible(true);
      if (hideTimerRef.current) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      return;
    }
    bumpControls();
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, [isFullscreen, playing, captureMenuOpen, bumpControls]);

  useEffect(() => {
    durationRef.current = 0;
    currentTimeRef.current = 0;
    pendingSeekRef.current = null;
    setDuration(0);
    setBufferedPct(0);
    setPlaying(false);
    setCaptureMenuOpen(false);
    setNaturalAspect(undefined);
    paintTimeline(0);
  }, [src, paintTimeline]);

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (seekFallbackTimerRef.current) window.clearTimeout(seekFallbackTimerRef.current);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const onFs = () => {
      setIsFullscreen(document.fullscreenElement === shellRef.current);
    };
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  // Smooth 60fps timeline readout loop while playing
  useEffect(() => {
    if (!playing) {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      return;
    }
    const tick = () => {
      const v = videoRef.current;
      if (v && !scrubbingRef.current) {
        paintTimeline(v.currentTime);
        const bv = beforeVideoRef.current;
        if (bv && !bv.seeking && Math.abs(bv.currentTime - v.currentTime) > 0.08) {
          bv.currentTime = v.currentTime;
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [playing, paintTimeline]);

  useEffect(() => {
    const v = videoRef.current;
    const bv = beforeVideoRef.current;
    if (!v) return;
    v.playbackRate = rate;
    if (bv) bv.playbackRate = rate;
  }, [rate, src, showCompare]);

  useEffect(() => {
    const v = videoRef.current;
    const bv = beforeVideoRef.current;
    if (!v) return;
    v.loop = loop;
    if (bv) bv.loop = loop;
  }, [loop, src, showCompare]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = muted;
    v.volume = volume;
  }, [muted, volume, src]);

  useEffect(() => {
    if (!showCompare) return;
    const v = videoRef.current;
    const bv = beforeVideoRef.current;
    if (!v || !bv) return;
    bv.currentTime = v.currentTime;
    bv.playbackRate = rate;
    bv.loop = loop;
    if (!v.paused && !v.ended) {
      void bv.play().catch(() => {});
    } else {
      bv.pause();
    }
  }, [showCompare, compareBeforeSrc, rate, loop]);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    const bv = beforeVideoRef.current;
    if (!v) return;
    if (v.paused || v.ended) {
      if (v.ended) {
        v.currentTime = 0;
        if (bv) bv.currentTime = 0;
      } else if (bv) {
        bv.currentTime = v.currentTime;
      }
      void v.play().catch(() => {
        // Autoplay or decoding may defer until user gesture
      });
      if (bv) void bv.play().catch(() => {});
    } else {
      v.pause();
      bv?.pause();
    }
  }, []);

  const stepFrames = useCallback(
    (delta: number) => {
      const v = videoRef.current;
      if (!v) return;
      v.pause();
      beforeVideoRef.current?.pause();
      requestSeek(currentTimeRef.current + delta / fps);
    },
    [fps, requestSeek],
  );

  const handleFullscreen = useCallback(() => {
    const el = shellRef.current;
    if (!el) return;
    if (document.fullscreenElement === el) {
      void document.exitFullscreen();
    } else {
      void el.requestFullscreen?.();
    }
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === " ") {
        e.preventDefault();
        togglePlay();
      } else if (e.key.toLowerCase() === "m") {
        setMuted((m) => !m);
      } else if (e.key.toLowerCase() === "f") {
        e.preventDefault();
        handleFullscreen();
      } else if (e.key === "Escape") {
        setCaptureMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleFullscreen, togglePlay]);

  const seekFromClientX = useCallback(
    (clientX: number) => {
      const track = trackRef.current;
      const dur = durationRef.current;
      if (!track || dur <= 0) return;
      const rect = track.getBoundingClientRect();
      const pct = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      requestSeek(pct * dur);
    },
    [requestSeek],
  );

  const updateHoverTip = useCallback((clientX: number | null) => {
    const tip = hoverTipRef.current;
    const track = trackRef.current;
    const dur = durationRef.current;
    if (!tip || !track || clientX === null || dur <= 0) {
      if (tip) tip.style.opacity = "0";
      return;
    }
    const rect = track.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    tip.style.left = `${pct * 100}%`;
    tip.textContent = formatTimecode(pct * dur);
    tip.style.opacity = "1";
  }, []);

  const captureAt = useCallback(
    async (mode: "first" | "current" | "last") => {
      const mainVideo = videoRef.current;
      if (!mainVideo || !onCaptureFrame || capturing) return;
      setCaptureMenuOpen(false);
      setCapturing(true);
      try {
        let sourceEl: HTMLVideoElement = mainVideo;
        let tempVideo: HTMLVideoElement | null = null;
        if (mode !== "current") {
          tempVideo = document.createElement("video");
          tempVideo.src = src;
          tempVideo.muted = true;
          tempVideo.playsInline = true;
          tempVideo.preload = "auto";
          await new Promise<void>((resolve, reject) => {
            tempVideo!.addEventListener("loadedmetadata", () => resolve(), { once: true });
            tempVideo!.addEventListener("error", () => reject(new Error("Falha ao ler vídeo.")), { once: true });
          });
          const target = mode === "first" ? 0 : Math.max(0, (tempVideo.duration || 0) - 0.04);
          await new Promise<void>((resolve) => {
            tempVideo!.addEventListener("seeked", () => resolve(), { once: true });
            tempVideo!.currentTime = target;
          });
          sourceEl = tempVideo;
        }
        const w = sourceEl.videoWidth || mainVideo.videoWidth;
        const h = sourceEl.videoHeight || mainVideo.videoHeight;
        if (!w || !h) throw new Error("Dimensões do vídeo indisponíveis.");
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas indisponível.");
        ctx.drawImage(sourceEl, 0, 0, w, h);
        if (tempVideo) {
          tempVideo.src = "";
          tempVideo.load();
        }
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
        if (!blob) throw new Error("Falha ao codificar frame.");
        const label =
          mode === "first"
            ? "primeiro"
            : mode === "last"
              ? "último"
              : `${formatTimecode(currentTimeRef.current)}`;
        await onCaptureFrame(blob, label);
        setCapturedToast(
          mode === "first" ? "1º frame salvo" : mode === "last" ? "Último frame salvo" : "Frame salvo",
        );
        window.setTimeout(() => setCapturedToast(null), 2200);
      } catch {
        setCapturedToast("Erro ao salvar");
        window.setTimeout(() => setCapturedToast(null), 2200);
      } finally {
        setCapturing(false);
      }
    },
    [capturing, onCaptureFrame, src],
  );

  const effectiveAspect = naturalAspect ?? aspectRatio;
  const totalFramesInit = Math.max(1, Math.round(duration * fps));

  return (
    <div
      ref={shellRef}
      className={`vp-shell ${isFullscreen ? "is-fullscreen" : ""} ${controlsVisible ? "ui-shown" : "ui-hidden"}`}
      onClick={(e) => e.stopPropagation()}
      onMouseMove={bumpControls}
      onPointerDown={bumpControls}
    >
      <div className="vp-stage" onClick={togglePlay}>
        <div
          className="vp-frame"
          style={effectiveAspect && !isFullscreen ? { aspectRatio: effectiveAspect } : undefined}
        >
          <video
            key={src}
            ref={videoRef}
            src={src}
            className="vp-video"
            playsInline
            autoPlay={autoPlay}
            loop={loop}
            preload="auto"
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              if (Number.isFinite(v.duration)) {
                durationRef.current = v.duration;
                setDuration(v.duration);
              }
              if (v.videoWidth > 0 && v.videoHeight > 0) {
                setNaturalAspect(`${v.videoWidth} / ${v.videoHeight}`);
              }
              v.playbackRate = rate;
              v.muted = muted;
              v.volume = volume;
              paintTimeline(v.currentTime);
            }}
            onSeeked={() => {
              if (pendingSeekRef.current !== null) {
                flushSeek();
              } else if (videoRef.current && !scrubbingRef.current) {
                paintTimeline(videoRef.current.currentTime);
              }
            }}
            onTimeUpdate={(e) => {
              if (!scrubbingRef.current && !playing) {
                paintTimeline(e.currentTarget.currentTime);
              }
            }}
            onProgress={(e) => {
              const v = e.currentTarget;
              if (v.buffered.length > 0 && v.duration > 0) {
                const end = v.buffered.end(v.buffered.length - 1);
                setBufferedPct(Math.min(100, (end / v.duration) * 100));
              }
            }}
            onPlay={() => {
              setPlaying(true);
              const bv = beforeVideoRef.current;
              const v = videoRef.current;
              if (bv && v) {
                bv.currentTime = v.currentTime;
                void bv.play().catch(() => {});
              }
            }}
            onPause={() => {
              setPlaying(false);
              beforeVideoRef.current?.pause();
            }}
            onEnded={() => {
              if (!loop) {
                setPlaying(false);
                beforeVideoRef.current?.pause();
              }
            }}
          />

          {showCompare && compareBeforeSrc && (
            <CompareOverlay splitPos={splitPos} onSplitChange={setSplitPos}>
              <video
                key={compareBeforeSrc}
                ref={beforeVideoRef}
                src={compareBeforeSrc}
                className="compare-fill-media"
                muted
                playsInline
                loop={loop}
                preload="auto"
              />
            </CompareOverlay>
          )}
        </div>
      </div>

      {capturedToast && (
        <div className="vp-toast surface" role="status">
          <Check size={13} />
          <span>{capturedToast}</span>
        </div>
      )}

      <div className="vp-console" role="group" aria-label="Controles de vídeo e timeline">
        <div
          ref={trackRef}
          className="vp-timeline"
          role="slider"
          tabIndex={0}
          aria-label="Linha do tempo"
          aria-valuemin={0}
          aria-valuemax={Number(duration.toFixed(2))}
          aria-valuenow={0}
          onPointerDown={(e) => {
            e.preventDefault();
            scrubbingRef.current = true;
            const v = videoRef.current;
            if (v && !v.paused) {
              resumeAfterScrubRef.current = true;
              v.pause();
              beforeVideoRef.current?.pause();
            } else {
              resumeAfterScrubRef.current = false;
            }
            e.currentTarget.setPointerCapture(e.pointerId);
            seekFromClientX(e.clientX);
            updateHoverTip(e.clientX);
          }}
          onPointerMove={(e) => {
            updateHoverTip(e.clientX);
            if (scrubbingRef.current) seekFromClientX(e.clientX);
          }}
          onPointerUp={(e) => {
            if (scrubbingRef.current) {
              scrubbingRef.current = false;
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                e.currentTarget.releasePointerCapture(e.pointerId);
              }
              if (resumeAfterScrubRef.current) {
                resumeAfterScrubRef.current = false;
                void videoRef.current?.play().catch(() => {});
                void beforeVideoRef.current?.play().catch(() => {});
              }
            }
          }}
          onPointerCancel={() => {
            scrubbingRef.current = false;
            resumeAfterScrubRef.current = false;
          }}
          onPointerLeave={() => {
            updateHoverTip(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") {
              e.preventDefault();
              stepFrames(-1);
            } else if (e.key === "ArrowRight") {
              e.preventDefault();
              stepFrames(1);
            }
          }}
        >
          <div className="vp-track">
            <div className="vp-buffered" style={{ width: `${bufferedPct}%` }} />
            <div ref={playedElRef} className="vp-played" style={{ width: "0%" }} />
          </div>
          <div ref={playheadElRef} className="vp-playhead" style={{ left: "0%" }} />
          <span ref={hoverTipRef} className="vp-hover-tip" style={{ opacity: 0 }}>
            00:00.00
          </span>
        </div>

        <div className="vp-controls">
          <div className="vp-grp vp-left">
            <div className="vp-readout">
              <span ref={tcElRef} className="vp-tc">00:00.00</span>
              <span className="vp-sep">/</span>
              <span className="vp-tc dim">{formatTimecode(duration)}</span>
              <span ref={framesElRef} className="vp-frames">
                f 000/{String(totalFramesInit).padStart(3, "0")}
              </span>
            </div>
          </div>

          <div className="vp-grp vp-center">
            <button
              type="button"
              className="vp-btn"
              title="Início"
              aria-label="Ir para o início"
              onClick={() => requestSeek(0)}
            >
              <SkipBack size={14} />
            </button>
            <button
              type="button"
              className="vp-btn"
              title="Frame anterior"
              aria-label="Frame anterior"
              onClick={() => stepFrames(-1)}
            >
              <ChevronLeft size={15} />
            </button>
            <button
              type="button"
              className="vp-btn vp-play"
              title={playing ? "Pausar (Espaço)" : "Reproduzir (Espaço)"}
              aria-label={playing ? "Pausar" : "Reproduzir"}
              onClick={togglePlay}
            >
              {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
            </button>
            <button
              type="button"
              className="vp-btn"
              title="Próximo frame"
              aria-label="Próximo frame"
              onClick={() => stepFrames(1)}
            >
              <ChevronRight size={15} />
            </button>
            <button
              type="button"
              className="vp-btn"
              title="Fim"
              aria-label="Ir para o fim"
              onClick={() => requestSeek(durationRef.current)}
            >
              <SkipForward size={14} />
            </button>
          </div>

          <div className="vp-grp vp-right">
            {onCaptureFrame && (
              <div className="vp-capture-wrap">
                {captureMenuOpen && (
                  <div className="vp-capture-menu surface" role="menu" aria-label="Capturar frame">
                    <button type="button" className="pop-row" onClick={() => void captureAt("first")}>
                      <span>Primeiro frame</span>
                    </button>
                    <button type="button" className="pop-row" onClick={() => void captureAt("current")}>
                      <span>Frame atual</span>
                    </button>
                    <button type="button" className="pop-row" onClick={() => void captureAt("last")}>
                      <span>Último frame</span>
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  className={`vp-btn ${captureMenuOpen ? "active" : ""}`}
                  title="Salvar frame na galeria"
                  aria-label="Capturar frame"
                  disabled={capturing}
                  onClick={() => setCaptureMenuOpen((v) => !v)}
                >
                  <Camera size={14} />
                </button>
              </div>
            )}
            <button
              type="button"
              className={`vp-btn vp-rate ${rate !== 1 ? "active" : ""}`}
              title="Velocidade de reprodução"
              aria-label="Alterar velocidade de reprodução"
              onClick={() => setRateIdx((i) => (i + 1) % RATES.length)}
            >
              {rate}×
            </button>
            <button
              type="button"
              className={`vp-btn ${loop ? "active" : ""}`}
              title={loop ? "Loop ligado" : "Loop desligado"}
              aria-label="Alternar loop"
              onClick={() => setLoop((l) => !l)}
            >
              <Repeat size={13} />
            </button>
            <div className="vp-vol">
              <button
                type="button"
                className={`vp-btn ${muted ? "muted" : ""}`}
                title={muted ? "Ativar som (M)" : "Silenciar (M)"}
                aria-label={muted ? "Ativar som" : "Silenciar"}
                onClick={() => setMuted((m) => !m)}
              >
                {muted || volume === 0 ? <VolumeX size={14} /> : <Volume2 size={14} />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                aria-label="Volume"
                className="vp-vol-slider"
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setVolume(v);
                  if (v > 0 && muted) setMuted(false);
                }}
              />
            </div>
            {actions}
            <button
              type="button"
              className={`vp-btn ${isFullscreen ? "active" : ""}`}
              title={isFullscreen ? "Sair da tela cheia (F)" : "Tela cheia (F)"}
              aria-label={isFullscreen ? "Sair da tela cheia" : "Tela cheia"}
              onClick={handleFullscreen}
            >
              {isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
