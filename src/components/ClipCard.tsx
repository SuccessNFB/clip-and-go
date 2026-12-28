import React, { useState } from "react";
import type { ClipWithProject } from "../shared/types";
import { Icon, PlatformTag, ScoreBadge, formatDuration } from "../lib/ui";

export default function ClipCard({
  clip,
  onOpen,
  onSchedule,
}: {
  clip: ClipWithProject;
  onOpen: (clip: ClipWithProject) => void;
  onSchedule?: (clip: ClipWithProject) => void;
}) {
  const [hover, setHover] = useState(false);

  return (
    <article className="clip-card">
      <div
        className="clip-thumb"
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        onClick={() => onOpen(clip)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onOpen(clip);
          }
        }}
        aria-label={`Ouvrir le clip ${clip.title}`}
      >
        {clip.videoUrl ? (
          <video
            className="clip-video"
            src={hover ? `${clip.videoUrl}` : undefined}
            poster={clip.coverUrl || undefined}
            muted
            playsInline
            loop
            preload="none"
            autoPlay={hover}
            onMouseEnter={(e) => {
              const v = e.currentTarget;
              if (!v.src) v.src = clip.videoUrl || "";
              v.play().catch(() => undefined);
            }}
          />
        ) : (
          <div className="clip-thumb-fallback">
            <Icon name="film" size={30} />
          </div>
        )}
        <div className="clip-shade" />
        <div className="clip-badges">
          <ScoreBadge score={clip.score} small />
          <PlatformTag platform={clip.projectPlatform || "tiktok"} />
        </div>
        <div className="clip-play">
          <Icon name="play" size={22} />
        </div>
        {clip.durationSec ? <span className="clip-dur">{formatDuration(clip.durationSec)}</span> : null}
      </div>
      <div className="clip-body">
        <h3 className="clip-title" onClick={() => onOpen(clip)}>
          {clip.title}
        </h3>
        {clip.hook && <p className="clip-hook">« {clip.hook} »</p>}
        {clip.projectTitle && <span className="clip-project">{clip.projectTitle}</span>}
        <div className="clip-actions">
          <button className="btn btn-soft btn-xs" onClick={() => onOpen(clip)}>
            <Icon name="edit" size={14} /> Ouvrir
          </button>
          {clip.videoUrl && (
            <a className="btn btn-ghost btn-xs" href={clip.videoUrl} download target="_blank" rel="noreferrer">
              <Icon name="download" size={14} /> MP4
            </a>
          )}
          {onSchedule && (
            <button className="btn btn-outline btn-xs" onClick={() => onSchedule(clip)}>
              <Icon name="calendar" size={14} /> Publier
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
