import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { Icon, useToast } from "../lib/ui";
import BriefFields, { DEFAULT_BRIEF_FORM, formToBriefInput, type BriefForm } from "../components/BriefFields";

export default function NewCampaignPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const [form, setForm] = useState<BriefForm>(DEFAULT_BRIEF_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const onChange = (patch: Partial<BriefForm>) => setForm((f) => ({ ...f, ...patch }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError("");
    if (form.name.trim().length < 2) {
      setError("Donnez un nom à votre projet (2 caractères minimum).");
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.campaigns.create({ ...formToBriefInput(form), name: form.name.trim() });
      toast("Projet créé avec son brief", "success");
      navigate(`/studio/campaigns/${res.campaign.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Création impossible. Réessayez.");
      setSubmitting(false);
    }
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <Link to="/studio/campaigns" className="kicker kicker-link">
            ← Projets
          </Link>
          <h1 className="page-title">Nouveau projet</h1>
          <p className="page-sub">
            Donnez un nom et un style à votre projet. Vous déposerez ensuite vos vidéos, vos photos et votre musique dans
            l'espace privé du projet, puis un clic créera les clips.
          </p>
        </div>
      </div>

      <form onSubmit={submit} className="create-grid">
        <div className="create-main">
          <section className="card card-pad">
            <div className="card-head">
              <span className="step-badge">1</span>
              <div>
                <h2>Brief du projet</h2>
                <p>Tous ces champs restent modifiables sur la page du projet.</p>
              </div>
            </div>
            <BriefFields form={form} onChange={onChange} />
          </section>
        </div>

        <aside className="create-side">
          <div className="card card-pad cf-recap">
            <h3>Ce qui sera créé</h3>
            <ul className="cf-tree">
              <li>
                <code>brief.json</code> — nom, brief, style, musique
              </li>
              <li>
                <code>raw/</code> — vidéos, photos et musique du projet
              </li>
              <li>
                <code>clips</code> — générés en un clic (montage, habillage, motion captions, design)
              </li>
            </ul>
            <div className="cf-badges">
              <span className="cf-badge off">
                <Icon name="bolt" size={13} /> {form.music.trim() ? "Musique du projet" : "Sans musique · son tendance TikTok"}
              </span>
            </div>
            {error && (
              <p className="form-error">
                <Icon name="alert" size={15} /> {error}
              </p>
            )}
            <button type="submit" className="btn btn-primary btn-block" disabled={submitting}>
              {submitting ? "Création du projet…" : "Créer le projet"}
            </button>
            <Link to="/studio/campaigns" className="btn btn-ghost btn-block">
              Annuler
            </Link>
          </div>
        </aside>
      </form>
    </div>
  );
}
