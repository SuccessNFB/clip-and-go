import React, { useCallback, useEffect, useRef, useState } from "react";
import { Play, Pause, Volume2, Volume1, VolumeX } from "lucide-react";
import "./video-player.css";

const formatTime = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const minutes = Math.floor(total / 60);
  const remainingSeconds = total % 60;
  return `${minutes}:${remainingSeconds.toString().padStart(2, "0")}`;
};

const clampPct = (v: number) => Math.min(100, Math.max(0, Number.isFinite(v) ? v : 0));

const SPEEDS = [0.5, 1, 1.5, 2] as const;

function pctFromClientX(el: HTMLElement, clientX: number): number {
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0) return 0;
  return clampPct(((clientX - rect.left) / rect.width) * 100);
}

/** Curseur maison : cliquable, glissable (pointer events, tactile inclus) et pilotable au clavier. */
function Slider({
  value,
  onChange,
  label,
  valueText,
  className,
}: {
  value: number;
  /** `final` vaut true au relâchement / clic clavier. */
  onChange: (pct: number, final: boolean) => void;
  label: string;
  valueText?: string;
  className?: string;
}) {
  const draggingRef = useRef(false);
  const pct = clampPct(value);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    draggingRef.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    onChange(pctFromClientX(e.currentTarget, e.clientX), false);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    e.preventDefault();
    onChange(pctFromClientX(e.currentTarget, e.clientX), false);
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    onChange(pctFromClientX(e.currentTarget, e.clientX), true);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 10 : 2;
    let next: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") next = pct + step;
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = pct - step;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = 100;
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    onChange(clampPct(next), true);
  };

  return (
    <div
      className={`vp-slider ${className || ""}`}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      aria-valuetext={valueText}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onKeyDown={handleKeyDown}
      onLostPointerCapture={() => {
        draggingRef.current = false;
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <span className="vp-slider-fill" style={{ width: `${pct}%` }} />
      <span className="vp-slider-thumb" style={{ left: `${pct}%` }} />
    </div>
  );
}

export interface VideoPlayerProps {
  src: string;
  poster?: string;
  className?: string;
  autoPlay?: boolean;
  loop?: boolean;
  /** Variante plus compacte (colonnes étroites, cartes). */
  compact?: boolean;
  onLoadedMetadata?: (duration: number) => void;
  /** Position de lecture en pourcentage (0–100), pour synchroniser la bande de montage. */
  onProgress?: (pct: number, currentTime: number, duration: number) => void;
  /** Demande de déplacement vers un pourcentage (0–100) ; chaque nouvelle demande change `id`. */
  seekRequest?: { pct: number; id: number } | null;
}

export function VideoPlayer({
  src,
  poster,
  className,
  autoPlay = false,
  loop = false,
  compact = false,
  onLoadedMetadata,
  onProgress,
  seekRequest,
}: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const scrubRef = useRef<number | null>(null);
  const lastVolumeRef = useRef(1);
  const onProgressRef = useRef(onProgress);
  const pendingSeekRef = useRef<number | null>(null);

  useEffect(() => {
    onProgressRef.current = onProgress;
  }, [onProgress]);

  const [isPlaying, setIsPlaying] = useState(false);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [progress, setProgress] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [showControls, setShowControls] = useState(false);
  const [focused, setFocused] = useState(false);
  const [touchUi, setTouchUi] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [waiting, setWaiting] = useState(false);
  const [failed, setFailed] = useState(false);

  // Changement de source : remise à zéro propre.
  useEffect(() => {
    scrubRef.current = null;
    pendingSeekRef.current = null;
    setIsPlaying(false);
    setProgress(0);
    setCurrentTime(0);
    setDuration(0);
    setWaiting(false);
    setFailed(false);
    onProgressRef.current?.(0, 0, 0);
  }, [src]);

  // Déplacement demandé par la bande de montage (ou tout contrôle externe).
  useEffect(() => {
    if (!seekRequest) return;
    const el = videoRef.current;
    const pct = clampPct(seekRequest.pct);
    scrubRef.current = null;
    setProgress(pct);
    if (!el) return;
    const d = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
    if (d <= 0) {
      pendingSeekRef.current = pct;
      return;
    }
    pendingSeekRef.current = null;
    const nextTime = Math.min(d, Math.max(0, (pct / 100) * d));
    setCurrentTime(nextTime);
    try {
      el.currentTime = nextTime;
    } catch {
      /* ignore */
    }
    onProgressRef.current?.(pct, nextTime, d);
  }, [seekRequest]);

  // Applique volume / mute / vitesse dès qu'ils changent (et au chargement des métadonnées).
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.volume = volume;
    el.muted = isMuted;
  }, [volume, isMuted]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.playbackRate = playbackSpeed;
  }, [playbackSpeed, src]);

  const togglePlay = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused || el.ended) {
      const p = el.play();
      if (p && typeof p.catch === "function") {
        p.catch(() => setIsPlaying(false));
      }
    } else {
      el.pause();
    }
  }, []);

  const toggleMute = useCallback(() => {
    const el = videoRef.current;
    const effectivelyMuted = isMuted || volume === 0;
    if (effectivelyMuted) {
      const restored = lastVolumeRef.current > 0.01 ? lastVolumeRef.current : 1;
      setVolume(restored);
      setIsMuted(false);
      if (el) {
        el.volume = restored;
        el.muted = false;
      }
    } else {
      if (volume > 0) lastVolumeRef.current = volume;
      setIsMuted(true);
      if (el) el.muted = true;
    }
  }, [isMuted, volume]);

  const handleVolumeChange = useCallback((pct: number) => {
    const next = clampPct(pct) / 100;
    if (next > 0) lastVolumeRef.current = next;
    setVolume(next);
    setIsMuted(next <= 0);
    const el = videoRef.current;
    if (el) {
      el.volume = next;
      el.muted = next <= 0;
    }
  }, []);

  const handleSeek = useCallback((pct: number) => {
    const el = videoRef.current;
    setProgress(pct);
    if (!el || !Number.isFinite(el.duration) || el.duration <= 0) return;
    const nextTime = Math.min(el.duration, Math.max(0, (pct / 100) * el.duration));
    setCurrentTime(nextTime);
    try {
      el.currentTime = nextTime;
    } catch {
      /* ignore */
    }
    onProgressRef.current?.(pct, nextTime, el.duration);
  }, []);

  const onSeekChange = useCallback(
    (pct: number, final: boolean) => {
      scrubRef.current = final ? null : pct;
      handleSeek(pct);
    },
    [handleSeek],
  );

  const setSpeed = useCallback((speed: number) => {
    setPlaybackSpeed(speed);
    const el = videoRef.current;
    if (el) el.playbackRate = speed;
  }, []);

  const handleTimeUpdate = () => {
    const el = videoRef.current;
    if (!el || scrubRef.current !== null) return;
    const d = el.duration;
    const safeDuration = Number.isFinite(d) && d > 0 ? d : 0;
    const p = safeDuration > 0 ? (el.currentTime / safeDuration) * 100 : 0;
    const safePct = clampPct(p);
    setProgress(safePct);
    setCurrentTime(el.currentTime);
    if (safeDuration > 0) setDuration(safeDuration);
    onProgressRef.current?.(safePct, el.currentTime, safeDuration);
  };

  const handleLoadedMetadata = () => {
    const el = videoRef.current;
    if (!el) return;
    const d = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
    setDuration(d);
    // Réapplique les réglages courants après (re)chargement de la source.
    el.playbackRate = playbackSpeed;
    el.volume = volume;
    el.muted = isMuted;
    setFailed(false);
    let pctNow = d > 0 ? clampPct((el.currentTime / d) * 100) : 0;
    if (pendingSeekRef.current != null && d > 0) {
      const wanted = pendingSeekRef.current;
      pendingSeekRef.current = null;
      const nextTime = Math.min(d, Math.max(0, (wanted / 100) * d));
      pctNow = wanted;
      setProgress(wanted);
      setCurrentTime(nextTime);
      try {
        el.currentTime = nextTime;
      } catch {
        /* ignore */
      }
    }
    onProgressRef.current?.(pctNow, el.currentTime, d);
    onLoadedMetadata?.(d);
  };

  const handleDurationChange = () => {
    const el = videoRef.current;
    if (!el) return;
    if (Number.isFinite(el.duration) && el.duration > 0) setDuration(el.duration);
  };

  const handleRootKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target && target.closest("button, a, input, [role='slider']")) return;
    const el = videoRef.current;
    if (!el) return;
    if (e.key === " " || e.key === "k" || e.key === "K") {
      e.preventDefault();
      togglePlay();
    } else if (e.key === "m" || e.key === "M") {
      e.preventDefault();
      toggleMute();
    } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      if (!Number.isFinite(el.duration) || el.duration <= 0) return;
      e.preventDefault();
      const delta = e.key === "ArrowRight" ? 5 : -5;
      el.currentTime = Math.min(el.duration, Math.max(0, el.currentTime + delta));
    }
  };

  const controlsVisible = showControls || focused || !isPlaying || touchUi;
  const mutedNow = isMuted || volume === 0;
  const VolumeIcon = mutedNow ? VolumeX : volume > 0.5 ? Volume2 : Volume1;
  const rootClass = ["vp-root", compact ? "vp-compact" : "", className || ""].filter(Boolean).join(" ");

  return (
    <div
      ref={rootRef}
      className={rootClass}
      tabIndex={0}
      role="region"
      aria-label="Lecteur vidéo"
      data-playing={isPlaying}
      onMouseEnter={() => setShowControls(true)}
      onMouseLeave={() => setShowControls(false)}
      onPointerDown={(e) => {
        if (e.pointerType === "touch") setTouchUi(true);
      }}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
      }}
      onKeyDown={handleRootKeyDown}
    >
      <video
        ref={videoRef}
        className="vp-video"
        src={src}
        poster={poster}
        playsInline
        preload="metadata"
        autoPlay={autoPlay}
        loop={loop}
        onClick={togglePlay}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => {
          setIsPlaying(false);
          setProgress(100);
          setCurrentTime((prev) => (duration > 0 ? duration : prev));
          setWaiting(false);
          onProgressRef.current?.(100, duration, duration);
        }}
        onTimeUpdate={handleTimeUpdate}
        onLoadedMetadata={handleLoadedMetadata}
        onDurationChange={handleDurationChange}
        onWaiting={() => setWaiting(true)}
        onPlaying={() => {
          setWaiting(false);
          setIsPlaying(true);
        }}
        onCanPlay={() => setWaiting(false)}
        onError={() => {
          setFailed(true);
          setWaiting(false);
          setIsPlaying(false);
        }}
      />

      {!isPlaying && !failed && (
        <button
          type="button"
          className="vp-center"
          data-visible={controlsVisible}
          onClick={(e) => {
            e.stopPropagation();
            togglePlay();
          }}
          aria-label="Lire la vidéo"
        >
          <Play className="vp-center-icon" aria-hidden="true" />
        </button>
      )}

      {waiting && isPlaying && (
        <div className="vp-buffering" aria-hidden="true">
          <span className="vp-spinner" />
        </div>
      )}

      {failed && (
        <div className="vp-error" role="alert">
          <span>Lecture impossible pour le moment.</span>
          <a href={src} target="_blank" rel="noreferrer" className="vp-error-link">
            Ouvrir la vidéo
          </a>
        </div>
      )}

      <div
        className="vp-controls"
        data-visible={controlsVisible && !failed}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="vp-row vp-row-seek">
          <span className="vp-time" aria-hidden="true">
            {formatTime(currentTime)}
          </span>
          <Slider
            value={progress}
            onChange={onSeekChange}
            label="Position de lecture"
            valueText={`${formatTime(currentTime)} sur ${formatTime(duration)}`}
            className="vp-seek"
          />
          <span className="vp-time" aria-hidden="true">
            {formatTime(duration)}
          </span>
        </div>

        <div className="vp-row vp-row-buttons">
          <div className="vp-group">
            <button
              type="button"
              className="vp-btn"
              onClick={togglePlay}
              aria-label={isPlaying ? "Mettre en pause" : "Lire la vidéo"}
              title={isPlaying ? "Pause" : "Lecture"}
            >
              {isPlaying ? <Pause className="vp-icon" aria-hidden="true" /> : <Play className="vp-icon" aria-hidden="true" />}
            </button>

            <button
              type="button"
              className="vp-btn"
              onClick={toggleMute}
              aria-label={mutedNow ? "Rétablir le son" : "Couper le son"}
              title={mutedNow ? "Rétablir le son" : "Couper le son"}
            >
              <VolumeIcon className="vp-icon" aria-hidden="true" />
            </button>

            <Slider
              value={mutedNow ? 0 : volume * 100}
              onChange={(pct) => handleVolumeChange(pct)}
              label="Volume"
              valueText={`${Math.round((mutedNow ? 0 : volume) * 100)} %`}
              className="vp-vol"
            />
          </div>

          <div className="vp-group vp-speeds" role="group" aria-label="Vitesse de lecture">
            {SPEEDS.map((speed) => (
              <button
                key={speed}
                type="button"
                className={`vp-speed${playbackSpeed === speed ? " is-active" : ""}`}
                onClick={() => setSpeed(speed)}
                aria-pressed={playbackSpeed === speed}
                aria-label={`Vitesse ${speed}×`}
                title={`Vitesse ${speed}×`}
              >
                {speed}x
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export default VideoPlayer;
