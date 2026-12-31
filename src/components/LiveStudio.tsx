import React, { useEffect, useMemo, useRef, useState } from "react";
import type { Project, ProjectLive } from "../shared/types";
import { engineShort } from "../shared/types";
import { VideoPlayer } from "./ui/video-player";
import { ClipioMascot } from "./ClipioMascot";
import { Clapperboard, Film, Loader2, Music2, Palette, Sparkles, Timer, Wand2 } from "lucide-react";

// Studio live : uniquement des faits réels poussés par le moteur de rendu (module live.ts).
// Aucune animation factice : ce qui s'affiche est la vraie transcription, le vrai copy écrit
// par Copyos, le vrai passage en cours de montage et les vrais clips publiés.

function fmtDur(sec: number): string {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function fmtClock(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  } catch {
    return "";
  }
}

const STAGE_LABEL: Record<string, string> = {
  candidate: "Repéré",
  copy: "Copy écrit",
  rendering: "En montage",
  rendered: "Monté",
  published: "Publié",
  error: "Échec",
};

export default function LiveStudio({
  project,
  live,
  previewIdx,
  onPick,
}: {
  project: Project;
  live: ProjectLive | null;
  previewIdx: number | null;
  onPick: (idx: number) => void;
}) {
  const clips = live?.clips || [];
  const activity = live?.activity || [];
  const pick = previewIdx != null ? clips.find((c) => c.idx === previewIdx) || null : null;
  const focusIdx = previewIdx ?? live?.editing?.clipIdx ?? null;
  const focusClip = focusIdx != null ? clips.find((c) => c.idx === focusIdx) || (live?.candidates || []).find((c) => c.idx === focusIdx) || null : null;
  const latestClipio = [...activity].reverse().find((e) => e.agent !== "copyos") || null;

  return (
    <div className="sl-grid">
      <div className="sl-main">
        <LivePreview project={project} live={live} picked={pick} />
        <LiveTimeline live={live} project={project} focusClip={focusClip} />
        <LiveClips live={live} focusIdx={focusIdx} previewIdx={previewIdx} onPick={onPick} />
      </div>
      <aside className="sl-side">
        <LiveFeed live={live} />
        <section className="sl-card sl-src">
          <h3>
            <Sparkles size={15} /> Source
          </h3>
          <p className="sl-src-title">{live?.source?.title || project.title}</p>
          <div className="sl-src-meta">
            {live?.source?.filename ? <span>{live.source.filename}</span> : null}
            {live?.source?.durationSec || project.durationSec ? (
              <span>{fmtDur(Number(live?.source?.durationSec || project.durationSec))}</span>
            ) : null}
            <span>{live?.source?.engine || engineShort(project.engine)}</span>
            <span>{live?.source?.style || project.style}</span>
            {live?.source?.da ? <span>DA {live.source.da}</span> : null}
            {live?.updatedAt ? <span>Mis à jour à {fmtClock(live.updatedAt)}</span> : null}
          </div>
        </section>
        {latestClipio ? (
          <div className="sess-narrator sl-narrator">
            <ClipioMascot awake talking={Boolean(live?.editing)} mood={live?.editing ? "working" : "thinking"} />
            <div className="sess-narrator-bubble">
              <b>Clipio</b>
              <p>{latestClipio.label}</p>
            </div>
          </div>
        ) : null}
      </aside>
    </div>
  );
}

