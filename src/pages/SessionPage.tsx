import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { Spinner, usePresence, useToast } from "../lib/ui";
import type { CampaignDetail, Clip, Project, ProjectAssembly, StyleId } from "../shared/types";
import { ACTIVE_CLIP_STATUSES, PLATFORMS, STYLES, engineShort } from "../shared/types";
import { VideoPlayer } from "../components/ui/video-player";
import { ClipioMascot } from "../components/ClipioMascot";
import { ClipioCompanion } from "../components/ClipioCompanion";
import AgentWorkflow from "../components/AgentWorkflow";
import ClipioPanel from "../components/ClipioPanel";
import { capitalizeCopy } from "../lib/copyText";
import { estimateDuration, formatEta } from "../lib/eta";
import "../components/clip-workspace.css";
import {
  AlertTriangle,
  Check,
  Clapperboard,
  Copy,
  Download,
  Hourglass,
  Loader2,
  Palette,
  RefreshCw,
  Send,
  Sparkles,
  Timer,
} from "lucide-react";

// ---------------------------------------------------------------------------
// Étapes & messages de Clipio
// ---------------------------------------------------------------------------

const STAGES = [
  { key: "prep", label: "Brief & préparation", hint: "Clipio lit le brief et inspecte les rushs." },
  { key: "transcribe", label: "Transcription", hint: "Chaque parole est transcrite et calée sur la table de montage." },
  { key: "select", label: "Meilleurs moments", hint: "Clipio repère les accroches et les passages les plus forts." },
  { key: "render", label: "Montage 4K", hint: "Habillage, sous-titres et rendu 2160×3840." },
];

const CLIPIO_MSGS: Record<number, string[]> = {
  0: [
    "Je lis le brief et je prépare ta vidéo…",
    "J'inspecte les rushs et les consignes du projet.",
    "Je mets tout en place sur la table de montage.",
  ],
  1: [
    "Je transcris chaque parole, mot à mot…",
    "Whisper écoute la vidéo et cale les sous-titres.",
    "Chaque phrase est posée au centième de seconde près.",
  ],
  2: [
    "Je repère les accroches, les chiffres et les punchlines…",
    "Je compare les moments forts et je garde les meilleurs.",
    "Les meilleurs moments partent au montage.",
  ],
  3: [
    "J'habille tes clips en 4K (2160×3840)…",
    "Titres animés, sous-titres et montage : c'est parti.",
    "Chaque image est rendue puis publiée dans ta bibliothèque.",
  ],
};

function stageFromProject(p: Project | null): number {
  if (!p) return 0;
  if (p.status === "transcribing") return 1;
  if (p.status === "analyzing") return 2;
  if (p.status === "rendering") return 3;
  if (p.status === "done") return 4;
  if (p.status === "error") {
    if (p.progress >= 55) return 3;
    if (p.progress >= 38) return 2;
    if (p.progress >= 12) return 1;
    return 0;
  }
  return 0;
}

