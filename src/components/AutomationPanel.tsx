import React, { useEffect, useState } from "react";
import { api, ApiError } from "../lib/api";
import { Icon, Spinner, timeAgo, useToast } from "../lib/ui";
import type { AutomationState } from "../shared/types";
import "./automation.css";

function formatDate(ms: number | null | undefined): string {
  if (!ms) return "—";
  try {
    return new Date(ms).toLocaleString("fr-FR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  } catch {
    return "—";
  }
}

function emailLabel(email: AutomationState["notifications"][number]["email"]): { text: string; cls: string } | null {
  if (!email) return null;
  if (email.status === "sent") return { text: `Email envoyé${email.to ? ` à ${email.to}` : ""}`, cls: "ok" };
  if (email.status === "failed") return { text: `Email en échec${email.error ? ` : ${email.error}` : ""}`, cls: "err" };
  return { text: `Email non envoyé${email.error ? ` (${email.error})` : ""}`, cls: "" };
}

function telegramLabel(
  telegram: AutomationState["notifications"][number]["telegram"],
): { text: string; cls: string } | null {
  if (!telegram || telegram.status === "skipped") return null;
  if (telegram.status === "sent") return { text: `Telegram envoyé${telegram.to ? ` (chat ${telegram.to})` : ""}`, cls: "ok" };
  return { text: `Telegram en échec${telegram.error ? ` : ${telegram.error}` : ""}`, cls: "err" };
}

export default function AutomationPanel({
  state,
  onState,
}: {
  state: AutomationState | null;
  onState: (s: AutomationState) => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState("");
  const [quality, setQuality] = useState("90");
  const [email, setEmail] = useState("");
  const [telegramChat, setTelegramChat] = useState("");

  useEffect(() => {
    if (!state) return;
    setQuality(String(state.qualityMin));
    setEmail(state.notifyEmail || "");
    setTelegramChat(state.notifyTelegramChatId || "");
  }, [state?.qualityMin, state?.notifyEmail, state?.notifyTelegramChatId]);

  if (!state) {
    return (
      <section className="auto-panel">
        <div className="auto-head">
          <div className="auto-title-row">
            <span className="auto-ico">
              <Icon name="clock" size={19} />
            </span>
            <div>
              <div className="auto-title">Agent automatique</div>
              <div className="auto-sub">Chargement de l'état de l'agent…</div>
            </div>
          </div>
        </div>
      </section>
    );
  }

  const activeList = state.campaigns.filter((c) => c.active);
  const readyCount = activeList.filter((c) => c.rawVideos > 0).length;

  async function toggleEnabled() {
    if (!state || busy) return;
    setBusy("toggle");
    try {
      const next = !state.enabled;
      const res = await api.automation.update({ enabled: next });
      onState(res.state);
      toast(next ? "Agent automatique activé : production quotidienne en marche." : "Agent automatique mis sur OFF.", "success");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Modification impossible.", "error");
    } finally {
      setBusy("");
    }
  }

  async function saveConfig(e: React.FormEvent) {
    e.preventDefault();
    if (!state || busy) return;
    const q = Math.max(0, Math.min(100, Math.round(Number(quality))));
    if (!Number.isFinite(q)) {
      toast("Seuil qualité invalide (0 à 100).", "error");
      return;
    }
    setBusy("save");
    try {
      const res = await api.automation.update({
        qualityMin: q,
        notifyEmail: email.trim(),
        notifyTelegramChatId: telegramChat.trim(),
      });
      onState(res.state);
      toast("Réglages enregistrés.", "success");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Enregistrement impossible.", "error");
    } finally {
      setBusy("");
    }
  }

  async function runNow() {
    if (busy) return;
    setBusy("run");
    try {
      const res = await api.automation.run();
      onState(res.state);
      const r = res.result;
      if (r.skipped === "disabled") toast("L'agent est sur OFF : activez-le d'abord.", "error");
      else if (r.skipped === "no-campaigns") toast("Aucune campagne active : activez au moins une campagne.", "error");
      else if (r.ok && r.launched.length) toast(`${r.launched.length} campagne(s) lancée(s) pour la production.`, "success");
      else if (!r.ok) toast(r.detail || "Le moteur de rendu n'a pas pu démarrer.", "error");
      else toast(r.detail || "Aucune campagne lancée.", "error");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Lancement impossible.", "error");
    } finally {
      setBusy("");
    }
  }

  async function sendTest() {
    if (busy) return;
    setBusy("test");
    try {
      const res = await api.automation.testEmail();
      onState(res.state);
      const mail = res.notification.email;
      const tg = res.notification.telegram;
      const tgNote =
        tg?.status === "sent" ? " Telegram envoyé." : tg?.status === "failed" ? ` Telegram en échec : ${tg.error || "raison inconnue"}.` : "";
      if (mail?.status === "sent") toast(`Message de test envoyé par email à ${mail.to}.${tgNote}`, tg?.status === "failed" ? "info" : "success");
      else if (mail?.status === "failed") toast(`Test enregistré dans le studio, email en échec : ${mail.error || "raison inconnue"}${tgNote}`, "error");
      else toast(`Test enregistré dans le studio (email non configuré).${tgNote}`, tg?.status === "failed" ? "info" : "success");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Test impossible.", "error");
    } finally {
      setBusy("");
    }
  }

  const last = state.lastRun;
  const notes = state.notifications.slice(0, 5);

  return (
    <section className={`auto-panel ${state.enabled ? "is-on" : ""}`}>
      <div className="auto-head">
        <div className="auto-title-row">
          <span className="auto-ico">
            <Icon name="clock" size={19} />
          </span>
          <div>
            <div className="auto-title">Agent automatique</div>
            <div className="auto-sub">
              Chaque jour à 7 h (Paris), même studio fermé : l'agent lance les campagnes actives, garde uniquement les
              clips à <b>{state.qualityMin}/100</b> minimum et t'envoie un message quand c'est prêt.
            </div>
          </div>
        </div>
        <div className="auto-switch-row">
          <span className={`auto-switch-label ${state.enabled ? "on" : ""}`}>{state.enabled ? "ON" : "OFF"}</span>
          <button
            type="button"
            role="switch"
            aria-checked={state.enabled}
            aria-label={state.enabled ? "Désactiver l'agent automatique" : "Activer l'agent automatique"}
            className={`auto-switch ${state.enabled ? "on" : ""}`}
            disabled={busy === "toggle"}
            onClick={toggleEnabled}
          >
            <i />
          </button>
        </div>
      </div>

      <form onSubmit={saveConfig}>
        <div className="auto-grid">
          <label className="auto-field">
            <span>Seuil qualité (0–100)</span>
            <input
              type="number"
              min={0}
              max={100}
              step={1}
              value={quality}
              onChange={(e) => setQuality(e.target.value)}
              disabled={busy === "save"}
            />
            <small>Seuls les clips au-dessus de ce score sont gardés. 90 par défaut.</small>
          </label>
          <label className="auto-field">
            <span>Email des messages</span>
            <input
              type="email"
              value={email}
              placeholder="ton@email.com"
              onChange={(e) => setEmail(e.target.value)}
              disabled={busy === "save"}
            />
            <small>
              {state.emailConfigured
                ? `Envoi activé via ${state.emailFrom}. Laisse vide pour utiliser l'adresse par défaut.`
                : "Service email non configuré : les messages restent dans le studio."}
            </small>
          </label>
          <label className="auto-field">
            <span>Chat ID Telegram</span>
            <input
              value={telegramChat}
              placeholder="ex. 123456789"
              onChange={(e) => setTelegramChat(e.target.value)}
              disabled={busy === "save"}
            />
            <small>
              {!state.telegramBotConfigured
                ? "Bot assistant non configuré : ajoutez TELEGRAM_BOT_TOKEN dans les variables d'environnement Vercel."
                : state.telegramConfigured
                  ? "Bot assistant prêt : messages et test partent aussi sur Telegram."
                  : "Jeton du bot présent : indiquez le chat ID qui reçoit les messages."}
            </small>
          </label>
        </div>
        <div className="auto-actions">
          <button type="submit" className="btn btn-soft btn-xs" disabled={busy === "save"}>
            {busy === "save" ? <Spinner size={13} /> : <Icon name="check" size={14} />} Enregistrer
          </button>
          <button type="button" className="btn btn-primary btn-xs" disabled={busy === "run" || !state.enabled} onClick={runNow}>
            {busy === "run" ? <Spinner size={13} /> : <Icon name="sparkles" size={14} />} Lancer maintenant
          </button>
          <button type="button" className="btn btn-soft btn-xs" disabled={busy === "test"} onClick={sendTest}>
            {busy === "test" ? <Spinner size={13} /> : <Icon name="bolt" size={14} />} Envoyer un test
          </button>
        </div>
      </form>

      <div className="auto-status">
        <b>{activeList.length}</b> campagne{activeList.length > 1 ? "s" : ""} active{activeList.length > 1 ? "s" : ""} pour
        l'agent{activeList.length > 0 ? ` (${readyCount} avec des vidéos prêtes)` : ""}
        {state.campaigns.length === 0 ? " — créez une campagne puis activez son bouton « Auto quotidien »." : ""}
        {state.campaigns.length > 0 && activeList.length === 0 ? " — activez une campagne avec le bouton « Auto quotidien » dans la liste ci-dessous." : ""}
        <br />
        {last ? (
          <>
            Dernier passage : <b>{formatDate(last.at)}</b> ({last.reason === "cron" ? "quotidien" : "manuel"}) —{" "}
            {last.launched.length > 0
              ? `${last.launched.length} campagne(s) lancée(s)`
              : last.skipped === "disabled"
                ? "agent sur OFF"
                : last.detail || "aucune campagne lancée"}
            {!last.ok && last.detail ? (
              <>
                {" "}
                <span className="auto-err">— {last.detail}</span>
              </>
            ) : null}
          </>
        ) : (
          <>Aucun passage pour l'instant. Le premier lancement automatique aura lieu au prochain créneau quotidien.</>
        )}
      </div>

      {notes.length > 0 && (
        <div className="auto-notes">
          <div className="auto-notes-title">Derniers messages</div>
          {notes.map((n) => {
            const mail = emailLabel(n.email);
            const tg = telegramLabel(n.telegram);
            return (
              <div key={n.id} className="auto-note">
                <div className="auto-note-top">
                  <span className="auto-note-title">{n.title}</span>
                  <span className="auto-note-time">{timeAgo(n.at)}</span>
                </div>
                {n.body && <div className="auto-note-body">{n.body}</div>}
                {mail && <div className={`auto-note-mail ${mail.cls}`}>{mail.text}</div>}
                {tg && <div className={`auto-note-mail ${tg.cls}`}>{tg.text}</div>}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
