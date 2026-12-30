import React, { useMemo, useRef } from "react";
import { Captions, Clapperboard, Film, Layers, Megaphone, Music2, Type } from "lucide-react";
import type { Clip, ClipAssembly } from "../shared/types";
import { engineShort } from "../shared/types";
import { capitalizeCopy } from "../lib/copyText";
import "./clip-timeline.css";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Durée façon table de montage : « 8,4 s » sous 10 s, « 0:51 » au-delà. */
function clock(sec: number): string {
  const s = Math.max(0, Number(sec) || 0);
  if (s < 10) return `${s.toFixed(1).replace(".", ",")} s`;
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
}

function shortName(name: string | null | undefined, max = 24): string | null {
  if (!name) return null;
  const base = String(name).replace(/\.[a-z0-9]{2,5}$/i, "").replace(/[_-]+/g, " ").trim();
  if (!base) return null;
  return base.length > max ? `${base.slice(0, max - 1)}…` : base;
}

/** Découpage de secours quand l'assemblage du projet n'est pas encore chargé. */
function fallbackAssembly(clip: Clip): ClipAssembly {
  const spoken = Math.max(1, (clip.endSec || 0) - (clip.startSec || 0));
  const published = clip.durationSec && clip.durationSec > 0 ? clip.durationSec : spoken;
  const ctaSec = published > spoken + 0.5 ? round2(Math.min(15, published - spoken)) : 0;
  const baseSec = round2(Math.max(1, published - ctaSec));
  return {
    idx: clip.idx,
    baseSec,
    ctaSec,
    totalSec: round2(published),
    ctaName: null,
    musicName: null,
    brolls: [],
    titleSec: round2(Math.max(1.2, Math.min(baseSec, Math.max(1.2, Math.min(baseSec - 0.5, Math.min(3.6, Math.max(1.9, baseSec * 0.34)))) + 0.4))),
    quote: clip.quote || "",
  };
}