function formatDur(sec: number): string {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function formatRetryDate(ms: number): string {
  try {
    return new Date(ms).toLocaleString("fr-FR", {
      day: "numeric",
      month: "long",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Europe/Paris",
    });
  } catch {
    return new Date(ms).toLocaleString("fr-FR");
  }
}

function errMessage(e: unknown): string {
  return e instanceof ApiError ? e.message : (e as Error)?.message || "Une erreur est survenue.";
}

// ---------------------------------------------------------------------------
// Animations des étapes
// ---------------------------------------------------------------------------

function StageBriefAnim({ project }: { project: Project }) {
  return (
    <div className="sess-anim sess-anim-brief">
      <div className="sess-brief-files">
        {[0, 1, 2].map((i) => (
          <div key={i} className={`sess-brief-file sess-brief-file-${i}`}>
            <span className="sess-brief-file-icon">{i === 0 ? <Clapperboard size={18} /> : <Sparkles size={16} />}</span>
            <span>
              <b>{i === 0 ? project.title : i === 1 ? "Brief du projet" : "Consignes Clipio"}</b>
              <small>{i === 0 ? "Lecture des rushs…" : i === 1 ? "Analyse des consignes…" : "Préparation du plan"}</small>
            </span>
          </div>
        ))}
      </div>
      <div className="sess-brief-wave" aria-hidden="true">
        {Array.from({ length: 40 }).map((_, i) => (
          <i key={i} style={{ animationDelay: `${(i % 10) * 0.09}s`, height: `${10 + ((i * 13) % 38)}px` }} />
        ))}
      </div>
      <div className="sess-anim-caption">
        <span className="sess-live-dot" /> {project.stage || "Préparation de la source"}
      </div>
    </div>
  );
}

function StageTranscribeAnim({ project }: { project: Project }) {
  const transcriptLines = (project.transcript || [])
    .map((u) => String(u.text || "").trim())
    .filter(Boolean)
    .slice(0, 6);
  return (
    <div className="sess-anim sess-anim-transcribe">
      <div className="sess-table">
        <div className="sess-ruler" aria-hidden="true">
          {Array.from({ length: 12 }).map((_, i) => (
            <span key={i}>{i * 5}s</span>
          ))}
        </div>
        <div className="sess-tracks">
          <div className="sess-track">
            <span className="sess-track-label">Vidéo</span>
            <div className="sess-video-blocks">
              <i style={{ flex: 2 }} />
              <i style={{ flex: 1, opacity: 0.65 }} />
              <i style={{ flex: 1.4 }} />
              <i style={{ flex: 0.8, opacity: 0.65 }} />
              <i style={{ flex: 1.6 }} />
            </div>
          </div>
          <div className="sess-track">
            <span className="sess-track-label">Audio</span>
            <div className="sess-wave">
              {Array.from({ length: 56 }).map((_, i) => (
                <i key={i} style={{ animationDelay: `${(i % 9) * 0.08}s`, height: `${14 + ((i * 7) % 28)}px` }} />
              ))}
            </div>
          </div>
          <div className="sess-track sess-track-subs">
            <span className="sess-track-label">Sous-titres</span>
            <div className="sess-subs">
              {transcriptLines.length > 0
                ? transcriptLines.map((line, i) => (
                    <span key={`${i}-${line.slice(0, 16)}`} style={{ animationDelay: `${i * 1.15}s` }}>
                      {line.length > 48 ? `${line.slice(0, 47)}…` : line}
                    </span>
                  ))
                : [0, 1, 2].map((i) => (
                    <span
                      key={`skeleton-${i}`}
                      className="sess-sub-skeleton"
                      style={{ animationDelay: `${i * 1.15}s`, width: `${34 + i * 8}%` }}
                      aria-hidden="true"
                    />
                  ))}
            </div>
          </div>
          <div className="sess-playhead" aria-hidden="true">
            <i />
          </div>
        </div>
      </div>
      <div className="sess-anim-caption">
        <span className="sess-live-dot" /> Whisper local · {project.stage || "transcription en cours"} · {Math.round(project.progress)} %
      </div>
    </div>
  );
}

function StageSelectAnim({ project, clips }: { project: Project; clips: Clip[] }) {
  const ranked = useMemo(
    () =>
      [...clips]
        .sort((a, b) => b.score - a.score)
        .slice(0, 5)
        .map((c, i) => ({
          key: c.id,
          rank: i + 1,
          title: c.title || `Moment fort #${i + 1}`,
          quote: c.quote || c.hook || "Passage repéré dans la transcription.",
          score: Math.round(c.score || 0),
          dur: (c.endSec || 0) - (c.startSec || 0),
        })),
    [clips],
  );

  return (
    <div className="sess-anim sess-anim-select">
      <div className="sess-cands">
        {ranked.length > 0
          ? ranked.map((c, i) => (
              <div key={c.key} className={`sess-cand ${i === 0 ? "top" : ""}`} style={{ animationDelay: `${i * 0.16}s` }}>
                <span className="sess-cand-rank">#{c.rank}</span>
                <div className="sess-cand-body">
                  <b>{c.title}</b>
                  <p>« {c.quote.length > 86 ? `${c.quote.slice(0, 86)}…` : c.quote} »</p>
                  <small>{formatDur(c.dur)} · score {c.score}</small>
                </div>
                <div className="sess-cand-score" aria-hidden="true">
                  <svg viewBox="0 0 36 36">
                    <circle cx="18" cy="18" r="15" className="sess-ring-bg" />
                    <circle cx="18" cy="18" r="15" className="sess-ring-fg" style={{ strokeDasharray: `${(c.score / 100) * 94} 94` }} />
                  </svg>
                  <span>{c.score}</span>
                </div>
                {i === 0 && <span className="sess-cand-badge">Meilleur moment</span>}
              </div>
            ))
          : [0, 1, 2].map((i) => (
              <div
                key={`placeholder-${i}`}
                className="sess-cand sess-cand-skeleton"
                style={{ animationDelay: `${i * 0.16}s` }}
                aria-hidden="true"
              >
                <div className="sess-cand-body">
                  <i className="sess-skel-line" style={{ width: i === 0 ? "56%" : "42%" }} />
                  <i className="sess-skel-line" style={{ width: i === 0 ? "90%" : "72%" }} />
                </div>
              </div>
            ))}
      </div>
      <div className="sess-anim-caption">
        <span className="sess-live-dot" /> {project.stage || "Repérage des meilleurs moments"} · {Math.round(project.progress)} %
      </div>
    </div>
  );
}

function StageRenderAnim({ project, clips }: { project: Project; clips: Clip[] }) {
  const top = useMemo(() => [...clips].sort((a, b) => b.score - a.score)[0] || null, [clips]);
  const styleMeta = STYLES.find((s) => s.id === project.style) || STYLES[0];
  return (
    <div className="sess-anim sess-anim-render">
      <div className="sess-mock-wrap">
        <div className="sess-mock" style={{ background: `linear-gradient(160deg, ${styleMeta.bg} 0%, ${styleMeta.bg} 55%, ${styleMeta.accent}22 100%)` }}>
          <div className="sess-mock-scan" aria-hidden="true" />
          <div className="sess-mock-top">
            <span className="sess-mock-pill">9:16</span>
            <span className="sess-mock-pill">4K · 2160×3840</span>
          </div>
          <div className="sess-mock-title" style={{ color: styleMeta.ink }}>
            <span style={{ background: styleMeta.accent }}>{styleMeta.preview}</span>
            <b>{top?.title ? (top.title.length > 46 ? `${top.title.slice(0, 46)}…` : top.title) : project.title}</b>
          </div>
          <div className="sess-mock-caption" style={{ color: styleMeta.ink }}>
            {(top?.quote || "Montage en cours : titre animé, sous-titres et habillage…").slice(0, 64)}
          </div>
          <div className="sess-mock-progress">
            <i style={{ width: `${Math.max(4, Math.min(100, project.progress))}%`, background: styleMeta.accent }} />
          </div>
          <div className="sess-mock-layers" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
        </div>
        <div className="sess-mock-side">
          <div className="sess-mock-stat">
            <small>Moteur</small>
            <b>{engineShort(project.engine)}</b>
          </div>
          <div className="sess-mock-stat">
            <small>Sortie</small>
            <b>2160×3840</b>
          </div>
          <div className="sess-mock-stat">
            <small>Clips</small>
            <b>Auto</b>
          </div>
          <div className="sess-mock-stat">
            <small>Avancement</small>
            <b>{Math.round(project.progress)} %</b>
          </div>
        </div>
      </div>
      <div className="sess-anim-caption">
        <span className="sess-live-dot" /> {project.stage || "Rendu 4K en cours"} · {Math.round(project.progress)} %
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page Session
// ---------------------------------------------------------------------------

export default function SessionPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const toast = useToast();

  const [project, setProject] = useState<Project | null>(null);
  const [clips, setClips] = useState<Clip[]>([]);
  const [campaign, setCampaign] = useState<CampaignDetail | null>(null);
  const [assembly, setAssembly] = useState<ProjectAssembly | null>(null);
  const [assemblyStatus, setAssemblyStatus] = useState<"idle" | "loading" | "ready">("idle");
  const assemblyStatusRef = useRef<"idle" | "loading" | "ready">("idle");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [msgIdx, setMsgIdx] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const [showStyles, setShowStyles] = useState(false);
  const { mounted: stylesMounted, closing: stylesClosing, endExit: stylesEndExit } = usePresence(showStyles, 150);
  const [restyling, setRestyling] = useState<StyleId | null>(null);
  const [recopying, setRecopying] = useState(false);
  const [copyFlash, setCopyFlash] = useState(false);
  const [telegramBusy, setTelegramBusy] = useState(false);

  const campaignLoadedRef = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    if (!id) return;
    try {
      const res = await api.projects.get(id);
      setProject(res.project);
      setClips(res.clips);
      setLoadError("");
      // Assemblage du projet (workflow Clipio) : chargé dès le début, puis rafraîchi une fois le rendu terminé.
      const finished = res.project.status === "done" || res.clips.some((c) => c.videoUrl);
      if ((finished || assemblyStatusRef.current === "idle") && assemblyStatusRef.current !== "loading") {
        assemblyStatusRef.current = "loading";
        setAssemblyStatus("loading");
        try {
          const a = await api.projects.assembly(id);
          setAssembly(a.assembly);
        } catch {
          // L'assemblage est optionnel : la session reste utilisable sans lui.
        }
        assemblyStatusRef.current = "ready";
        setAssemblyStatus("ready");
      }
      const cid = res.project.campaignId;
      if (cid && campaignLoadedRef.current !== cid) {
        campaignLoadedRef.current = cid;
        api.campaigns
          .get(cid)
          .then((cd) => setCampaign(cd))
          .catch(() => {
            campaignLoadedRef.current = null;
          });
      }
    } catch (e) {
      setLoadError(errMessage(e));
    } finally {
      setLoading(false);
    }
  }, [id]);

  // Réinitialisation quand on change de session (ex. changement de style relancé).
  useEffect(() => {
    setProject(null);
    setClips([]);
    setCampaign(null);
    setAssembly(null);
    setAssemblyStatus("idle");
    assemblyStatusRef.current = "idle";
    setSelectedId("");
    setLoadError("");
    setLoading(true);
    setMsgIdx(0);
    setRetrying(false);
    setShowStyles(false);
    setRestyling(null);
    setRecopying(false);
    setCopyFlash(false);
    setTelegramBusy(false);
    campaignLoadedRef.current = null;
  }, [id]);

  const terminal = project?.status === "done" || project?.status === "error";

  useEffect(() => {
    refresh();
    const t = window.setInterval(refresh, terminal ? 15000 : 2000);
    return () => window.clearInterval(t);
  }, [refresh, terminal]);

  const stage = stageFromProject(project);
  const busy = Boolean(project && ACTIVE_CLIP_STATUSES.includes(project.status));
  const done = project?.status === "done";

  // Message de Clipio qui tourne pendant les étapes.
  useEffect(() => {
    if (done || project?.status === "error") return;
    const t = window.setInterval(() => setMsgIdx((i) => i + 1), 4200);
    return () => window.clearInterval(t);
  }, [done, project?.status, stage]);

  useEffect(() => {
    if (done && clips.length) {
      setSelectedId((cur) => (cur && clips.some((c) => c.id === cur) ? cur : clips.find((c) => c.videoUrl)?.id || clips[0].id));
    }
  }, [done, clips]);

  const selectedClip = useMemo(() => clips.find((c) => c.id === selectedId) || clips[0] || null, [clips, selectedId]);

  // Temps estimé : ~3 min par talk de campagne, sinon selon la durée de la source.
  // Talks principaux (hors B-rolls, CTA, musiques) : base du temps estimé.
  const rawVideos =
    campaign?.files?.filter((f) => {
      if (f.folder !== "raw" || f.kind !== "video" || f.status !== "ready") return false;
      const role = campaign.campaign.brief.mediaRoles?.[f.name];
      return !role || role === "auto";
    }).length || 0;
  const eta = useMemo(
    () =>
      estimateDuration({
        status: project?.status || "",
        progress: project?.progress || 0,
        rawVideos,
        durationSec: project?.durationSec,
      }),
    [project?.status, project?.progress, project?.durationSec, rawVideos],
  );

  // Nouveau montage en ligne (action Clipio) : l'assemblage du workflow se recharge.
  const rerenderDoneStamp = selectedClip?.rerender?.status === "done" ? selectedClip.rerender.finishedAt || 0 : 0;
  useEffect(() => {
    if (!rerenderDoneStamp || !id) return;
    let dead = false;
    api.projects
      .assembly(id)
      .then((a) => {
        if (!dead) setAssembly(a.assembly);
      })
      .catch(() => {});
    return () => {
      dead = true;
    };
  }, [rerenderDoneStamp, id]);

  const clipTitle = selectedClip ? capitalizeCopy(selectedClip.title) : "";
  const clipHook = selectedClip ? capitalizeCopy(selectedClip.hook) : "";
  const clipCaption = selectedClip ? capitalizeCopy(selectedClip.caption || selectedClip.description) : "";
  // Style affiché pour cette session = celui du projet rendu (pas le style actuel de la campagne,
  // qui change après un « Changer de style »).
  const currentStyleId = (project?.style || campaign?.campaign.brief.style || "neon") as StyleId;
  const platformLabel = PLATFORMS.find((p) => p.id === project?.platform)?.label || "TikTok";
  const styleName = STYLES.find((s) => s.id === currentStyleId)?.name || currentStyleId;
  const msgs = CLIPIO_MSGS[Math.min(3, Math.max(0, stage))] || CLIPIO_MSGS[0];
  const narratorMsg = msgs[msgIdx % msgs.length];

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast(label, "success");
    } catch {
      toast("Copie impossible : sélectionne le texte manuellement.", "error");
    }
  }

  async function retry() {
    if (!project || retrying) return;
    setRetrying(true);
    try {
      await api.projects.retry(project.id);
      toast("Rendu relancé par Clipio", "success");
      await refresh();
    } catch (e) {
      toast(errMessage(e), "error");
    } finally {
      setRetrying(false);
    }
  }

  function handleClipUpdated(updated: Clip) {
    setClips((cur) => cur.map((c) => (c.id === updated.id ? { ...c, ...updated } : c)));
  }

  async function sendTelegram() {
    if (!selectedClip || telegramBusy) return;
    setTelegramBusy(true);
    try {
      const res = await api.clips.telegram(selectedClip.id);
      toast(
        res.mode === "message"
          ? "Clip envoyé sur Telegram avec son lien (vidéo trop lourde pour l'envoi direct)."
          : "Clip envoyé sur Telegram.",
        "success",
      );
    } catch (e) {
      toast(errMessage(e), "error");
    } finally {
      setTelegramBusy(false);
    }
  }

  async function recopy() {
    if (!project || recopying || !clips.length) return;
    setRecopying(true);
    try {
      const res = await api.projects.recopy(project.id, { seed: Math.floor(Date.now() / 1000) });
      setClips(res.clips);
      setCopyFlash(true);
      window.setTimeout(() => setCopyFlash(false), 1900);
      toast("Clipio a réécrit le copy des clips ✨", "success");
    } catch (e) {
      toast(errMessage(e), "error");
    } finally {
      setRecopying(false);
    }
  }

  async function restyle(next: StyleId) {
    if (!project || restyling) return;
    setRestyling(next);
    try {
      const res = await api.projects.restyle(project.id, { style: next });
      toast(`Nouveau montage lancé en style ${STYLES.find((s) => s.id === next)?.name || next}`, "success");
      campaignLoadedRef.current = null;
      navigate(`/studio/session/${res.project.id}`);
    } catch (e) {
      toast(errMessage(e), "error");
      setRestyling(null);
    }
  }

  // Panneau de styles partagé : disponible à tout moment (clips prêts, aucun clip, erreur).
  const stylesPanel = stylesMounted ? (
    <div
      className={`sess-styles${stylesClosing ? " is-closing" : ""}`}
      aria-hidden={stylesClosing || undefined}
      onAnimationEnd={stylesClosing ? stylesEndExit : undefined}
    >
      <div className="sess-styles-head">
        <b>Choisis le nouveau style</b>
        <span>Clipio relance un montage 4K avec ce style. Autant de fois que tu veux.</span>
      </div>
      <div className="sess-styles-grid">
        {STYLES.map((s) => (
          <button
            key={s.id}
            type="button"
            className={`sess-style ${s.id === currentStyleId ? "on" : ""}`}
            disabled={Boolean(restyling)}
            onClick={() => restyle(s.id)}
            aria-label={`Relancer en style ${s.name}`}
          >
            <span className="sess-style-prev" style={{ background: s.bg, color: s.ink }}>
              <i style={{ background: s.accent }} />
              {s.preview}
            </span>
            <span className="sess-style-name">{s.name}</span>
            {restyling === s.id ? (
              <span className="sess-style-loading">
                <Loader2 size={13} className="spin" /> Relance…
              </span>
            ) : s.id === currentStyleId ? (
              <span className="sess-style-current">Style actuel</span>
            ) : null}
          </button>
        ))}
      </div>
    </div>
  ) : null;

  if (loading && !project) {
    return (
      <div className="sess-loading">
        <Spinner size={26} />
        <span>Clipio ouvre la session…</span>
      </div>
    );
  }

  if (!project) {
    return (
      <div className="page">
        <div className="card card-pad sess-fatal">
          <AlertTriangle size={26} />
          <h2>Session introuvable</h2>
          <p>{loadError || "Ce projet n'existe pas ou a été supprimé."}</p>
          <Link to="/studio" className="btn btn-primary">
            Retour à l'Accueil
          </Link>
        </div>
      </div>
    );
  }

  const queued = project.status === "queued";
  const statusWord = done ? "Terminée" : project.status === "error" ? "Erreur" : queued ? "En file d'attente" : "En cours";
  const thresholdStage = /^Aucun clip au-dessus/i.test(project.stage || "") ? project.stage : "";

  return (
    <div className="sess">
      <header className="sess-head">
        <div className="sess-head-copy">
          <Link to="/studio" className="sess-kicker">
            ← Accueil · Session de clipping
          </Link>
          <h1 className="sess-title">{campaign?.campaign.name || project.title}</h1>
          <p className="sess-sub">
            {done
              ? "Clipio a terminé le montage. Visionne, Copie, change de style ou refais le copy."
              : project.status === "error"
                ? "Le rendu s'est arrêté. Clipio peut le relancer."
                : queued
                  ? "Le projet attend le moteur de rendu : la session démarre dès qu'il est disponible."
                  : "Clipio lit le brief, regarde les vidéos et fabrique tes clips en 4K."}
          </p>
        </div>
        <div className="sess-head-side">
          <div className="sess-pill-row">
            <span className={`sess-pill ${done ? "ok" : project.status === "error" ? "err" : queued ? "" : "live"}`}>
              {busy && !queued && <Loader2 size={13} className="spin" />} {statusWord}
            </span>
            <span className="sess-pill">{styleName}</span>
            <span className="sess-pill">{platformLabel}</span>
            {eta && (
              <span className="sess-pill sess-pill-eta" title="Estimation selon la taille du projet et l'avancement">
                <Timer size={13} />
                {eta.remainingSec != null
                  ? `Restant estimé : ~${formatEta(eta.remainingSec)}`
                  : `Temps estimé : ~${formatEta(eta.totalSec)}`}
              </span>
            )}
            <span className="sess-pill sess-pill-strong">4K · 2160×3840</span>
          </div>
          <ClipioCompanion
            label="Clipio"
            size="compact"
            side="bottom"
            align="end"
            mood={done ? "done" : project.status === "error" ? "thinking" : queued ? "idle" : "working"}
            title={
              done
                ? "Ta session est prête 🎉"
                : project.status === "error"
                  ? "Oups, le rendu s'est arrêté"
                  : queued
                    ? "Ta session est en file d'attente"
                    : "Je travaille sur ta session"
            }
            description={
              done
                ? "Tu peux changer de style autant de fois que tu veux (Clipio relance un montage 4K) ou refaire le copy des clips."
                : project.status === "error"
                  ? "Relance le rendu : je reprends là où on s'était arrêté."
                  : queued
                    ? "Dès que le moteur de rendu est disponible, je lance la transcription et le montage des clips en 4K."
                    : "Je transcris, je repère les meilleurs moments puis je monte les clips en 4K."
            }
            tips={
              done
                ? ["« Changer de style » relance un nouveau montage 4K.", "« Refaire le copy » réécrit titres, accroches et légendes.", "Les clips sont aussi rangés dans la Bibliothèque."]
                : ["La transcription se fait localement (Whisper).", "Les meilleurs moments sont classés par score.", "Chaque clip sort en 2160×3840."]
            }
            actions={
              done
                ? [
                    { label: "Changer de style", hint: "Relancer un montage avec un autre style, autant de fois que voulu", onClick: () => setShowStyles(true), icon: <Palette size={15} /> },
                    { label: "Refaire le copy", hint: "Nouveaux titres, accroches et légendes", onClick: () => void recopy(), icon: <RefreshCw size={15} /> },
                    { label: "Ouvrir la bibliothèque", hint: "Tous les clips rangés par projet", href: "/studio/library" },
                  ]
                : [
                    ...(project.status === "error"
                      ? [{ label: "Changer de style", hint: "Relancer un montage avec un autre style, autant de fois que voulu", onClick: () => setShowStyles(true), icon: <Palette size={15} /> }]
                      : []),
                    { label: "Retour à l'Accueil", hint: "Lancer une autre session", href: "/studio" },
                  ]
            }
          />
        </div>
      </header>

      {loadError && <p className="sess-warn">{loadError}</p>}

      {project.status === "error" ? (
        <>
          <div className="sess-error card card-pad">
            <span className="sess-error-icon">
              <AlertTriangle size={24} />
            </span>
            <div>
              <h2>Le rendu s'est arrêté</h2>
              <p>{project.error || "Le moteur de rendu a rencontré un problème."}</p>
              <div className="sess-error-actions">
                <button type="button" className="btn btn-primary" onClick={retry} disabled={retrying}>
                  {retrying ? <Loader2 size={16} className="spin" /> : <RefreshCw size={16} />} Relancer avec Clipio
                </button>
                <button type="button" className="btn btn-outline" onClick={() => setShowStyles((v) => !v)} disabled={Boolean(restyling)}>
                  <Palette size={16} /> Changer de style
                </button>
                <Link to="/studio" className="btn btn-ghost">
                  Retour à l'Accueil
                </Link>
              </div>
            </div>
          </div>
          {stylesPanel}
        </>
      ) : done ? (
        <section className="sess-results" aria-label={clips.length ? "Clips prêts" : "Aucun clip retenu"}>
          {clips.length === 0 ? (
            <>
              <div className="sess-done-head">
                <span className="sess-done-badge warn">
                  <AlertTriangle size={15} /> Session terminée
                </span>
                <h2>{thresholdStage || "Aucun clip retenu"}</h2>
                <p>
                  {thresholdStage
                    ? "Aucun clip n'atteint le seuil de qualité : rien n'est publié dans la bibliothèque."
                    : "Le rendu s'est terminé sans clip. Vérifie que la vidéo contient bien de la parole, puis relance ou essaie un autre style."}
                </p>
              </div>
              <div className="card card-pad sess-fatal sess-fatal-actions">
                <div className="sess-error-actions">
                  <button type="button" className="btn btn-primary" onClick={retry} disabled={retrying}>
                    {retrying ? <Loader2 size={16} className="spin" /> : <RefreshCw size={16} />} Relancer le rendu
                  </button>
                  <button type="button" className="btn btn-outline" onClick={() => setShowStyles((v) => !v)} disabled={Boolean(restyling)}>
                    <Palette size={16} /> Changer de style
                  </button>
                </div>
              </div>
              {stylesPanel}
            </>
          ) : (
            <>
              <div className="sess-done-head">
                <span className="sess-done-badge">
                  <Check size={15} /> Session terminée
                </span>
                <h2>
                  {clips.length} clip{clips.length > 1 ? "s" : ""} prêt{clips.length > 1 ? "s" : ""} à publier
                </h2>
                <p>Classés du meilleur au dernier. Lecture, copie et téléchargement en 4K.</p>
              </div>

              <div className="ce-layout">
                <aside className="ce-side" aria-label="Assistant Clipio">
                  {selectedClip && (
                    <ClipioPanel key={selectedClip.id} clip={selectedClip} onUpdated={handleClipUpdated} className="ce-clipio" />
                  )}
                  <div className="sw-side-actions">
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => setShowStyles((v) => !v)}
                      disabled={Boolean(restyling)}
                    >
                      <Palette size={16} /> Changer de style
                    </button>
                    <button type="button" className="btn btn-outline btn-sm" onClick={recopy} disabled={recopying}>
                      {recopying ? <Loader2 size={16} className="spin" /> : <RefreshCw size={16} />} Refaire le copy
                    </button>
                  </div>
                  {stylesPanel}
                </aside>

                <div className="ce-main">
                  <div className="sess-clipstrip" role="tablist" aria-label="Clips de la session">
                    {clips.map((c, i) => (
                      <button
                        key={c.id}
                        type="button"
                        role="tab"
                        aria-selected={c.id === selectedClip?.id}
                        className={`sess-clipstrip-item ${c.id === selectedClip?.id ? "on" : ""}`}
                        onClick={() => setSelectedId(c.id)}
                      >
                        {c.coverUrl ? (
                          <img src={c.coverUrl} alt="" loading="lazy" />
                        ) : (
                          <span className="sess-clipstrip-num">{i + 1}</span>
                        )}
                        <span>
                          <b>Clip {i + 1}</b>
                          <small>
                            {formatDur(c.durationSec ?? (c.endSec - c.startSec))} · score {Math.round(c.score)}
                          </small>
                        </span>
                      </button>
                    ))}
                  </div>

                  {selectedClip && (
                    <>
                      <div className="sw-head">
                        <span className="sess-meta-rank">
                          Clip {clips.findIndex((c) => c.id === selectedClip.id) + 1}/{clips.length}
                        </span>
                        <span className="sess-meta-score">Score {Math.round(selectedClip.score)}</span>
                        <span className="sess-meta-res">
                          {selectedClip.width && selectedClip.height ? `${selectedClip.width}×${selectedClip.height}` : "2160×3840"}
                        </span>
                        <h3>{clipTitle}</h3>
                      </div>

                      <section className="ce-stage" data-flash={copyFlash ? "true" : "false"} aria-label="Aperçu du clip">
                        <div className="ce-preview sw-preview">
                          {selectedClip.videoUrl ? (
                            <VideoPlayer
                              key={`${selectedClip.id}:${selectedClip.videoUrl}`}
                              src={selectedClip.videoUrl}
                              poster={selectedClip.coverUrl || undefined}
                              className="vp-session"
                            />
                          ) : (
                            <div className="sess-novideo">Vidéo indisponible pour ce clip.</div>
                          )}
                        </div>
                        <div className="ce-stage-bar">
                          <div className="cm-player-meta">
                            {selectedClip.renderEngine ? <span>{engineShort(selectedClip.renderEngine)}</span> : null}
                            {selectedClip.width && selectedClip.height ? (
                              <span>
                                {selectedClip.width}×{selectedClip.height}
                              </span>
                            ) : null}
                            <span>{formatDur(selectedClip.durationSec ?? (selectedClip.endSec - selectedClip.startSec))}</span>
                          </div>
                          {selectedClip.videoUrl && (
                            <div className="ce-stage-actions">
                              <button
                                type="button"
                                className="btn btn-outline btn-sm"
                                onClick={() => void sendTelegram()}
                                disabled={telegramBusy}
                              >
                                {telegramBusy ? <Loader2 size={16} className="spin" /> : <Send size={16} />} Telegram
                              </button>
                              <a
                                className="btn btn-primary btn-sm"
                                href={selectedClip.videoUrl}
                                download={`clip-${selectedClip.idx + 1}-4k.mp4`}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                <Download size={16} /> Télécharger le clip 4K
                              </a>
                            </div>
                          )}
                        </div>
                      </section>

                      {selectedClip.rerender && (
                        <div
                          className={`ce-render ce-render-${selectedClip.rerender.status}`}
                          role="status"
                          aria-live="polite"
                        >
                          <div className="ce-render-body">
                            <b>
                              {selectedClip.rerender.status === "queued"
                                ? "Nouveau montage en attente du moteur…"
                                : selectedClip.rerender.status === "running"
                                  ? `Nouveau montage en cours… ${selectedClip.rerender.progress != null ? `${selectedClip.rerender.progress} %` : ""}`
                                  : selectedClip.rerender.status === "error"
                                    ? "Rendu impossible"
                                    : "Nouveau montage en ligne"}
                            </b>
                            <small>
                              {selectedClip.rerender.status === "error"
                                ? selectedClip.rerender.error || "Le moteur de rendu a échoué."
                                : selectedClip.rerender.status === "done"
                                  ? "La nouvelle vidéo du clip est prête."
                                  : selectedClip.rerender.stage || "Préparation du nouveau montage"}
                            </small>
                            {(selectedClip.rerender.status === "queued" || selectedClip.rerender.status === "running") && (
                              <div className="ce-render-bar" aria-hidden="true">
                                <i
                                  style={{
                                    width: `${Math.max(4, Math.min(100, Number(selectedClip.rerender.progress) || 4))}%`,
                                  }}
                                />
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      <section className="ce-copy" aria-label="Textes du clip">
                        <header className="ce-section-head">
                          <h3>Textes à publier</h3>
                          <p>Copie ce dont tu as besoin pour publier.</p>
                        </header>
                        <div className="sw-copy">
                          <div className="sess-copy-block">
                            <label>Titre</label>
                            <div className="sess-copy-row">
                              <b>{clipTitle}</b>
                              <button type="button" aria-label="Copier le titre" onClick={() => copyText(clipTitle, "Titre copié")}>
                                <Copy size={15} />
                              </button>
                            </div>
                          </div>
                          <div className="sess-copy-block">
                            <label>Accroche (hook)</label>
                            <div className="sess-copy-row">
                              <p>{clipHook}</p>
                              <button type="button" aria-label="Copier l'accroche" onClick={() => copyText(clipHook, "Accroche copiée")}>
                                <Copy size={15} />
                              </button>
                            </div>
                          </div>
                          <div className="sess-copy-block sw-full">
                            <label>Légende à publier</label>
                            <div className="sess-copy-row">
                              <p className="sess-caption">{clipCaption}</p>
                              <button
                                type="button"
                                aria-label="Copier la légende"
                                onClick={() => copyText(clipCaption, "Légende copiée")}
                              >
                                <Copy size={15} />
                              </button>
                            </div>
                          </div>
                          {selectedClip.hashtags.length > 0 && (
                            <div className="sess-copy-block sw-full">
                              <label>Hashtags</label>
                              <div className="sess-hashtags">
                                {selectedClip.hashtags.map((h) => (
                                  <span key={h}>{h}</span>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      </section>

                      <details className="ce-details">
                        <summary>
                          <span className="ce-details-title">
                            <Sparkles size={15} /> Analyse et workflow
                          </span>
                          <small>Raison du choix, étapes de Clipio</small>
                        </summary>
                        <div className="ce-details-body">
                          {selectedClip.reason && <p className="sess-reason">💡 {capitalizeCopy(selectedClip.reason)}</p>}
                          <AgentWorkflow
                            project={project}
                            clips={clips}
                            assembly={assembly}
                            fileCount={campaign?.files?.length || 0}
                            compact
                          />
                        </div>
                      </details>
                    </>
                  )}
                </div>
              </div>
            </>
          )}
        </section>
      ) : (
        <section className="sess-flow" aria-label="Session en cours">
          <AgentWorkflow project={project} clips={clips} assembly={assembly} fileCount={campaign?.files?.length || 0} />

          {project.status === "queued" && (
            <div className="sess-queue" role="status">
              <span className="sess-queue-ico">
                <Hourglass size={18} />
              </span>
              <div>
                <b>Pourquoi c'est en file d'attente ?</b>
                <p>{project.queue?.message || "Le moteur de rendu se prépare : ce projet démarre dans quelques instants."}</p>
                {project.queue?.retryAt ? (
                  <p className="sess-queue-eta">
                    Réinitialisation prévue le <b>{formatRetryDate(project.queue.retryAt)}</b> (heure de Paris).
                  </p>
                ) : null}
                {project.queue?.detail ? <small className="sess-queue-detail">{project.queue.detail}</small> : null}
              </div>
            </div>
          )}

          <div className="sess-stage-card">
            <div className="sess-stage-head">
              <span className="sess-stage-kicker">Étape {Math.min(4, stage + 1)} / 4</span>
              <h2>{STAGES[Math.min(3, stage)].label}</h2>
            </div>
            {stage === 0 && <StageBriefAnim project={project} />}
            {stage === 1 && <StageTranscribeAnim project={project} />}
            {stage === 2 && <StageSelectAnim project={project} clips={clips} />}
            {stage === 3 && <StageRenderAnim project={project} clips={clips} />}
          </div>

          <div className="sess-progress">
            <div className="sess-progress-bar" aria-hidden="true">
              <i style={{ width: `${Math.max(3, Math.min(100, project.progress))}%` }} />
            </div>
            <div className="sess-progress-meta">
              <span>{project.stage || "En cours"}</span>
              <b>{Math.round(project.progress)} %</b>
            </div>
          </div>

          <div className="sess-narrator">
            <ClipioMascot awake talking mood={stage >= 3 ? "working" : "thinking"} />
            <div className="sess-narrator-bubble">
              <b>Clipio</b>
              <p>{narratorMsg}</p>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
