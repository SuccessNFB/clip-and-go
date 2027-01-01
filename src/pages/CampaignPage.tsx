import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ClipioCompanion } from "../components/ClipioCompanion";
import { api, ApiError } from "../lib/api";
import { campaignEmptyThreshold } from "../lib/campaignState";
import { Icon, Spinner, timeAgo, useToast } from "../lib/ui";
import BriefFields, { briefToForm, formToBriefInput, type BriefForm } from "../components/BriefFields";
import "../components/automation.css";
import ClipCard from "../components/ClipCard";
import ClipModal from "../components/ClipModal";
import { ACTIVE_CLIP_STATUSES, type CampaignDetail, type ClipWithProject } from "../shared/types";

const STATUS_LABEL: Record<string, { label: string; cls: string }> = {
  draft: { label: "Brouillon", cls: "pill-muted" },
  generating: { label: "Création…", cls: "pill-run" },
  done: { label: "Clips prêts", cls: "pill-ok" },
  error: { label: "Erreur", cls: "pill-err" },
};

export default function CampaignPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const toast = useToast();

  const [detail, setDetail] = useState<CampaignDetail | null>(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState<BriefForm | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [retryingGen, setRetryingGen] = useState(false);
  const [pausing, setPausing] = useState(false);
  const [busy, setBusy] = useState("");
  const [autoActive, setAutoActive] = useState(false);
  const [autoBusy, setAutoBusy] = useState(false);
  const [clips, setClips] = useState<ClipWithProject[]>([]);
  const [openClip, setOpenClip] = useState<ClipWithProject | null>(null);

  useEffect(() => {
    let alive = true;
    api.automation
      .get()
      .then((s) => {
        if (alive) setAutoActive(s.campaigns.some((x) => x.id === id && x.active));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [id]);

  async function toggleAuto() {
    if (autoBusy) return;
    setAutoBusy(true);
    try {
      const next = !autoActive;
      const res = await api.automation.setCampaign(id, next);
      setAutoActive(res.state.campaigns.some((x) => x.id === id && x.active));
      toast(next ? "Campagne activée pour l'agent automatique quotidien." : "Campagne retirée de l'agent automatique.", "success");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Modification impossible.", "error");
    } finally {
      setAutoBusy(false);
    }
  }

  const load = useCallback(async () => {
    try {
      const [res, clipsRes] = await Promise.all([api.campaigns.get(id), api.campaigns.clips(id).catch(() => null)]);
      setDetail(res);
      if (clipsRes) setClips(clipsRes.clips);
      setForm((prev) => prev ?? briefToForm(res.campaign.brief));
      setError("");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Projet introuvable.");
    }
  }, [id]);

  useEffect(() => {
    setDetail(null);
    setForm(null);
    setDirty(false);
    setClips([]);
    setOpenClip(null);
    void load();
  }, [load]);

  const generation = detail?.generation ?? null;
  const genActive = Boolean(
    detail && (detail.campaign.status === "generating" || (generation && ACTIVE_CLIP_STATUSES.includes(generation.status))),
  );

  useEffect(() => {
    if (!genActive) return;
    const t = window.setInterval(async () => {
      try {
        const res = await api.campaigns.get(id);
        setDetail(res);
        const clipsRes = await api.campaigns.clips(id).catch(() => null);
        if (clipsRes) setClips(clipsRes.clips);
      } catch {
        // silencieux : le prochain tick réessaie
      }
    }, 4000);
    return () => window.clearInterval(t);
  }, [genActive, id]);

  // Génération terminée : recharge les clips pour les afficher tout de suite sur le projet.
  const doneGenId = detail?.generation?.status === "done" ? detail.generation.id : "";
  useEffect(() => {
    if (!doneGenId) return;
    let alive = true;
    api.campaigns
      .clips(id)
      .then((r) => {
        if (alive) setClips(r.clips);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [doneGenId, id]);

  const mediaCount = useMemo(
    () => (detail?.files || []).filter((f) => f.folder === "raw" && f.kind === "video").length,
    [detail],
  );
  const totalFiles = (detail?.files || []).length;

  const onChange = (patch: Partial<BriefForm>) => {
    setForm((f) => (f ? { ...f, ...patch } : f));
    setDirty(true);
  };

  async function saveBrief(e?: React.FormEvent) {
    e?.preventDefault();
    if (!form || saving || !detail) return;
    if (form.name.trim().length < 2) {
      toast("Le nom du projet est trop court.", "error");
      return;
    }
    setSaving(true);
    try {
      await api.campaigns.update(id, formToBriefInput(form));
      toast("Brief enregistré.", "success");
      setDirty(false);
      await load();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Enregistrement impossible.", "error");
    }
    setSaving(false);
  }

  async function togglePause() {
    if (!detail || pausing) return;
    const next = !detail.campaign.brief.paused;
    setPausing(true);
    try {
      const res = await api.campaigns.setPaused(id, next);
      setDetail((d) =>
        d ? { ...d, campaign: { ...d.campaign, ...res.campaign, brief: res.campaign.brief || d.campaign.brief } } : d,
      );
      if (next) {
        setAutoActive(false);
        toast("Campagne mise en pause. Les générations et l'agent auto sont bloqués.", "success");
      } else {
        toast("Campagne reprise. Vous pouvez relancer la création des clips.", "success");
      }
      await load();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Pause impossible.", "error");
    }
    setPausing(false);
  }

  async function generate() {
    if (!detail || generating || !form) return;
    if (dirty) {
      toast("Enregistrez d'abord le brief avant de créer les clips.", "error");
      return;
    }
    if (detail.campaign.brief.paused) {
      toast("Campagne en pause : reprenez-la avant de lancer une génération.", "error");
      return;
    }
    setGenerating(true);
    try {
      const res = await api.campaigns.generate(id, { targetClips: 10, fastBatch: true });
      const detailMsg = res.dispatch?.detail || "";
      toast(
        res.dispatch?.ok
          ? "Création lancée : Clipio monte les 10 meilleurs clips dans le cloud."
          : detailMsg
            ? `Création en file : ${detailMsg}`
            : "Création en file : Clipio démarre dès que possible.",
        res.dispatch?.ok ? "success" : "info",
      );
      await load();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Lancement impossible.", "error");
    }
    setGenerating(false);
  }

  // Relance la génération en erreur (même projet, même source) sans repasser par la médiathèque.
  async function retryGeneration() {
    if (!generation || retryingGen) return;
    setRetryingGen(true);
    try {
      await api.projects.retry(generation.id);
      toast("Création relancée par Clipio.", "success");
      await load();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Relance impossible.", "error");
    } finally {
      setRetryingGen(false);
    }
  }

  async function removeCampaign() {
    if (!detail) return;
    if (
      !window.confirm(
        `Supprimer le projet « ${detail.campaign.name} », ses médias (stockage privé) et ses clips déjà générés ?`,
      )
    )
      return;
    setBusy("delete-campaign");
    try {
      await api.campaigns.remove(id);
      toast("Projet supprimé (médias compris).", "success");
      navigate("/studio/campaigns");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Suppression impossible.", "error");
      setBusy("");
    }
  }

  if (!detail && !error) {
    return (
      <div className="full-loader">
        <Spinner size={26} />
      </div>
    );
  }

  if (!detail || !form) {
    return (
      <div className="page">
        <div className="card card-pad cf-error">
          <Icon name="alert" size={18} /> {error || "Projet introuvable."}
          <Link to="/studio/campaigns" className="btn btn-soft btn-sm">
            Retour aux projets
          </Link>
        </div>
      </div>
    );
  }

  const c = detail.campaign;
  const paused = c.brief.paused === true;
  const genList = detail.generations || [];
  const totalCampaignClips = genList.reduce((n, x) => n + x.clips, 0);
  const generationClips = generation ? genList.find((x) => x.id === generation.id)?.clips : undefined;
  const generationEmpty =
    generation?.status === "done" &&
    (/^Aucun clip au-dessus/i.test(generation.stage || "") || generationClips === 0);
  const campaignEmpty = campaignEmptyThreshold({ status: c.status, generations: genList, latest: generation });
  const st = paused
    ? { label: "En pause", cls: "pill-warn" }
    : campaignEmpty
      ? { label: "Aucun clip retenu", cls: "pill-warn" }
      : STATUS_LABEL[c.status] || STATUS_LABEL.draft;

  return (
    <div className="page cf-page">
      <header className="ax-hero cf-hero">
        <div className="ax-hero-copy">
          <Link to="/studio/campaigns" className="kicker kicker-link ax-hero-kicker">
            ← Projets
          </Link>
          <h1 className="ax-title">
            {c.name}{" "}
            <span className={`pill ${st.cls}`}>
              <i className="pill-dot" /> {st.label}
            </span>
          </h1>
          <p className="ax-sub">
            Brief court, médias dans la médiathèque dédiée et création des 10 meilleurs clips en quelques minutes.
          </p>
        </div>
        <div className="ax-hero-actions">
          <Link to={`/studio/campaigns/${id}/media`} className="btn btn-soft">
            <Icon name="folderOpen" size={16} /> Médiathèque <span className="cf-count">{totalFiles}</span>
          </Link>
          {(mediaCount > 0 || paused) && (
            <button type="button" className="btn btn-outline" onClick={togglePause} disabled={pausing || busy === "delete-campaign"}>
              {pausing ? <Spinner size={15} /> : <Icon name={paused ? "play" : "pause"} size={15} />}
              {paused ? "Reprendre la campagne" : "Mettre en pause"}
            </button>
          )}
          <ClipioCompanion
            label="Demander à Clipio"
            size="compact"
            side="bottom"
            align="end"
            title="Clipio veille sur ce projet"
            description="Ajoute tes vidéos dans la médiathèque, je classe tout et je prépare les meilleurs clips."
            tips={[
              "Dépose vidéos, musiques et briefs dans la médiathèque.",
              "Étoile les vidéos que tu veux mettre en avant.",
              "Ajoute des vidéos de référence au brief.",
            ]}
            actions={[
              { label: "Ouvrir la médiathèque", hint: "Médias, favoris et briefs", href: `/studio/campaigns/${id}/media` },
              { label: "Ouvrir le chat", hint: "Parler à Clipio en direct", href: "/studio/chat" },
            ]}
          />
          <button
            type="button"
            className="btn btn-danger-ghost"
            onClick={removeCampaign}
            disabled={busy === "delete-campaign" || genActive}
          >
            <Icon name="trash" size={15} /> Supprimer le projet
          </button>
        </div>
      </header>

      <section className="card card-pad cf-gen">
        <div className="card-head">
          <span className="step-badge ok">
            <Icon name="sparkles" size={16} />
          </span>
          <div>
            <h2>Créer les clips</h2>
            <p>Clipio choisit tout automatiquement : accroches, B-rolls, musiques et effets sonores.</p>
          </div>
          <button
            type="button"
            className={`auto-mini ${autoActive ? "on" : ""}`}
            onClick={toggleAuto}
            disabled={autoBusy || paused}
            title={
              paused
                ? "Campagne en pause : reprenez-la pour activer l'agent automatique"
                : "L'agent automatique lance cette campagne chaque jour et prévient dès que les clips ≥ 90 sont prêts"
            }
          >
            <Icon name="clock" size={14} /> {autoActive ? "Agent auto activé" : "Activer l'agent auto"}
          </button>
        </div>

        {paused && (
          <p className="cf-warn">
            <Icon name="pause" size={15} /> Campagne en pause. Les générations et l'agent automatique sont suspendus.
          </p>
        )}

        {generation && !paused && (
          <div className="cf-gen-state">
            {generation.status === "error" ? (
              <>
                <p className="proj-error">
                  <Icon name="alert" size={15} /> {generation.error || "La création a échoué."}
                </p>
                <div className="cf-gen-actions">
                  <button type="button" className="btn btn-primary" onClick={retryGeneration} disabled={retryingGen}>
                    {retryingGen ? <Spinner size={15} /> : <Icon name="refresh" size={15} />} Relancer la création
                  </button>
                  <Link to={`/studio/campaigns/${id}/media`} className="btn btn-outline">
                    <Icon name="folderOpen" size={15} /> Ouvrir la médiathèque
                  </Link>
                </div>
              </>
            ) : generation.status === "done" ? (
              generationEmpty ? (
                <p className="proj-threshold">
                  <Icon name="alert" size={15} />{" "}
                  {/^Aucun clip au-dessus/i.test(generation.stage || "")
                    ? generation.stage
                    : "Aucun clip au-dessus du seuil qualité"}{" "}
                  · {totalCampaignClips > 0 ? "aucun clip retenu sur cette génération." : "aucun clip retenu, rien n'est publié."}
                </p>
              ) : (
                <p className="proj-done">
                  <Icon name="check" size={15} /> Clips prêts ·{" "}
                  <Link to={`/studio/session/${generation.id}`} className="link-inline">
                    ouvrir les clips
                  </Link>
                </p>
              )
            ) : (
              <>
                <div className="pipeline-head">
                  <span>{generation.stage || "En cours…"}</span>
                  <b>{generation.progress}%</b>
                </div>
                <div className="progress progress-lg">
                  <i style={{ width: `${Math.max(3, generation.progress)}%` }} />
                </div>
                <Link to={`/studio/session/${generation.id}`} className="link-inline">
                  Suivre la création →
                </Link>
              </>
            )}
          </div>
        )}

        {(() => {
          const gens = genList.filter((g) => g.clips > 0);
          if (gens.length <= 1) return null;
          const total = gens.reduce((n, g) => n + g.clips, 0);
          return (
            <div className="cf-gens">
              <b>Clips déjà prêts dans cette campagne ({total})</b>
              <ul>
                {gens.map((g) => (
                  <li key={g.id}>
                    <Link to={`/studio/session/${g.id}`} className="link-inline">
                      {g.clips} clip(s) · {new Date(g.createdAt || 0).toLocaleDateString("fr-FR")}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          );
        })()}

        {dirty && (
          <p className="cf-warn">
            <Icon name="alert" size={15} /> Brief modifié : enregistrez-le avant de créer les clips.
          </p>
        )}

        <div className="cf-gen-actions">
          <button
            type="button"
            className="btn btn-primary btn-lg"
            onClick={generate}
            disabled={generating || genActive || dirty || paused || mediaCount === 0}
          >
            <Icon name="sparkles" size={18} />
            {generating ? "Lancement…" : genActive ? "Création en cours…" : "Créer les clips"}
          </button>
          {paused ? (
            <small className="field-hint">Reprenez la campagne pour lancer une création.</small>
          ) : mediaCount === 0 ? (
            <small className="field-hint">
              Ajoutez au moins une vidéo dans la{" "}
              <Link to={`/studio/campaigns/${id}/media`} className="link-inline">
                médiathèque
              </Link>{" "}
              pour créer les clips.
            </small>
          ) : (
            <small className="field-hint">{mediaCount} vidéo(s) prête(s) dans la médiathèque.</small>
          )}
        </div>
      </section>

      {clips.length > 0 && (
        <section className="card card-pad cf-clips" aria-label="Clips du projet">
          <div className="card-head">
            <span className="step-badge ok">
              <Icon name="clips" size={16} />
            </span>
            <div>
              <h2>Clips du projet ({clips.length})</h2>
              <p>Ouvre un clip pour changer son montage : B-roll, habillage Opuscar et variante.</p>
            </div>
            {generation ? (
              <Link to={`/studio/session/${generation.id}`} className="btn btn-outline btn-sm">
                Ouvrir la session
              </Link>
            ) : null}
          </div>
          <div className="ax-clip-grid">
            {clips.map((cl) => (
              <ClipCard key={cl.id} clip={cl} onOpen={setOpenClip} />
            ))}
          </div>
        </section>
      )}

      <div className="cf-layout cf-layout-single">
        <div className="cf-layout-main">
          <form id="cf-brief" className="card card-pad cf-brief" onSubmit={saveBrief}>
            <div className="card-head">
              <span className="step-badge">
                <Icon name="edit" size={15} />
              </span>
              <div>
                <h2>Brief du projet</h2>
                <p>Mis à jour {timeAgo(c.updatedAt)}. Les briefs en fichier sont lus depuis la médiathèque.</p>
              </div>
            </div>
            <BriefFields form={form} onChange={onChange} />
            <div className="cf-save">
              <button type="submit" className="btn btn-primary" disabled={!dirty || saving}>
                <Icon name="check" size={16} /> {saving ? "Enregistrement…" : "Enregistrer le brief"}
              </button>
              {dirty ? <small className="cf-warn">Modifications non enregistrées</small> : <small className="field-hint">Brief à jour</small>}
            </div>
          </form>
        </div>
      </div>

      {openClip ? (
        <ClipModal
          clip={openClip}
          onClose={() => setOpenClip(null)}
          onUpdated={(u) => {
            setClips((cur) => cur.map((x) => (x.id === u.id ? { ...x, ...u } : x)));
            setOpenClip((cur) => (cur && cur.id === u.id ? { ...cur, ...u } : cur));
          }}
          onDeleted={(cid) => {
            setClips((cur) => cur.filter((x) => x.id !== cid));
            setOpenClip(null);
          }}
        />
      ) : null}
    </div>
  );
}
