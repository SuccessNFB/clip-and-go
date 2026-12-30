// Bot assistant Telegram (Bot API officielle) : envoie les messages de l'agent automatique
// et permet d'envoyer un clip précis depuis sa fiche. Aucun autre canal n'est modifié.

import type { Bindings } from "./env";
import { str } from "./util";

export interface TelegramStatus {
  status: "sent" | "skipped" | "failed";
  to?: string;
  error?: string;
}

export interface TelegramConfig {
  token: string;
  chatId: string;
}

/** Jeton du bot (variable d'environnement) + chat cible (réglage studio ou variable d'environnement). */
export function telegramConfig(env: Bindings, settings: Record<string, string>): TelegramConfig | null {
  const token = str(env.TELEGRAM_BOT_TOKEN).trim();
  if (!token) return null;
  const chatId = str(settings.automation_telegram_chat_id).trim() || str(env.TELEGRAM_CHAT_ID).trim();
  if (!chatId) return null;
  return { token, chatId };
}

export function telegramBotConfigured(env: Bindings): boolean {
  return Boolean(str(env.TELEGRAM_BOT_TOKEN).trim());
}

export function telegramChatId(env: Bindings, settings: Record<string, string>): string {
  return str(settings.automation_telegram_chat_id).trim() || str(env.TELEGRAM_CHAT_ID).trim();
}

async function telegramCall(
  cfg: TelegramConfig,
  method: string,
  payload: Record<string, unknown>,
): Promise<{ ok: boolean; error?: string; result?: unknown }> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${cfg.token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: cfg.chatId, ...payload }),
    });
    const data = (await res.json().catch(() => null)) as { ok?: boolean; description?: string; result?: unknown } | null;
    if (!res.ok || !data?.ok) {
      const detail = data?.description ? ` : ${String(data.description).slice(0, 200)}` : "";
      return { ok: false, error: `Telegram ${res.status}${detail}` };
    }
    return { ok: true, result: data.result };
  } catch (e) {
    return { ok: false, error: (e as Error)?.message || "envoi Telegram impossible" };
  }
}

/** Envoie un message texte au chat configuré. Sans jeton ou sans chat : ignoré sans appel réseau. */
export async function sendTelegramMessage(
  env: Bindings,
  settings: Record<string, string>,
  text: string,
): Promise<TelegramStatus> {
  const token = str(env.TELEGRAM_BOT_TOKEN).trim();
  if (!token) return { status: "skipped", error: "TELEGRAM_BOT_TOKEN manquant" };
  const cfg = telegramConfig(env, settings);
  if (!cfg) return { status: "skipped", error: "chat Telegram non configuré" };
  const res = await telegramCall(cfg, "sendMessage", {
    text: String(text || "").slice(0, 4096),
    disable_web_page_preview: true,
  });
  return res.ok ? { status: "sent", to: cfg.chatId } : { status: "failed", to: cfg.chatId, error: res.error };
}

export interface ClipTelegramResult {
  ok: boolean;
  configured: boolean;
  mode?: "video" | "message";
  error?: string;
  warning?: string;
}

/** Envoie un clip sur Telegram : la vidéo (URL publique de la release) puis, à défaut, un message avec le lien. */
export async function sendClipToTelegram(
  env: Bindings,
  settings: Record<string, string>,
  clip: { title?: string; hook?: string; caption?: string; hashtags?: string[]; videoUrl?: string | null; coverUrl?: string | null },
  videoUrl: string | null,
  projectTitle?: string,
): Promise<ClipTelegramResult> {
  const url = str(videoUrl).trim();
  if (!url) return { ok: false, configured: false, error: "Ce clip n'a pas encore de fichier vidéo." };
  if (!str(env.TELEGRAM_BOT_TOKEN).trim()) {
    return {
      ok: false,
      configured: false,
      error: "Bot Telegram non configuré : ajoutez TELEGRAM_BOT_TOKEN dans les variables d'environnement Vercel.",
    };
  }
  const cfg = telegramConfig(env, settings);
  if (!cfg) {
    return {
      ok: false,
      configured: false,
      error: "Chat Telegram non configuré : indiquez le chat ID dans l'agent automatique.",
    };
  }
  const title = str(clip.title).trim() || "Clip";
  const hook = str(clip.hook).trim();
  const caption = str(clip.caption).trim();
  const tags = (clip.hashtags || []).map((t) => (String(t).startsWith("#") ? String(t) : `#${t}`)).join(" ");
  const header = projectTitle ? `${title}\n${projectTitle}` : title;
  const videoCaption = [header, hook && hook !== title ? hook : "", tags].filter(Boolean).join("\n").slice(0, 1024);
  const video = await telegramCall(cfg, "sendVideo", {
    video: url,
    caption: videoCaption,
    supports_streaming: true,
  });
  if (video.ok) return { ok: true, configured: true, mode: "video" };

  // Vidéo refusée (taille ou format) : le bot envoie au moins le message avec le lien de téléchargement.
  const fullText = [header, hook && hook !== title ? hook : "", caption, tags, url].filter(Boolean).join("\n\n").slice(0, 4096);
  const msg = await telegramCall(cfg, "sendMessage", { text: fullText, disable_web_page_preview: false });
  if (msg.ok) {
    return { ok: true, configured: true, mode: "message", warning: video.error || "vidéo non envoyée directement" };
  }
  return { ok: false, configured: true, error: msg.error || video.error || "envoi Telegram impossible" };
}
