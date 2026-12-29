import { useMemo, useState, type CSSProperties } from "react";

interface VideoThumbProps {
  src: string;
  className?: string;
  style?: CSSProperties;
  hoverPlay?: boolean;
  autoPlay?: boolean;
  muted?: boolean;
  loop?: boolean;
  poster?: string;
  ariaLabel?: string;
}

function derivePosterUrl(src: string): string | undefined {
  if (!src) return undefined;
  const clean = src.split("#")[0].split("?")[0];
  if (/^\/api\/(outputs|uploads)\/[^/]+\/file$/.test(clean)) {
    return clean.replace(/\/file$/, "/poster");
  }
  return undefined;
}

/**
 * Standardized video preview: serves a cached real JPEG poster at rest
 * (never black, works across H.264/HEVC, zero idle decoders) and mounts a
 * muted looping video only when hovered (or when autoPlay is enabled).
 */
export function VideoThumb({
  src,
  className,
  style,
  hoverPlay = false,
  autoPlay = false,
  muted = true,
  loop = true,
  poster,
  ariaLabel,
}: VideoThumbProps) {
  const [hovered, setHovered] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const resolvedPoster = useMemo(() => poster ?? derivePosterUrl(src), [poster, src]);

  const showVideo = autoPlay || (hoverPlay && hovered) || !resolvedPoster || posterFailed;

  if (!showVideo && resolvedPoster) {
    return (
      <img
        src={resolvedPoster}
        alt={ariaLabel ?? ""}
        className={className}
        style={style}
        loading="lazy"
        draggable={false}
        onError={() => setPosterFailed(true)}
        onMouseEnter={hoverPlay ? () => setHovered(true) : undefined}
      />
    );
  }

  return (
    <video
      src={src}
      className={className}
      style={style}
      poster={resolvedPoster}
      autoPlay={autoPlay || (hoverPlay && hovered)}
      muted={muted}
      loop={loop}
      playsInline
      preload="metadata"
      aria-label={ariaLabel}
      onMouseLeave={hoverPlay && !autoPlay ? () => setHovered(false) : undefined}
    />
  );
}
