import React, { useRef, useState } from "react";
import type { ClipWithProject } from "../shared/types";
import { Icon, PlatformTag, formatDuration } from "../lib/ui";

export default function ClipCard({
  clip,
  onOpen,
}: {
  clip: ClipWithProject;
  onOpen: (clip: ClipWithProject) => void;
}) {
  const [hover, setHover] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  function startPreview() {
    setHover(true);
    const v = videoRef.current;
    if (v && clip.videoUrl) {
      if (!v.src) v.src = clip.videoUrl;
      v.play().catch(() => undefined);
    }
  }

  function stopPreview() {
    setHover(false);
    const v = videoRef.current;
    if (v) v.pause();
  }

  return (
    <article className="ax-clip">
      <button
        type="button"
        className="ax-clip-poster"
        onClick={() => onOpen(clip)}
        onMouseEnter={startPreview}
        onMouseLeave={stopPreview}
        onFocus={startPreview}
        onBlur={stopPreview}
        aria-label={`Ouvrir le clip : ${clip.title}`}
      >
        {clip.videoUrl ? (
          <video
            ref={videoRef}
            className="ax-clip-video"
            poster={clip.coverUrl || undefined}
            muted
            playsInline
            loop
            preload="none"
            autoPlay={hover}
          />
        ) : (
          <span className="ax-clip-fallback">
            <Icon name="clips" size={34} />
          </span>
        )}
        <span className="ax-clip-shade" aria-hidden="true" />
        <span className="ax-clip-top">
          <span className={`ax-clip-score ${clip.score >= 85 ? "is-hot" : clip.score >= 70 ? "is-good" : ""}`}>
            <Icon name="bolt" size={12} /> {clip.score}
          </span>
          <PlatformTag platform={clip.projectPlatform || "tiktok"} />
        </span>
        <span className="ax-clip-play" aria-hidden="true">
          <Icon name="play" size={22} />
        </span>
        {clip.durationSec ? (
          <span className="ax-clip-dur">{formatDuration(clip.durationSec)}</span>
        ) : null}
      </button>

      <div className="ax-clip-body">
        <h3 className="ax-clip-title">
          <button type="button" onClick={() => onOpen(clip)}>
            {clip.title}
          </button>
        </h3>
        {clip.hook ? <p className="ax-clip-hook">« {clip.hook} »</p> : null}
        <div className="ax-clip-foot">
          <span className="ax-clip-source" title={clip.projectTitle || "Projet sans nom"}>
            {clip.projectTitle || "Projet sans nom"}
          </span>
          <div className="ax-clip-actions">
            <button
              type="button"
              className="ax-icon-btn"
              onClick={() => onOpen(clip)}
              title="Ouvrir pour modifier le texte"
              aria-label={`Ouvrir et modifier : ${clip.title}`}
            >
              <Icon name="edit" size={15} />
            </button>
            {clip.videoUrl ? (
              <a
                className="ax-icon-btn"
                href={clip.videoUrl}
                download
                target="_blank"
                rel="noreferrer"
                title="Télécharger le MP4"
                aria-label={`Télécharger le MP4 : ${clip.title}`}
              >
                <Icon name="download" size={15} />
              </a>
            ) : null}
          </div>
        </div>
      </div>
    </article>
  );
}
