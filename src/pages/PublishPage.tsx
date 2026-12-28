import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError, type SettingsResponse } from "../lib/api";
import { Icon, Spinner, formatDate, formatDuration, timeAgo, useToast } from "../lib/ui";
import type { PostizIntegration, ScheduledPost } from "../shared/types";

export function providerLabel(identifier?: string | null): string {
  if (!identifier) return "Réseau";
  const map: Record<string, string> = {
    tiktok: "TikTok",
    "tiktok-business": "TikTok Business",
    instagram: "Instagram",
    "instagram-standalone": "Instagram",
    facebook: "Facebook",
    youtube: "YouTube",
    x: "X (Twitter)",
    linkedin: "LinkedIn",
    "linkedin-page": "LinkedIn Page",
    threads: "Threads",
    pinterest: "Pinterest",
    bluesky: "Bluesky",
    telegram: "Telegram",
    reddit: "Reddit",
    mastodon: "Mastodon",
    discord: "Discord",
    slack: "Slack",
  };
  return map[identifier] || identifier;
}

function channelInitials(c: PostizIntegration): string {
  return providerLabel(c.identifier).replace(/[^A-Za-zÀ-ÿ]/g, "").slice(0, 2).toUpperCase() || "SO";
}

const POST_STATUS: Record<string, { label: string; cls: string }> = {
  scheduled: { label: "Programmé", cls: "pill-run" },
  published: { label: "Publié", cls: "pill-ok" },
  error: { label: "Erreur", cls: "pill-err" },
};