export default function ClipTimeline({
  clip,
  assembly,
  loading = false,
  compact = false,
  className,
  playhead,
  onSeek,
}: {
  clip: Clip;
  assembly?: ClipAssembly | null;
  /** true tant que l'assemblage du projet n'a pas répondu : squelettes au lieu de fausses mentions vides. */
  loading?: boolean;
  compact?: boolean;
  className?: string;
  /** Position de lecture réelle de la vidéo (0 à 1). Omis quand aucune vidéo n'est lisible. */
  playhead?: number | null;
  /** Déplacement demandé depuis la bande de montage (fraction 0 à 1). */
  onSeek?: (fraction: number) => void;
}) {
  const lanesRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const pending = Boolean(loading && !assembly);
  const data = useMemo(() => assembly || fallbackAssembly(clip), [assembly, clip]);
  const total = Math.max(0.5, data.totalSec || 0.5);
  const base = Math.max(0.2, Math.min(total, data.baseSec || total));
  const pct = (sec: number) => Math.max(0, Math.min(100, (sec / total) * 100));
  const basePct = pct(base);
  const titlePct = Math.min(basePct, Math.max(4, pct(Math.min(data.titleSec, base))));
  const hasCta = data.ctaSec > 0.05;
  const brolls = data.brolls || [];
  const quote = data.quote || clip.quote || clip.hook || "";
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const cleanTitle = capitalizeCopy(shortName(clip.title, 22) || "Titre");
  const cleanCta = shortName(data.ctaName) || "CTA";
  const cleanMusic = shortName(data.musicName, 28);
  const clamp01 = (n: number) => Math.max(0, Math.min(1, Number.isFinite(n) ? n : 0));
  const headFrac = playhead == null ? null : clamp01(playhead);

  const fractionFromClientX = (clientX: number): number | null => {
    const el = lanesRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return null;
    return clamp01((clientX - rect.left) / rect.width);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!onSeek) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const frac = fractionFromClientX(e.clientX);
    if (frac == null) return;
    draggingRef.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    onSeek(frac);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || !onSeek) return;
    const frac = fractionFromClientX(e.clientX);
    if (frac != null) onSeek(frac);
  };

  const endDrag = () => {
    draggingRef.current = false;
  };

  return (
    <section className={`tl${compact ? " tl-compact" : ""}${className ? ` ${className}` : ""}`} aria-label="Bande de montage du clip">
      <header className="tl-head">
        <div className="tl-title">
          <span className="tl-badge" aria-hidden="true">
            <Layers size={15} />
          </span>
          <div>
            <b>Bande de montage</b>
            <small>{onSeek ? "Clique ou glisse pour te déplacer dans la vidéo" : `Montage du clip ${clip.idx + 1}`}</small>
          </div>
        </div>
        <div className="tl-chips">
          <span className="tl-chip tl-chip-time">
            {headFrac != null ? `${clock(headFrac * total)} / ${clock(total)}` : clock(total)}
          </span>
          {clip.width && clip.height ? (
            <span className="tl-chip">
              {clip.width}×{clip.height}
            </span>
          ) : null}
          {clip.renderEngine ? <span className="tl-chip">{engineShort(clip.renderEngine)}</span> : null}
        </div>
      </header>

      <div className="tl-canvas">
        <div className="tl-ruler-row" aria-hidden="true">
          <span className="tl-label-spacer" />
          <div className="tl-ruler">
            {ticks.map((f) => (
              <span key={f} className="tl-tick" style={{ left: `${f * 100}%` }}>
                {clock(total * f)}
              </span>
            ))}
          </div>
        </div>

        <div className="tl-body">
          <div className="tl-labels">
            <span className="tl-lane-label">
              <i className="tl-dot tl-dot-rush" /> Rush
            </span>
            <span className="tl-lane-label">
              <i className="tl-dot tl-dot-title" /> Titre
            </span>
            <span className="tl-lane-label">
              <i className="tl-dot tl-dot-broll" /> B-roll
            </span>
            <span className="tl-lane-label">
              <i className="tl-dot tl-dot-cta" /> CTA
            </span>
            <span className="tl-lane-label">
              <i className="tl-dot tl-dot-music" /> Musique
            </span>
            <span className="tl-lane-label">
              <i className="tl-dot tl-dot-subs" /> Sous-titres
            </span>
          </div>

          <div
            ref={lanesRef}
            className={`tl-lanes${onSeek ? " tl-interactive" : ""}`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onLostPointerCapture={endDrag}
          >
            {/* Rush (passage parlé) */}
            <div className="tl-lane">
              {pending ? (
                <div className="tl-skel tl-skel-rush" style={{ left: 0, width: `${basePct}%` }} />
              ) : (
                <>
                  <div className="tl-block tl-rush" style={{ left: 0, width: `${basePct}%` }} title={`Rush source : extrait ${clock(clip.startSec)} → ${clock(clip.endSec)}`}>
                    <Film size={12} />
                    <span>Rush · {clock(base)}</span>
                  </div>
                  {hasCta && (
                    <div className="tl-block tl-cta-end" style={{ left: `${basePct}%`, width: `${100 - basePct}%` }} title="Fin du rush, début du CTA">
                      <span>Fin</span>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Titre cinétique */}
            <div className="tl-lane">
              {pending ? (
                <div className="tl-skel tl-skel-title" style={{ left: 0, width: `${titlePct}%` }} />
              ) : (
                <div className="tl-block tl-title-block" style={{ left: 0, width: `${titlePct}%` }} title={`Titre et accroche affichés ${clock(Math.min(data.titleSec, base))} : « ${cleanTitle} »`}>
                  <Type size={12} />
                  <span>Titre · {cleanTitle}</span>
                </div>
              )}
            </div>

            {/* B-rolls */}
            <div className="tl-lane">
              {pending ? (
                <>
                  <div className="tl-skel tl-skel-broll" style={{ left: "18%", width: "6%" }} />
                  <div className="tl-skel tl-skel-broll" style={{ left: "62%", width: "5%" }} />
                </>
              ) : brolls.length ? (
                brolls.map((b, i) => {
                  const left = pct(b.start);
                  const width = Math.max(2.5, pct(Math.max(0.6, b.end - b.start)));
                  const name = shortName(b.name, 18) || `B-roll ${i + 1}`;
                  return (
                    <div
                      key={`${b.start}-${i}`}
                      className="tl-block tl-broll"
                      style={{ left: `${left}%`, width: `${width}%` }}
                      title={`${name} · ${clock(b.start)} → ${clock(b.end)}`}
                    >
                      <Clapperboard size={12} />
                      <span>{name}</span>
                    </div>
                  );
                })
              ) : (
                <div className="tl-empty">Aucun B-roll sur ce clip</div>
              )}
            </div>

            {/* CTA final */}
            <div className="tl-lane">
              {pending ? (
                <div className="tl-skel tl-skel-cta" style={{ left: "78%", width: "22%" }} />
              ) : hasCta ? (
                <div
                  className="tl-block tl-cta"
                  style={{ left: `${basePct}%`, width: `${100 - basePct}%` }}
                  title={`${cleanCta} · ${clock(base)} → ${clock(total)}`}
                >
                  <Megaphone size={12} />
                  <span>{cleanCta}</span>
                </div>
              ) : (
                <div className="tl-empty">Pas de CTA sur ce clip</div>
              )}
            </div>

            {/* Musique */}
            <div className="tl-lane">
              {pending ? (
                <div className="tl-skel tl-skel-music" style={{ left: 0, width: "100%" }} />
              ) : (
                <div
                  className={`tl-block tl-music ${data.musicName ? "" : "tl-voix"}`}
                  style={{ left: 0, width: "100%" }}
                  title={data.musicName ? `Musique : ${data.musicName}` : "Voix seule, sans musique"}
                >
                  <Music2 size={12} />
                  <span>{cleanMusic || "Voix seule"}</span>
                  <i className="tl-wave" aria-hidden="true">
                    {Array.from({ length: 28 }).map((_, i) => (
                      <em key={i} style={{ height: `${4 + ((i * 7 + 3) % 11)}px` }} />
                    ))}
                  </i>
                </div>
              )}
            </div>

            {/* Sous-titres */}
            <div className="tl-lane">
              {pending ? (
                <div className="tl-skel tl-skel-subs" style={{ left: 0, width: `${basePct}%` }} />
              ) : (
                <div
                  className="tl-block tl-subs"
                  style={{ left: 0, width: `${basePct}%` }}
                  title={quote ? `Sous-titres mot à mot : « ${capitalizeCopy(quote)} »` : "Sous-titres mot à mot"}
                >
                  <Captions size={12} />
                  <span>Sous-titres mot à mot</span>
                </div>
              )}
            </div>

            {headFrac != null && (
              <div className="tl-playhead" style={{ left: `${headFrac * 100}%` }} aria-hidden="true">
                <i />
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
