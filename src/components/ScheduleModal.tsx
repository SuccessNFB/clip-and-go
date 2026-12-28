import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { ClipWithProject, PostizIntegration } from "../shared/types";
import { api, ApiError } from "../lib/api";
import { Icon, Modal, Spinner, useToast } from "../lib/ui";

function providerLabel(identifier: string): string {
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

function defaultWhen(): string {
  const d = new Date(Date.now() + 60 * 60 * 1000);
  d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5, 0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function ScheduleModal({
  clip,
  onClose,
  onScheduled,
}: {
  clip: ClipWithProject | null;
  onClose: () => void;
  onScheduled?: () => void;
}) {
  const toast = useToast();
  const [channels, setChannels] = useState<PostizIntegration[]>([]);
  const [loading, setLoading] = useState(false);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [integrationId, setIntegrationId] = useState("");
  const [content, setContent] = useState("");
  const [mode, setMode] = useState<"now" | "later">("now");
  const [when, setWhen] = useState(defaultWhen());
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  const initialContent = useMemo(() => {
    if (!clip) return "";
    const tags = (clip.hashtags || []).map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" ");
    return [clip.caption || clip.hook || clip.title, tags].filter(Boolean).join("\n\n");
  }, [clip]);

  useEffect(() => {
    if (!clip) return;
    setContent(initialContent);
    setError("");
    setMode("now");
    setWhen(defaultWhen());
    setLoading(true);
    api.settings
      .get()
      .then((s) => {
        setConfigured(s.hasPostizKey);
        setChannels(s.channels || []);
        const firstActive = (s.channels || []).find((c) => !c.disabled);
        setIntegrationId(firstActive?.id || "");
      })
      .catch(() => {
        setConfigured(false);
        setChannels([]);
      })
      .finally(() => setLoading(false));
  }, [clip, initialContent]);

  if (!clip) return null;

  async function refreshChannels() {
    setLoading(true);
    setError("");
    try {
      const s = await api.settings.get();
      setConfigured(s.hasPostizKey);
      setChannels(s.channels || []);
      const firstActive = (s.channels || []).find((c) => !c.disabled);
      if (!integrationId && firstActive) setIntegrationId(firstActive.id);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Impossible de charger les chaînes.");
    } finally {
      setLoading(false);
    }
  }

  async function submit() {
    if (!clip) return;
    if (!integrationId) {
      setError("Choisissez la chaîne sur laquelle publier.");
      return;
    }
    if (!content.trim()) {
      setError("La légende ne peut pas être vide.");
      return;
    }
    let scheduledAt: string | null = null;
    if (mode === "later") {
      const d = new Date(when);
      if (Number.isNaN(d.getTime())) {
        setError("Choisissez une date de publication valide.");
        return;
      }
      if (d.getTime() < Date.now() + 60 * 1000) {
        setError("Choisissez une date dans le futur (ou choisissez « Publier maintenant »).");
        return;
      }
      scheduledAt = d.toISOString();
    }
    setSending(true);
    setError("");
    try {
      await api.postiz.schedule({ clipId: clip.id, integrationId, content: content.trim(), scheduledAt });
      toast(mode === "now" ? "Clip envoyé à Postiz pour publication immédiate." : "Publication programmée dans Postiz.", "success");
      onScheduled?.();
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Envoi à Postiz impossible.");
    } finally {
      setSending(false);
    }
  }

  return (
    <Modal open={!!clip} onClose={onClose}>
      <div className="sched">
        <span className="kicker">Postiz</span>
        <h2>Publier « {clip.title} »</h2>

        {loading && configured === null ? (
          <div className="sched-loading">
            <Spinner size={20} /> Chargement des chaînes…
          </div>
        ) : !configured ? (
          <div className="sched-empty">
            <div className="alert alert-info">
              <Icon name="plug" size={16} />
              <div>
                <b>Postiz n'est pas encore connecté.</b>
                <p>
                  Ajoutez votre clé API Postiz (Cloud ou self-hosted) dans l'onglet Publier, puis revenez programmer ce
                  clip. Vous pouvez aussi télécharger le MP4 et publier manuellement.
                </p>
              </div>
            </div>
            <div className="sched-empty-actions">
              <Link to="/studio/publish" className="btn btn-primary btn-sm" onClick={onClose}>
                <Icon name="plug" size={16} /> Connecter Postiz
              </Link>
              <Link to="/studio/connect" className="btn btn-ghost btn-sm" onClick={onClose}>
                Voir le guide par réseau
              </Link>
            </div>
          </div>
        ) : channels.length === 0 ? (
          <div className="sched-empty">
            <div className="alert alert-info">
              <Icon name="alert" size={16} />
              <div>
                <b>Aucune chaîne connectée dans Postiz.</b>
                <p>
                  Ouvrez votre espace Postiz, connectez au moins un réseau (TikTok, Instagram, YouTube…), puis actualisez
                  cette liste.
                </p>
              </div>
            </div>
            <div className="sched-empty-actions">
              <button className="btn btn-primary btn-sm" onClick={refreshChannels} disabled={loading}>
                <Icon name="refresh" size={16} /> Actualiser les chaînes
              </button>
              <Link to="/studio/connect" className="btn btn-ghost btn-sm" onClick={onClose}>
                Comment brancher chaque réseau
              </Link>
            </div>
          </div>
        ) : (
          <>
            <div className="field">
              <span>Chaîne de destination</span>
              <div className="channel-list">
                {channels.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`channel-opt ${integrationId === c.id ? "active" : ""} ${c.disabled ? "disabled" : ""}`}
                    onClick={() => !c.disabled && setIntegrationId(c.id)}
                    disabled={c.disabled}
                  >
                    <span className="channel-avatar">{providerLabel(c.identifier).slice(0, 2)}</span>
                    <span className="channel-text">
                      <b>{c.name || providerLabel(c.identifier)}</b>
                      <small>{providerLabel(c.identifier)}{c.disabled ? " · désactivée" : ""}</small>
                    </span>
                    {integrationId === c.id && <Icon name="check" size={16} />}
                  </button>
                ))}
              </div>
              <button className="link-btn" onClick={refreshChannels} disabled={loading}>
                <Icon name="refresh" size={13} /> Actualiser
              </button>
            </div>

            <label className="field">
              <span>Légende publiée</span>
              <textarea rows={5} value={content} onChange={(e) => setContent(e.target.value)} maxLength={2200} />
              <small className="field-hint">{content.length} / 2200 caractères</small>
            </label>

            <div className="seg sched-mode">
              <button type="button" className={`seg-btn ${mode === "now" ? "active" : ""}`} onClick={() => setMode("now")}>
                <Icon name="zap" size={15} /> Publier maintenant
              </button>
              <button type="button" className={`seg-btn ${mode === "later" ? "active" : ""}`} onClick={() => setMode("later")}>
                <Icon name="clock" size={15} /> Programmer
              </button>
            </div>
            {mode === "later" && (
              <label className="field">
                <span>Date et heure de publication</span>
                <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
              </label>
            )}

            {error && (
              <div className="alert alert-err">
                <Icon name="alert" size={16} /> {error}
              </div>
            )}

            <button className="btn btn-primary btn-lg btn-block" onClick={submit} disabled={sending}>
              {sending ? <Spinner size={18} /> : <Icon name="calendar" size={18} />}{" "}
              {mode === "now" ? "Envoyer à Postiz maintenant" : "Programmer dans Postiz"}
            </button>
          </>
        )}
      </div>
    </Modal>
  );
}
