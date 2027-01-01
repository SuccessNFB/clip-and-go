import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { Spinner, usePresence, useToast } from "../lib/ui";
import type { CampaignDetail, Clip, Project, ProjectAssembly, ProjectLive, StyleId } from "../shared/types";
import { ACTIVE_CLIP_STATUSES, STYLES, engineShort } from "../shared/types";
import { VideoPlayer } from "../components/ui/video-player";
import { ClipioMascot } from "../components/ClipioMascot";
import LiveStudio from "../components/LiveStudio";
import { ClipioCompanion } from "../components/ClipioCompanion";
import AgentWorkflow from "../components/AgentWorkflow";
import ClipioPanel from "../components/ClipioPanel";
import ClipMontageEditor from "../components/ClipMontageEditor";
import { capitalizeCopy } from "../lib/copyText";
import { estimateDuration, formatEta } from "../lib/eta";
import "../components/clip-workspace.css";
import {
  AlertTriangle,
  BookOpenText,
  Check,
  Clapperboard,
  Copy,
  Download,
  Hourglass,
  Loader2,
  MessageSquare,
  Palette,
  RefreshCw,
  Send,
  Sparkles,
  Timer,
} from "lucide-react";

function formatDur(sec: number): string {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Texte de transcription lisible : élisions et ponctuation recollées (« j 'ai » → « j'ai »). */
function prettyTranscriptText(raw: string): string {
  return String(raw || "")
    .replace(/\s+([’'])/g, "$1")
    .replace(/([’'])\s+/g, "$1")
    .replace(/\s+([,.!?;:»])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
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
// Page Session
// ---------------------------------------------------------------------------

export default function SessionPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const toast = useToast();

  const [project, setProject] = useState<Project | null>(null);
  const [clips, setClips] = useState<Clip[]>([]);
  const [live, setLive] = useState<ProjectLive | null>(null);
  const [previewIdx, setPreviewIdx] = useState<number | null>(null);
  const [campaign, setCampaign] = useState<CampaignDetail | null>(null);
  const [assembly, setAssembly] = useState<ProjectAssembly | null>(null);
  const [assemblyStatus, setAssemblyStatus] = useState<"idle" | "loading" | "ready">("idle");
  const assemblyStatusRef = useRef<"idle" | "loading" | "ready">("idle");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [selectedId, setSelectedId] = useState("");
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
      setLive(res.live || null);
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
    setLive(null);
    setPreviewIdx(null);
    setCampaign(null);
    setAssembly(null);
    setAssemblyStatus("idle");
    assemblyStatusRef.current = "idle";
    setSelectedId("");
    setLoadError("");
    setLoading(true);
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

  const busy = Boolean(project && ACTIVE_CLIP_STATUSES.includes(project.status));
  const done = project?.status === "done";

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
  const styleName = STYLES.find((s) => s.id === currentStyleId)?.name || currentStyleId;
  // Transcription complète : on garde la plus complète des deux sources (projet et studio live,
  // tous les talks), pour ne jamais afficher un texte tronqué au dernier talk.
  const projectTranscript = Array.isArray(project?.transcript) ? project.transcript : [];
  const liveTranscript = Array.isArray(live?.transcript) ? live.transcript : [];
  const transcript = liveTranscript.length > projectTranscript.length ? liveTranscript : projectTranscript;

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
      toast("Copyos a réécrit le copy des clips", "success");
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

  // Styles préfaits supprimés : le style vient des vidéos de référence du brief (page projet).
  const stylesPanel = null;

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
              ? "Clipio a terminé le montage. Visionne, copie ou refais le copy."
              : project.status === "error"
                ? "Le rendu s'est arrêté. Clipio peut le relancer."
                : queued
                  ? "Le projet attend le moteur de rendu : la session démarre dès qu'il est disponible."
                  : "Studio live : Clipio et Copyos travaillent en direct, tu vois la vraie transcription, le vrai copy et les vrais clips au moment où ils sortent."}
          </p>
        </div>
        <div className="sess-head-side">
          <div className="sess-pill-row">
            <span className={`sess-pill ${done ? "ok" : project.status === "error" ? "err" : queued ? "" : "live"}`}>
              {busy && !queued && <Loader2 size={13} className="spin" />} {statusWord}
            </span>
            <span className="sess-pill">{campaign?.campaign.brief?.referenceStyle ? "Style appris" : "Montage sur mesure"}</span>
            {eta && (
              <span className="sess-pill sess-pill-eta" title="Estimation selon la taille du projet et l'avancement">
                <Timer size={13} />
                {eta.remainingSec != null
                  ? `Restant estimé : ~${formatEta(eta.remainingSec)}`
                  : `Temps estimé : ~${formatEta(eta.totalSec)}`}
              </span>
            )}
            <span className="sess-pill sess-pill-strong">HD 1080×1920</span>
          </div>
          {project.conversationId && (
            <Link
              to={`/studio/chat?c=${encodeURIComponent(project.conversationId)}`}
              className="btn btn-outline btn-sm sess-continue"
            >
              <MessageSquare size={15} /> Continuer avec Clipio
            </Link>
          )}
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
                ? "Tu peux refaire le copy des clips ou modifier tes vidéos de référence dans le brief du projet."
                : project.status === "error"
                  ? "Relance le rendu : je reprends là où on s'était arrêté."
                  : queued
                    ? "Dès que le moteur de rendu est disponible, je lance la transcription et le montage des clips en HD (1080×1920)."
                    : "Je transcris, je repère les meilleurs moments puis je monte les 10 meilleurs clips en parallèle."
            }
            tips={
              done
                ? ["Copyos réécrit titres, accroches et légendes avec les règles anti-slop.", "Modifie tes vidéos de référence dans le brief du projet pour changer de montage.", "Les clips sont aussi rangés dans la Bibliothèque."]
                : ["La transcription se fait localement (Whisper).", "Les meilleurs moments sont classés avec les données de performance 2026.", "Chaque clip sort en HD (1080×1920)."]
            }
            actions={
              done
                ? [
                    { label: "Vidéos de référence", hint: "Modifier le brief et les vidéos de référence", href: `/studio/campaigns/${campaign?.campaign.id || ""}`, icon: <Palette size={15} /> },
                    { label: "Copyos : refaire le copy", hint: "Nouveaux titres, accroches et légendes anti-slop", onClick: () => void recopy(), icon: <RefreshCw size={15} /> },
                    { label: "Ouvrir la bibliothèque", hint: "Tous les clips rangés par projet", href: "/studio/library" },
                  ]
                : [
                    ...(project.status === "error"
                      ? [{ label: "Vidéos de référence", hint: "Modifier le brief et les vidéos de référence", href: `/studio/campaigns/${campaign?.campaign.id || ""}`, icon: <Palette size={15} /> }]
                      : []),
                    { label: "Retour à l'Accueil", hint: "Lancer une autre session", href: "/studio" },
                  ]
            }
          />
        </div>
      </header>

      {loadError && <p className="sess-warn">{loadError}</p>}

      {transcript.length > 0 && (
        <details className="sess-transcript" open>
          <summary>
            <span>
              <BookOpenText size={15} /> Transcription complète
            </span>
            <small>
              {transcript.length} segment{transcript.length > 1 ? "s" : ""} · texte intégral analysé par Clipio, sans mots coupés
            </small>
          </summary>
          <div className="sess-transcript-body">
            {transcript.map((u, i) => (
              <p key={i}>
                <span className="sess-transcript-time">{formatDur(u.s)}</span>
                {prettyTranscriptText(u.text)}
              </p>
            ))}
          </div>
        </details>
      )}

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
                {campaign?.campaign.id && (
                  <Link to={`/studio/campaigns/${campaign.campaign.id}`} className="btn btn-outline">
                    <Palette size={16} /> Brief et références
                  </Link>
                )}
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
                  {campaign?.campaign.id && (
                    <Link to={`/studio/campaigns/${campaign.campaign.id}`} className="btn btn-outline">
                      <Palette size={16} /> Brief et références
                    </Link>
                  )}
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
                <p>Classés du meilleur au dernier. Lecture, copie et téléchargement en HD (1080×1920).</p>
              </div>

              <div className="ce-layout ce sess-ce">
                <aside className="ce-side" aria-label="Assistant Clipio">
                  {selectedClip && (
                    <ClipioPanel key={selectedClip.id} clip={selectedClip} onUpdated={handleClipUpdated} className="ce-clipio" />
                  )}
                  <div className="sw-side-actions">
                    {campaign?.campaign.id && (
                      <Link to={`/studio/campaigns/${campaign.campaign.id}`} className="btn btn-outline btn-sm">
                        <Palette size={16} /> Brief et références
                      </Link>
                    )}
                    <button type="button" className="btn btn-outline btn-sm" onClick={recopy} disabled={recopying}>
                      {recopying ? <Loader2 size={16} className="spin" /> : <RefreshCw size={16} />} Copyos : refaire le copy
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
                          {selectedClip.width && selectedClip.height ? `${selectedClip.width}×${selectedClip.height}` : "1080×1920"}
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
                                download={`clip-${selectedClip.idx + 1}-1080x1920.mp4`}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                <Download size={16} /> Télécharger le clip
                              </a>
                            </div>
                          )}
                        </div>
                      </section>

                      <section className="ce-montage" aria-label="Montage du clip">
                        <header className="ce-section-head">
                          <h3>Montage</h3>
                          <p>Change le B-roll, l'habillage Opuscar ou la variante : le rendu du clip est relancé.</p>
                        </header>
                        <ClipMontageEditor
                          clip={selectedClip}
                          onUpdated={handleClipUpdated}
                          onNotify={(message, kind) => toast(message, kind === "ok" ? "success" : "error")}
                        />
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
        <section className="sess-flow sess-live" aria-label="Studio live">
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

          <div className="sess-progress">
            <div className="sess-progress-bar" aria-hidden="true">
              <i style={{ width: `${Math.max(3, Math.min(100, project.progress))}%` }} />
            </div>
            <div className="sess-progress-meta">
              <span>{project.stage || "En cours"}</span>
              <b>{Math.round(project.progress)} %</b>
            </div>
          </div>

          <LiveStudio
            project={project}
            live={live}
            previewIdx={previewIdx}
            onPick={(idx) => setPreviewIdx((cur) => (cur === idx ? null : idx))}
          />

          <details className="ce-details">
            <summary>
              <span className="ce-details-title">
                <Sparkles size={15} /> Workflow complet
              </span>
              <small>Étapes du projet, assemblage et fichiers</small>
            </summary>
            <div className="ce-details-body">
              <AgentWorkflow project={project} clips={clips} assembly={assembly} fileCount={campaign?.files?.length || 0} compact />
            </div>
          </details>
        </section>
      )}
    </div>
  );
}
