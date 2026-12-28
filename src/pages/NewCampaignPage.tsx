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
      setError("Donnez un nom à la campagne (2 caractères minimum).");
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.campaigns.create({ ...formToBriefInput(form), name: form.name.trim() });
      toast(`Espace privé créé avec son brief.json`, "success");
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
            ← Campagnes
          </Link>
          <h1 className="page-title">Nouvelle campagne</h1>
          <p className="page-sub">
            Un espace <strong>privé</strong> (dossier logique <code>campaigns/&lt;slug&gt;/</code>) est créé dans le stockage
            du studio avec <code>raw/</code>, <code>refs/</code>, <code>proofs/</code> et un <code>brief.json</code>{" "}
            pré-rempli. Rien n'est publié dans le dépôt GitHub. Vous déposerez vos fichiers juste après.
          </p>
        </div>
      </div>

      <form onSubmit={submit} className="create-grid">
        <div className="create-main">
          <section className="card card-pad">
            <div className="card-head">
              <span className="step-badge">1</span>
              <div>
                <h2>Brief de la campagne</h2>
                <p>Tous ces champs sont écrits dans brief.json et restent modifiables sur la page de la campagne.</p>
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
                <code>brief.json</code> — brief de la campagne (base privée du studio)
              </li>
              <li>
                <code>raw/</code> — rushes (seul dossier lu avec le brief)
              </li>
              <li>
                <code>refs/</code> — références visuelles
              </li>
              <li>
                <code>renders/</code> — manifeste des rendus
              </li>
              <li>
                <code>proofs/</code> — preuves J+3
              </li>
            </ul>
            <div className="cf-badges">
              {form.strict && (
                <span className="cf-badge off">
                  <Icon name="shield" size={13} /> Campagne stricte
                </span>
              )}
              <span className={`cf-badge ${form.strict || form.noVoiceover ? "off" : "on"}`}>
                <Icon name={form.strict || form.noVoiceover ? "shield" : "zap"} size={13} />
                {form.strict || form.noVoiceover ? "Sans voix-off" : "Voix-off IA autorisée"}
              </span>
              {form.cpm.trim() !== "" && <span className="cf-badge">CPM {form.cpm} €</span>}
            </div>
            {error && (
              <p className="form-error">
                <Icon name="alert" size={15} /> {error}
              </p>
            )}
            <button type="submit" className="btn btn-primary btn-block" disabled={submitting}>
              {submitting ? "Création dans le stockage privé…" : "Créer la campagne"}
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