function LivePreview({ project, live, picked }: { project: Project; live: ProjectLive | null; picked: ProjectLive["clips"] extends (infer T)[] | undefined ? T | null : never }) {
  const clips = live?.clips || [];
  const editing = live?.editing || null;
  const withVideo = clips.filter((c) => c.videoUrl);
  const shown = picked && picked.videoUrl ? picked : [...withVideo].sort((a, b) => Number(b.idx) - Number(a.idx))[0] || null;
  const rendering = clips.filter((c) => c.stage === "rendering");
  const phase = editing?.phase || project.stage || "Préparation du montage";
  const title = editing?.title || live?.source?.title || project.title;
  const hook = editing?.hook || (live?.transcript?.length ? live.transcript[0]?.text || "" : "");
  const brolls = editing?.brolls;
  const windows = editing?.brollWindows || [];
  return (
    <section className="sl-card sl-preview" aria-label="Aperçu du montage en direct">
      <header className="sl-card-head">
        <h3>
          <Clapperboard size={16} /> {shown ? `Clip ${Number(shown.idx) + 1} monté` : "Montage en direct"}
        </h3>
        <span className="sl-live-pill">
          <i /> {phase} · {Math.round(project.progress)} %
        </span>
      </header>

      <div className="sl-stage">
        {shown?.videoUrl ? (
          <VideoPlayer
            key={`${shown.idx}:${shown.videoUrl}`}
            src={shown.videoUrl}
            poster={shown.coverUrl || undefined}
            className="vp-session"
          />
        ) : (
          <div className="sl-slate">
            <span className="sl-slate-format">9:16 · 2160×3840</span>
            <span className="sl-slate-phase">
              <span className="sess-live-dot" /> {phase}
            </span>
            <h3>{title.length > 70 ? `${title.slice(0, 70)}…` : title}</h3>
            {hook ? <p className="sl-slate-hook">{hook.length > 130 ? `${hook.slice(0, 130)}…` : hook}</p> : null}
            <div className="sl-slate-chips">
              {editing?.clipIdx != null ? <span className="sl-chip sl-chip-hot">Clip #{Number(editing.clipIdx) + 1}</span> : null}
              {editing?.music ? (
                <span className="sl-chip">
                  <Music2 size={12} /> {editing.music}
                </span>
              ) : null}
              {editing?.cta ? <span className="sl-chip">CTA {editing.cta}</span> : null}
              {brolls ? <span className="sl-chip">{brolls} B-roll(s)</span> : null}
              {live?.source?.da ? (
                <span className="sl-chip">
                  <Palette size={12} /> DA {live.source.da}
                </span>
              ) : null}
              {rendering.length > 1 ? <span className="sl-chip sl-chip-muted">{rendering.length} clips en parallèle</span> : null}
            </div>
            <div className="sl-slate-bar" aria-hidden="true">
              <i style={{ width: `${Math.max(3, Math.min(100, project.progress))}%` }} />
            </div>
            {windows.length > 0 ? (
              <small className="sl-slate-note">
                B-rolls calés à {windows.map((w) => `+${Math.round(w.at)}s`).join(", ")}
              </small>
            ) : (
              <small className="sl-slate-note">{project.stage || "Le montage démarre dès que la transcription est prête."}</small>
            )}
          </div>
        )}
      </div>

      {shown?.videoUrl ? (
        <div className="sl-preview-meta">
          <b>{shown.title || `Clip ${Number(shown.idx) + 1}`}</b>
          {shown.hook ? <p>{shown.hook}</p> : null}
          <div className="sl-slate-chips">
            <span className="sl-chip sl-chip-ok">{STAGE_LABEL[shown.stage || ""] || "Monté"}</span>
            {shown.durationSec ? (
              <span className="sl-chip">
                <Timer size={12} /> {fmtDur(shown.durationSec)}
              </span>
            ) : null}
            {shown.music ? (
              <span className="sl-chip">
                <Music2 size={12} /> {shown.music}
              </span>
            ) : null}
            {shown.cta ? <span className="sl-chip">CTA {shown.cta}</span> : null}
            {shown.brolls ? <span className="sl-chip">{shown.brolls} B-roll(s)</span> : null}
            {editing?.clipIdx != null && picked ? (
              <span className="sl-chip sl-chip-muted">En cours : clip #{Number(editing.clipIdx) + 1}</span>
            ) : null}
          </div>
        </div>
      ) : null}

      {editing && shown?.videoUrl ? (
        <div className="sl-editing-strip">
          <span className="sl-chip sl-chip-hot">
            <Wand2 size={12} /> En cours : clip #{Number(editing.clipIdx ?? 0) + 1}
          </span>
          <b>{editing.title || "Montage"}</b>
          {editing.hook ? <small>{editing.hook}</small> : null}
        </div>
      ) : null}
    </section>
  );
}

function LiveTimeline({
  live,
  project,
  focusClip,
}: {
  live: ProjectLive | null;
  project: Project;
  focusClip: { startSec?: number; endSec?: number; title?: string; idx?: number } | null;
}) {
  const lines = useMemo(() => {
    const src = live?.transcript?.length ? live.transcript : project.transcript || [];
    return src
      .filter((u) => String(u.text || "").trim())
      .map((u) => ({ s: Number(u.s) || 0, e: Number(u.e) || 0, text: String(u.text).trim() }));
  }, [live?.transcript, project.transcript]);

  const start = Number(focusClip?.startSec) || 0;
  const end = Number(focusClip?.endSec) || 0;
  const hasWindow = end > start;
  const inWindow = (u: { s: number; e: number }) => hasWindow && u.e >= start && u.s <= end;
  const activeLine = lines.findIndex((u) => inWindow(u));
  const activeRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (activeLine >= 0) activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [activeLine, focusClip?.idx]);
  const total = Math.max(Number(live?.source?.durationSec) || 0, Number(project.durationSec) || 0, lines.length ? lines[lines.length - 1].e : 0, 1);
  const current = activeLine >= 0 ? lines[activeLine] : null;

  return (
    <section className="sl-card sl-timeline" aria-label="Transcription réelle et passage en cours">
      <header className="sl-card-head">
        <h3>
          <Wand2 size={16} /> Transcription réelle
        </h3>
        <small>
          {lines.length ? `${lines.length} phrase${lines.length > 1 ? "s" : ""} · ${fmtDur(total)}` : "en attente de Whisper"}
        </small>
      </header>

      {lines.length === 0 ? (
        <p className="sl-empty">
          {project.stage || "La transcription démarre dès que la source est téléchargée."} Les phrases s'afficheront ici dès que Whisper les aura produites.
        </p>
      ) : (
        <>
          <div className="sl-track" role="img" aria-label="Répartition réelle des phrases dans la vidéo">
            {lines.map((u, i) => (
              <i
                key={`${i}-${u.s}`}
                className={inWindow(u) ? "on" : ""}
                style={{ flexGrow: Math.max(0.25, u.e - u.s) }}
                title={`${fmtDur(u.s)} · ${u.text}`}
              />
            ))}
            {hasWindow ? (
              <span
                className="sl-track-window"
                style={{
                  left: `${Math.max(0, Math.min(100, (start / total) * 100))}%`,
                  width: `${Math.max(1, Math.min(100, ((end - start) / total) * 100))}%`,
                }}
                aria-hidden="true"
              />
            ) : null}
          </div>

          {current ? (
            <div className="sl-now">
              <span className="sl-chip sl-chip-hot">
                <i className="sess-live-dot" /> Passage en cours · {fmtDur(start)} → {fmtDur(end)}
                {focusClip?.title ? ` · ${String(focusClip.title).slice(0, 60)}` : ""}
              </span>
              <p>{current.text}</p>
            </div>
          ) : null}

          <ol className="sl-lines">
            {lines.map((u, i) => (
              <li key={`${i}-${u.s}-${u.text.slice(0, 12)}`} ref={i === activeLine ? activeRef : undefined} className={inWindow(u) ? "on" : i === activeLine ? "cur" : ""}>
                <time>{fmtDur(u.s)}</time>
                <span>{u.text}</span>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

function LiveClips({
  live,
  focusIdx,
  previewIdx,
  onPick,
}: {
  live: ProjectLive | null;
  focusIdx: number | null;
  previewIdx: number | null;
  onPick: (idx: number) => void;
}) {
  const clips = [...(live?.clips || [])].sort((a, b) => Number(a.idx) - Number(b.idx));
  const candidates = [...(live?.candidates || [])].sort((a, b) => Number(b.score) - Number(a.score)).slice(0, 5);
  const editingIdx = live?.editing?.clipIdx ?? null;
  const awaitCopy = clips.length === 0 && candidates.length > 0;
  return (
    <section className="sl-card sl-clips" aria-label="Clips en cours de fabrication">
      <header className="sl-card-head">
        <h3>
          <Film size={16} /> Clips {clips.length ? `(${clips.length})` : ""}
        </h3>
        <small>
          {clips.filter((c) => c.videoUrl).length} prêt(s) · {clips.filter((c) => c.stage === "rendering").length} en montage ·{" "}
          {clips.filter((c) => c.stage === "copy").length} en copy
        </small>
      </header>

      {clips.length === 0 ? (
        <p className="sl-empty">
          {awaitCopy
            ? "Clipio a repéré les moments : Copyos écrit les titres, accroches et légendes."
            : live?.transcript?.length
              ? "Clipio analyse la transcription et repère les meilleurs moments."
              : "Clipio attend la transcription pour repérer les moments forts."}
        </p>
      ) : (
        <ul className="sl-clip-list">
          {clips.map((c) => {
            const st = c.stage || "candidate";
            const hot = (editingIdx != null && c.idx === editingIdx) || (focusIdx != null && c.idx === focusIdx);
            const dur = c.durationSec ?? (c.endSec != null && c.startSec != null ? Number(c.endSec) - Number(c.startSec) : null);
            return (
              <li key={c.idx}>
                <button
                  type="button"
                  className={`sl-clip${hot ? " hot" : ""}${previewIdx === c.idx ? " sel" : ""}`}
                  onClick={() => c.idx != null && onPick(c.idx)}
                  disabled={!c.videoUrl && c.startSec == null}
                >
                  <span className={`sl-pill sl-pill-${st}`}>{STAGE_LABEL[st] || st}</span>
                  <span className="sl-clip-body">
                    <b>{c.title || `Clip ${Number(c.idx) + 1}`}</b>
                    {c.hook ? <small>{c.hook}</small> : null}
                    <span className="sl-clip-meta">
                      {dur != null && dur > 0 ? (
                        <span>
                          <Timer size={11} /> {fmtDur(dur)}
                        </span>
                      ) : null}
                      {c.score != null ? <span>Score {Math.round(Number(c.score))}</span> : null}
                      {c.music ? (
                        <span>
                          <Music2 size={11} /> {c.music}
                        </span>
                      ) : null}
                      {c.cta ? <span>CTA</span> : null}
                      {c.brolls ? <span>{c.brolls} B-roll(s)</span> : null}
                    </span>
                  </span>
                  {st === "rendering" ? <Loader2 size={15} className="spin sl-clip-spin" /> : null}
                  {c.videoUrl ? <span className="sl-clip-play">▶</span> : null}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {awaitCopy ? (
        <ol className="sl-cands">
          {candidates.map((c, i) => (
            <li key={`${c.idx}-${i}`}>
              <span>#{i + 1}</span>
              <div>
                <b>{c.title || "Moment fort"}</b>
                <small>
                  {fmtDur(Number(c.startSec) || 0)} → {fmtDur(Number(c.endSec) || 0)} · score {Math.round(Number(c.score) || 0)}
                  {c.reason ? ` · ${c.reason}` : ""}
                </small>
              </div>
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}

function LiveFeed({ live }: { live: ProjectLive | null }) {
  const [tab, setTab] = useState<"clipio" | "copyos">("clipio");
  const activity = live?.activity || [];
  const clipio = activity.filter((e) => e.agent !== "copyos");
  const copyos = activity.filter((e) => e.agent === "copyos");
  const list = (tab === "clipio" ? clipio : copyos).slice(-40).reverse();
  const lastCopy = [...(live?.clips || [])].reverse().find((c) => c.copyAgent === "copyos" || c.stage === "copy");
  return (
    <section className="sl-card sl-feed-card" aria-label="Activité réelle de Clipio et Copyos">
      <div className="sl-agents" role="tablist">
        <button type="button" role="tab" aria-selected={tab === "clipio"} className={tab === "clipio" ? "on" : ""} onClick={() => setTab("clipio")}>
          Clipio · montage <span>{clipio.length}</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === "copyos"} className={tab === "copyos" ? "on" : ""} onClick={() => setTab("copyos")}>
          Copyos · copy <span>{copyos.length}</span>
        </button>
      </div>

      {tab === "copyos" && lastCopy ? (
        <div className="sl-copy-last">
          <small>Dernier copy écrit par Copyos</small>
          <b>{lastCopy.title || `Clip ${Number(lastCopy.idx) + 1}`}</b>
          {lastCopy.hook ? <p>{lastCopy.hook}</p> : null}
          {lastCopy.hashtags && lastCopy.hashtags.length > 0 ? (
            <div className="sl-hashtags">
              {lastCopy.hashtags.slice(0, 5).map((h) => (
                <span key={h}>{h}</span>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {list.length === 0 ? (
        <p className="sl-feed-empty">
          {tab === "clipio"
            ? "Les actions réelles de Clipio (téléchargement, transcription, analyse, montage, publication) apparaissent ici dès qu'elles arrivent."
            : "Copyos écrit le copy dès que les moments sont choisis : titres, accroches, légendes et hashtags réels s'affichent ici."}
        </p>
      ) : (
        <ol className="sl-feed">
          {list.map((ev) => (
            <li key={ev.id} className={`sl-feed-item sl-feed-${ev.agent}`}>
              <i aria-hidden="true" />
              <div>
                <b>{ev.label}</b>
                {ev.detail ? <small>{ev.detail}</small> : null}
                <time>{fmtClock(ev.at)}</time>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
