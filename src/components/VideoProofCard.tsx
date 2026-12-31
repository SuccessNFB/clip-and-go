import { ExternalLink, PlayCircle } from "lucide-react";
import type { BrandVideo } from "../shared/types";

/**
 * Preuve de lecture de la vidéo source : miniature, titre, auteur et sujet compris.
 * Affichée dans la conversation Clipio dès qu'une vidéo (lien) a été récupérée.
 */
export function VideoProofCard({ video, compact = false }: { video?: BrandVideo | null; compact?: boolean }) {
  if (!video || (!video.title && !video.thumbnailUrl && !video.authorName)) return null;
  const subject = video.subject || "";
  return (
    <a
      className={`video-proof${compact ? " is-compact" : ""}`}
      href={video.url}
      target="_blank"
      rel="noreferrer"
      title="Ouvrir la vidéo source"
    >
      <span className="video-proof-thumb">
        <span className="video-proof-thumb-fallback" aria-hidden="true">
          <PlayCircle size={22} />
        </span>
        {video.thumbnailUrl ? (
          <img
            src={video.thumbnailUrl}
            alt={video.title || "Miniature de la vidéo source"}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={(e) => {
              e.currentTarget.style.display = "none";
            }}
          />
        ) : null}
      </span>
      <span className="video-proof-body">
        <span className="video-proof-kicker">Vidéo récupérée{subject ? ` · ${subject}` : ""}</span>
        <b>{video.title || "Vidéo source"}</b>
        <small>
          {video.authorName ? `${video.authorName} · ` : ""}
          {video.provider || "source"} · analysée
          <ExternalLink size={11} />
        </small>
      </span>
    </a>
  );
}

export default VideoProofCard;