export default function PublishPage() {
  const toast = useToast();
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [posts, setPosts] = useState<ScheduledPost[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [editing, setEditing] = useState(false);
  const [base, setBase] = useState("https://api.postiz.com");
  const [key, setKey] = useState("");
  const [testing, setTesting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [formError, setFormError] = useState("");

  const load = useCallback(async () => {
    try {
      const [s, p] = await Promise.all([api.settings.get(), api.posts.list()]);
      setSettings(s);
      setPosts(p.posts);
      setError("");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Impossible de charger la page.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function connectPostiz() {
    if (testing) return;
    setFormError("");
    if (!key.trim() && !settings?.hasPostizKey) {
      setFormError("Collez votre clé API Postiz (Paramètres → Developers → Public API).");
      return;
    }
    if (!/^https?:\/\//i.test(base.trim())) {
      setFormError("L'adresse de Postiz doit commencer par https://");
      return;
    }
    setTesting(true);
    try {
      const res = await api.postiz.test({ postizBase: base.trim(), postizKey: key.trim() || undefined });
      const fresh = await api.settings.get();
      setSettings(fresh);
      setEditing(false);
      setKey("");
      toast(
        res.channels.length > 0
          ? `Postiz connecté : ${res.channels.length} chaîne(s) disponible(s).`
          : "Postiz connecté, mais aucune chaîne connectée dans Postiz pour l'instant.",
        "success",
      );
    } catch (e) {
      setFormError(e instanceof ApiError ? e.message : "Connexion Postiz impossible.");
    } finally {
      setTesting(false);
    }
  }

  async function refreshChannels() {
    setRefreshing(true);
    try {
      const res = await api.postiz.test({});
      const fresh = await api.settings.get();
      setSettings(fresh);
      toast(`Liste actualisée : ${res.channels.length} chaîne(s).`, "success");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Actualisation impossible.", "error");
    } finally {
      setRefreshing(false);
    }
  }

  async function disconnect() {
    if (!window.confirm("Déconnecter Postiz de CLIP & GO ? Votre clé API sera supprimée du studio.")) return;
    try {
      const fresh = await api.settings.put({ clearPostizKey: true });
      setSettings(fresh);
      setEditing(false);
      toast("Postiz déconnecté.", "success");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Déconnexion impossible.", "error");
    }
  }

  function startEdit() {
    setBase(settings?.postizBase || "https://api.postiz.com");
    setKey("");
    setFormError("");
    setEditing(true);
  }

  const configured = !!settings?.hasPostizKey;
  const channels = settings?.channels || [];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="kicker">Studio · Publier</span>
          <h1 className="page-title">Publication &amp; Postiz</h1>
          <p className="page-sub">
            Connectez Postiz une fois, puis programmez vos clips sur TikTok, Instagram, YouTube, X, LinkedIn et plus.
          </p>
        </div>
        <Link to="/studio/connect" className="btn btn-outline">
          <Icon name="plug" size={17} /> Guide par réseau
        </Link>
      </div>

      {error && (
        <div className="alert alert-err">
          <Icon name="alert" size={16} /> {error}
        </div>
      )}

      <div className="pub-grid">
        {/* Connexion Postiz */}
        <section className="card card-pad">
          <div className="pub-card-head">
            <div className="pub-title">
              <span className={`pub-logo ${configured ? "on" : ""}`}>P</span>
              <div>
                <h2>Connexion Postiz</h2>
                <p>Le facteur open-source qui publie sur tous vos réseaux.</p>
              </div>
            </div>
            {configured && !editing && (
              <span className="pill pill-ok">
                <span className="pill-dot" /> Connecté
              </span>
            )}
          </div>

          {loading ? (
            <div className="pub-loading">
              <Spinner size={18} /> Chargement…
            </div>
          ) : configured && !editing ? (
            <>
              <div className="pub-info-row">
                <span>Adresse API</span>
                <code>{settings?.postizBase}</code>
              </div>
              <div className="pub-info-row">
                <span>Dernier test</span>
                <b>{settings?.lastPostizTest ? timeAgo(settings.lastPostizTest) : "—"}</b>
              </div>

              <div className="pub-channels-head">
                <h3>Chaînes disponibles ({channels.length})</h3>
                <button className="link-btn" onClick={refreshChannels} disabled={refreshing}>
                  {refreshing ? <Spinner size={13} /> : <Icon name="refresh" size={14} />} Actualiser
                </button>
              </div>
              {channels.length === 0 ? (
                <div className="alert alert-info">
                  <Icon name="alert" size={16} />
                  <div>
                    <b>Aucune chaîne connectée dans Postiz.</b>
                    <p>
                      Ouvrez votre espace Postiz, ajoutez vos réseaux (TikTok, Instagram, YouTube…), puis cliquez sur
                      « Actualiser ».
                    </p>
                  </div>
                </div>
              ) : (
                <div className="channel-chips">
                  {channels.map((c) => (
                    <div key={c.id} className={`channel-chip ${c.disabled ? "disabled" : ""}`}>
                      <span className="channel-avatar">{channelInitials(c)}</span>
                      <span>
                        <b>{c.name || providerLabel(c.identifier)}</b>
                        <small>{providerLabel(c.identifier)}</small>
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <div className="pub-actions">
                <button className="btn btn-ghost btn-sm" onClick={startEdit}>
                  <Icon name="edit" size={15} /> Modifier la clé
                </button>
                <button className="btn btn-danger-ghost btn-sm" onClick={disconnect}>
                  <Icon name="trash" size={15} /> Déconnecter
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="alert alert-info">
                <Icon name="plug" size={16} />
                <div>
                  <b>Deux façons d'utiliser Postiz</b>
                  <p>
                    <b>Postiz Cloud</b> (le plus simple) : créez votre compte sur platform.postiz.com, connectez vos
                    réseaux, puis copiez votre clé dans <i>Settings → Developers → Public API</i> (offre Standard ou
                    supérieure requise pour l'API).
                    <br />
                    <b>Postiz self-hosted</b> : votre propre instance (Docker). Indiquez son adresse et la clé API de
                    votre compte.
                  </p>
                </div>
              </div>

              <label className="field">
                <span>Adresse de Postiz</span>
                <input
                  value={base}
                  onChange={(e) => setBase(e.target.value)}
                  placeholder="https://api.postiz.com"
                  spellCheck={false}
                />
                <small className="field-hint">
                  Cloud : <code>https://api.postiz.com</code> · Self-hosted : <code>https://votre-postiz.exemple.com</code>{" "}
                  (CLIP &amp; GO ajoute <code>/public/v1</code> si besoin).
                </small>
              </label>
              <label className="field">
                <span>Clé API Postiz</span>
                <input
                  type="password"
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                  placeholder={settings?.hasPostizKey ? "Laisser vide pour garder la clé enregistrée" : "Votre clé API publique Postiz"}
                  autoComplete="off"
                />
                <small className="field-hint">La clé reste chiffrée côté serveur dans Cloudflare D1 et n'est jamais renvoyée au navigateur.</small>
              </label>

              {formError && (
                <div className="alert alert-err">
                  <Icon name="alert" size={16} /> {formError}
                </div>
              )}

              <div className="pub-actions">
                <button className="btn btn-primary btn-sm" onClick={connectPostiz} disabled={testing}>
                  {testing ? <Spinner size={15} /> : <Icon name="check" size={16} />} Tester et enregistrer
                </button>
                {configured && (
                  <button className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>
                    Annuler
                  </button>
                )}
                <Link to="/studio/connect" className="link-btn">
                  Où trouver ma clé ? <Icon name="arrow" size={13} />
                </Link>
              </div>
            </>
          )}
        </section>

        {/* File de publication */}
        <section className="card card-pad">
          <div className="pub-card-head">
            <div className="pub-title">
              <span className="pub-logo"><Icon name="calendar" size={20} /></span>
              <div>
                <h2>File de publication</h2>
                <p>Les clips envoyés à Postiz depuis le studio.</p>
              </div>
            </div>
            <button className="btn btn-ghost btn-xs" onClick={load}>
              <Icon name="refresh" size={14} /> Rafraîchir
            </button>
          </div>

          {posts === null ? (
            <div className="pub-loading">
              <Spinner size={18} /> Chargement…
            </div>
          ) : posts.length === 0 ? (
            <div className="empty empty-sm">
              <span className="empty-icon"><Icon name="calendar" size={24} /></span>
              <h3>Aucune publication pour l'instant</h3>
              <p>Ouvrez un clip depuis la bibliothèque et cliquez sur « Publier » pour le programmer ou l'envoyer maintenant.</p>
              <Link to="/studio/library" className="btn btn-soft btn-sm">
                <Icon name="film" size={15} /> Aller à la bibliothèque
              </Link>
            </div>
          ) : (
            <div className="pub-posts">
              {posts.map((po) => {
                const st = POST_STATUS[po.status] || { label: po.status, cls: "pill-muted" };
                return (
                  <article key={po.id} className="pub-post">
                    <div className="pub-post-cover">
                      {po.clipCover ? <img src={po.clipCover} alt="" loading="lazy" /> : <Icon name="film" size={20} />}
                    </div>
                    <div className="pub-post-body">
                      <div className="pub-post-top">
                        <b>{po.clipTitle || "Clip"}</b>
                        <span className={`pill ${st.cls}`}>
                          <span className="pill-dot" /> {st.label}
                        </span>
                      </div>
                      <p className="pub-post-content">{po.content}</p>
                      {po.error && (
                        <p className="pub-post-error">
                          <Icon name="alert" size={13} /> {po.error}
                        </p>
                      )}
                      <div className="pub-post-meta">
                        <span className="mini-tag">{providerLabel(po.provider)}</span>
                        {po.integrationName && <span>{po.integrationName}</span>}
                        <span className="pub-post-date">
                          <Icon name="clock" size={13} /> {formatDate(po.scheduledAt)}
                        </span>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <section className="card card-pad pub-how">
        <h2>Comment programmer un clip ?</h2>
        <ol>
          <li>
            <b>Créez vos clips</b> dans l'onglet Créer et attendez la fin du rendu.
          </li>
          <li>
            <b>Ouvrez un clip</b> dans la bibliothèque, vérifiez le titre et la légende.
          </li>
          <li>
            <b>Cliquez sur « Publier »</b>, choisissez la chaîne (TikTok, Reels, Shorts…) et l'heure, puis envoyez à
            Postiz. Le clip apparaît dans la file ci-dessus.
          </li>
        </ol>
      </section>
    </div>
  );
}
