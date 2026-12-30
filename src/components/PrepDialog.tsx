import React, { useEffect, useState } from "react";
import { Check, FileText, Film } from "lucide-react";
import { usePresence } from "../lib/ui";
import { ClipioMascot } from "./ClipioMascot";

interface PrepFileState {
  key: string;
  name: string;
  kind: string;
  pct: number;
}

export interface PrepState {
  title: string;
  message: string;
  pct: number;
  files: PrepFileState[];
}

/** Modale de préparation : ouverture 250 ms, sortie 150 ms (0 ms en mouvement réduit). */
export function PrepDialog({ prep }: { prep: PrepState | null }) {
  const { mounted, closing, endExit } = usePresence(Boolean(prep), 150);
  const [shown, setShown] = useState<PrepState | null>(prep);

  useEffect(() => {
    if (prep) setShown(prep);
  }, [prep]);

  useEffect(() => {
    if (!mounted) setShown(null);
  }, [mounted]);

  if (!mounted || !shown) return null;

  return (
    <div
      className={`home-prep${closing ? " is-closing" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label="Préparation de la session"
      aria-hidden={closing || undefined}
      onAnimationEnd={closing ? endExit : undefined}
    >
      <div className="home-prep-card">
        <div className="home-prep-top">
          <ClipioMascot awake talking mood="working" />
          <div>
            <b>{shown.title}</b>
            <span>{shown.message}</span>
          </div>
          <span className="home-prep-pct">{Math.round(shown.pct)} %</span>
        </div>
        <div className="home-prep-bar" aria-hidden="true">
          <i style={{ width: `${Math.max(4, Math.min(100, shown.pct))}%` }} />
        </div>
        {shown.files.length > 0 && (
          <ul className="home-prep-files">
            {shown.files.map((f) => (
              <li key={f.key}>
                <span>
                  {f.kind === "video" ? <Film size={14} /> : <FileText size={14} />} {f.name}
                </span>
                <b>{f.pct >= 100 ? <Check size={14} /> : `${f.pct} %`}</b>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
