import React from "react";
import { Check, FolderOpen, Layers, Loader2, Mic, Scissors, TriangleAlert, Zap } from "lucide-react";
import type { Clip, Project, ProjectAssembly } from "../shared/types";
import { engineShort } from "../shared/types";
import { ClipioMascot } from "./ClipioMascot";
import "./agent-workflow.css";

type StepState = "done" | "active" | "todo" | "error";

/**
 * Workflow de l'agent Clipio : les 5 étapes réelles (brief & rushs, transcription,
 * meilleurs moments, assemblage, rendu 1080×1920 & publication) avec leur état et leurs compteurs.
 */
export default function AgentWorkflow({
  project,
  clips = [],
  assembly = null,
  fileCount = 0,
  compact = false,
  className,
}: {
  project: Project | null;
  clips?: Clip[];
  assembly?: ProjectAssembly | null;
  /** Nombre de fichiers du projet (campagne) quand il est connu. */
  fileCount?: number;
  compact?: boolean;
  className?: string;
}) {
  const rendered = clips.filter((c) => c.videoUrl).length;
  const status = project?.status || (rendered > 0 ? "done" : "queued");
  const progress = Math.max(0, Math.min(100, Number(project?.progress ?? (status === "done" ? 100 : 0)) || 0));
  const done = status === "done";
  const failed = status === "error";

  let current = 0;
  if (status === "transcribing") current = 1;
  else if (status === "analyzing") current = 2;
  else if (status === "rendering") current = progress >= 94 ? 4 : 3;
  else if (done) current = 5;
  else if (failed) current = progress >= 55 ? 3 : progress >= 38 ? 2 : progress >= 12 ? 1 : 0;

  const stateFor = (i: number): StepState => {
    if (done) return "done";
    if (failed) return i < current ? "done" : i === current ? "error" : "todo";
    return i < current ? "done" : i === current ? "active" : "todo";
  };

  const inv = assembly?.inventory?.length || 0;
  const trans = assembly?.transcription;
  const pools = assembly?.pools;
  const poolLine =
    pools && (pools.brolls.length || pools.ctas.length || pools.musics.length)
      ? `${pools.brolls.length} B-roll${pools.brolls.length > 1 ? "s" : ""} · ${pools.ctas.length} CTA · ${pools.musics.length} musique${pools.musics.length > 1 ? "s" : ""}`
      : null;
  const plural = (n: number) => (n > 1 ? "s" : "");

  const steps = [
    {
      key: "brief",
      icon: FolderOpen,
      title: "Brief & rushs",
      sub: "Clipio lit le brief, les rushs et les consignes.",
      detail: inv
        ? `${inv} fichier${plural(inv)} analysé${plural(inv)}`
        : fileCount
          ? `${fileCount} fichier${plural(fileCount)} prêt${plural(fileCount)}`
          : project?.sourceType === "campaign"
            ? "Rushs + brief lus"
            : "Source vidéo prête",
    },
    {
      key: "transcribe",
      icon: Mic,
      title: "Transcription",
      sub: "Chaque parole est transcrite et horodatée.",
      detail: trans?.files
        ? `${trans.files} rush${plural(trans.files)} transcrit${plural(trans.files)}${trans.engine ? ` · ${trans.engine}` : ""}`
        : "Whisper local, mot à mot",
    },
    {
      key: "select",
      icon: Scissors,
      title: "Meilleurs moments",
      sub: "Clipio repère accroches, chiffres et punchlines.",
      detail: clips.length
        ? `${clips.length} clip${plural(clips.length)} retenu${plural(clips.length)}`
        : status === "analyzing"
          ? "Analyse des accroches…"
          : "Sélection par score",
    },
    {
      key: "assembly",
      icon: Layers,
      title: "Assemblage",
      sub: "Titres, sous-titres, B-rolls, CTA et musique.",
      detail: poolLine || (assembly?.hasManifest ? "Montage prêt" : "Préparation du montage"),
    },
    {
      key: "render",
      icon: Zap,
      title: "Rendu 1080×1920 & publication",
      sub: "Chaque clip sort en 1080×1920 dans la Bibliothèque.",
      detail: rendered
        ? `${rendered} clip${plural(rendered)} publié${plural(rendered)} · ${engineShort(project?.engine || "hyperframes")}`
        : status === "rendering"
          ? `Rendu en cours · ${Math.round(progress)} %`
          : "1080×1920 prêt à poster",
    },
  ];

  const doneCount = steps.filter((_, i) => stateFor(i) === "done").length;
  const railPct = done ? 100 : Math.round((doneCount / steps.length) * 100);
  const queued = status === "queued";
  const live = !done && !failed && !queued;
  const stateLabel = done
    ? "5/5 terminées"
    : failed
      ? `Étape ${Math.min(5, current + 1)} interrompue`
      : queued
        ? "En file d'attente"
        : `Étape ${Math.min(5, Math.max(1, current + 1))} / 5`;

  return (
    <section className={`wf${compact ? " wf-compact" : ""}${className ? ` ${className}` : ""}`} aria-label="Workflow de l'agent Clipio">
      <header className="wf-head">
        <div className="wf-title">
          <span className="wf-mascot" aria-hidden="true">
            <ClipioMascot
              size="compact"
              awake={live}
              talking={stateFor(current) === "active" && !queued}
              mood={done ? "done" : failed ? "thinking" : live ? "working" : "idle"}
            />
          </span>
          <div>
            <b>Workflow Clipio</b>
            <small>Comment l'agent procède, étape par étape</small>
          </div>
        </div>
        <span className={`wf-state ${done ? "ok" : failed ? "err" : queued ? "" : "live"}`}>
          {live && <Loader2 size={12} className="spin" />}
          {stateLabel}
        </span>
      </header>

      <div className="wf-rail" aria-hidden="true">
        <i style={{ width: `${railPct}%` }} />
      </div>

      <ol className="wf-steps">
        {steps.map((s, i) => {
          const st = stateFor(i);
          const Icon = s.icon;
          return (
            <li key={s.key} className={`wf-step wf-${st}`} aria-current={st === "active" ? "step" : undefined}>
              <div className="wf-step-top">
                <span className="wf-num">
                  {st === "done" ? <Check size={13} /> : st === "active" ? <Loader2 size={13} className="spin" /> : st === "error" ? <TriangleAlert size={12} /> : i + 1}
                </span>
                <span className="wf-ic">
                  <Icon size={15} />
                </span>
                <span className="wf-step-tag">
                  {st === "done" ? "Fait" : st === "active" ? (queued ? "En attente" : "En cours") : st === "error" ? "Stop" : "À venir"}
                </span>
              </div>
              <b>{s.title}</b>
              {!compact && <p>{s.sub}</p>}
              <span className="wf-detail">{s.detail}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
