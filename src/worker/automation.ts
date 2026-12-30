// Agent automatique quotidien : lance les campagnes actives (même studio fermé), applique le
// seuil qualité (90/100 par défaut), et envoie un message (studio + email Resend + bot Telegram)
// dès que les clips sont prêts. Interrupteur général ON/OFF et sélection des campagnes : table settings.

import type { Hono } from "hono";
import type { Bindings, Row } from "./env";
import type {
  AutomationCampaignState,
  AutomationConfigInput,
  AutomationNotification,
  AutomationNotificationCampaign,
  AutomationNotificationClip,
  AutomationRunLaunch,
  AutomationRunResult,
  AutomationRunSkip,
  AutomationState,
  CampaignBrief,
  CampaignStatus,
} from "../shared/types";
import { ACTIVE_STATUSES, AUTOMATION_CRON_HOUR_UTC, DEFAULT_QUALITY_MIN, MAX_ACTIVE_PROJECTS } from "./constants";
import { automationQualityMin, getSettings, setSetting } from "./settings";
import { createCampaignGeneration, type CampaignDeps } from "./campaigns";
import { unclippedCampaignMainVideos } from "./checkpoint";
import { error, int, json, newId, nowMs, safeJsonParse, str } from "./util";
import { sendTelegramMessage, telegramBotConfigured, telegramChatId } from "./telegram";

const DEFAULT_NOTIFY_FROM = "CLIP & GO <notifications@icekey.shop>";
const MAX_NOTIFICATIONS = 30;
const MAX_CHAIN_PER_DAY = 12;
/** Au-delà de cette attente, le digest part même si une autre campagne tourne encore. */
const PENDING_MAX_AGE_MS = 6 * 60 * 60 * 1000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface PendingNotice {
  id?: string;
  projectId: string;
  campaignId: string;
  campaignName: string;
  at: number;
  clips: AutomationNotificationClip[];
  minScore?: number | null;
}

export interface ChainDeps {
  triggerRunner: (env: Bindings) => Promise<{ ok: boolean; detail?: string }>;
}

// ---------------------------------------------------------------------------
// Helpers d'état (table settings, aucune migration)
// ---------------------------------------------------------------------------

function dayKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function parseList<T>(raw: unknown): T[] {
  const parsed = safeJsonParse<unknown>(raw, []);
  return Array.isArray(parsed) ? (parsed as T[]) : [];
}

function activeCampaignIds(settings: Record<string, string>): string[] {
  const parsed = safeJsonParse<unknown>(settings.automation_campaigns, []);
  if (!Array.isArray(parsed)) return [];
  return Array.from(new Set(parsed.map((x) => String(x)).filter(Boolean)));
}

async function countRawVideos(env: Bindings, campaignId: string): Promise<number> {
  const row = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM campaign_files WHERE campaign_id = ? AND folder = 'raw' AND kind = 'video' AND status = 'ready'",
  )
    .bind(campaignId)
    .first<{ n: number }>();
  return Number(row?.n ?? 0);
}

async function campaignHasActiveProject(env: Bindings, campaignId: string, activeStatuses: string[]): Promise<boolean> {
  const row = await env.DB.prepare(
    `SELECT id FROM projects WHERE campaign_id = ? AND status IN (${activeStatuses.map(() => "?").join(",")}) LIMIT 1`,
  )
    .bind(campaignId, ...activeStatuses)
    .first<Row>();
  return Boolean(row);
}

async function countActiveProjects(env: Bindings, activeStatuses: string[]): Promise<number> {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM projects WHERE status IN (${activeStatuses.map(() => "?").join(",")})`,
  )
    .bind(...activeStatuses)
    .first<{ n: number }>();
  return Number(row?.n ?? 0);
}

function mapStatus(raw: unknown): CampaignStatus {
  return (["draft", "generating", "done", "error"].includes(String(raw)) ? String(raw) : "draft") as CampaignStatus;
}

// ---------------------------------------------------------------------------
// État exposé au studio
// ---------------------------------------------------------------------------

export async function getAutomationState(env: Bindings): Promise<AutomationState> {
  const settings = await getSettings(env);
  const activeIds = new Set(activeCampaignIds(settings));
  const { results: campRows } = await env.DB.prepare(
    "SELECT id, name, status, created_at FROM campaigns ORDER BY created_at DESC LIMIT 100",
  ).all<Row>();
  const { results: fileRows } = await env.DB.prepare(
    "SELECT campaign_id, COUNT(*) AS n FROM campaign_files WHERE folder = 'raw' AND kind = 'video' AND status = 'ready' GROUP BY campaign_id",
  ).all<Row>();
  const rawByCampaign = new Map<string, number>();
  for (const r of fileRows || []) rawByCampaign.set(String(r.campaign_id), Number(r.n ?? 0));
  const { results: projRows } = await env.DB.prepare(
    "SELECT id, campaign_id, status, created_at FROM projects WHERE campaign_id IS NOT NULL",
  ).all<Row>();
  const activeCampaigns = new Set<string>();
  const lastByCampaign = new Map<string, number>();
  for (const p of projRows || []) {
    const cid = String(p.campaign_id);
    if (ACTIVE_STATUSES.includes(String(p.status))) activeCampaigns.add(cid);
    const created = Number(p.created_at ?? 0);
    if (created > (lastByCampaign.get(cid) ?? 0)) lastByCampaign.set(cid, created);
  }
  const campaigns: AutomationCampaignState[] = (campRows || []).map((r) => ({
    id: String(r.id),
    name: String(r.name ?? ""),
    active: activeIds.has(String(r.id)),
    rawVideos: rawByCampaign.get(String(r.id)) ?? 0,
    status: mapStatus(r.status),
    hasActiveGeneration: activeCampaigns.has(String(r.id)),
    lastGeneratedAt: lastByCampaign.get(String(r.id)) ?? null,
  }));
  const notifications = parseList<AutomationNotification>(settings.automation_notifications).slice(0, MAX_NOTIFICATIONS);
  const rawLast = safeJsonParse<AutomationRunResult | null>(settings.automation_last_status, null);
  const lastRun = rawLast && typeof rawLast === "object" && Array.isArray(rawLast.launched) ? rawLast : null;
  return {
    enabled: settings.automation_enabled === "1",
    qualityMin: automationQualityMin(settings),
    notifyEmail: str(settings.automation_notify_email).trim() || str(env.NOTIFICATION_EMAIL).trim(),
    emailConfigured: Boolean(str(env.RESEND_API_KEY).trim()),
    emailFrom: str(env.NOTIFICATION_FROM, DEFAULT_NOTIFY_FROM),
    notifyTelegramChatId: telegramChatId(env, settings),
    telegramConfigured: telegramBotConfigured(env) && Boolean(telegramChatId(env, settings)),
    telegramBotConfigured: telegramBotConfigured(env),
    scheduleHourUtc: AUTOMATION_CRON_HOUR_UTC,
    campaigns,
    activeCampaigns: campaigns.filter((c) => c.active).length,
    lastRun,
    notifications,
    serverNow: nowMs(),
  };
}

export async function updateAutomationConfig(env: Bindings, input: AutomationConfigInput): Promise<AutomationState> {
  if (typeof input.enabled === "boolean") {
    await setSetting(env, "automation_enabled", input.enabled ? "1" : "0");
  }
  if (input.qualityMin !== undefined) {
    await setSetting(env, "automation_quality_min", String(int(input.qualityMin, DEFAULT_QUALITY_MIN, 0, 100)));
  }
  if (input.notifyEmail !== undefined) {
    await setSetting(env, "automation_notify_email", str(input.notifyEmail).trim().slice(0, 140));
  }
  if (input.notifyTelegramChatId !== undefined) {
    await setSetting(env, "automation_telegram_chat_id", str(input.notifyTelegramChatId).trim().slice(0, 80));
  }
  return getAutomationState(env);
}

export async function setCampaignAutomation(env: Bindings, campaignId: string, active: boolean): Promise<AutomationState> {
  const settings = await getSettings(env);
  const ids = activeCampaignIds(settings);
  const next = active ? Array.from(new Set([...ids, campaignId])) : ids.filter((x) => x !== campaignId);
  await setSetting(env, "automation_campaigns", JSON.stringify(next));
  return getAutomationState(env);
}

// ---------------------------------------------------------------------------
// Email (Resend) + journal des notifications
// ---------------------------------------------------------------------------

function esc(s: unknown): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function emailLayout(title: string, intro: string, blocks: { heading: string; lines: string[] }[]): string {
  const sections = blocks
    .map(
      (b) =>
        `<div style="margin:18px 0 0;padding:14px 16px;background:#fffcf7;border:1px solid rgba(42,26,18,.12);border-radius:14px">` +
        `<div style="font-size:15px;font-weight:700;color:#2a1a12;margin-bottom:6px">${esc(b.heading)}</div>` +
        b.lines.map((l) => `<div style="font-size:14px;line-height:1.55;color:#4a372c">${esc(l)}</div>`).join("") +
        `</div>`,
    )
    .join("");
  return (
    `<!doctype html><html><body style="margin:0;padding:24px;background:#f6f0e7;font-family:Inter,-apple-system,Segoe UI,sans-serif">` +
    `<div style="max-width:600px;margin:0 auto">` +
    `<div style="font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:#d8673a;font-weight:700">CLIP &amp; GO</div>` +
    `<h1 style="font-size:22px;line-height:1.25;color:#2a1a12;margin:8px 0 6px">${esc(title)}</h1>` +
    `<p style="font-size:14px;line-height:1.55;color:#6a594d;margin:0">${esc(intro)}</p>` +
    sections +
    `<p style="font-size:12px;color:#8a7869;margin:18px 0 0">Message automatique de ton studio CLIP &amp; GO.</p>` +
    `</div></body></html>`
  );
}

async function sendNotificationEmail(
  env: Bindings,
  settings: Record<string, string>,
  subject: string,
  text: string,
  html: string,
): Promise<NonNullable<AutomationNotification["email"]>> {
  const apiKey = str(env.RESEND_API_KEY).trim();
  const to = str(settings.automation_notify_email).trim() || str(env.NOTIFICATION_EMAIL).trim();
  if (!apiKey) return { status: "skipped", error: "RESEND_API_KEY manquant" };
  if (!to || !EMAIL_RE.test(to)) return { status: "skipped", error: "aucune adresse email configurée" };
  const from = str(env.NOTIFICATION_FROM, DEFAULT_NOTIFY_FROM);
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ from, to: [to], subject, text, html }),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 300);
      return { status: "failed", to, error: `Resend ${res.status}${detail ? ` : ${detail}` : ""}` };
    }
    return { status: "sent", to };
  } catch (e) {
    return { status: "failed", to, error: (e as Error)?.message || "envoi impossible" };
  }
}

async function deliverNotification(
  env: Bindings,
  settings: Record<string, string>,
  note: AutomationNotification,
  email: { subject: string; text: string; html: string } | null,
): Promise<AutomationNotification> {
  let final = note;
  if (email) {
    const sent = await sendNotificationEmail(env, settings, email.subject, email.text, email.html);
    final = { ...note, email: sent };
  }
  // Bot assistant Telegram : même message, envoyé à côté de l'email (Resend inchangé).
  const tgText = email?.text || `${note.title}\n\n${note.body}\n\n— CLIP & GO`;
  const tg = await sendTelegramMessage(env, settings, tgText);
  final = { ...final, telegram: tg };
  // Relecture juste avant écriture pour ne pas écraser une notification ajoutée en parallèle.
  const fresh = await getSettings(env);
  const log = parseList<AutomationNotification>(fresh.automation_notifications);
  log.unshift(final);
  await setSetting(env, "automation_notifications", JSON.stringify(log.slice(0, MAX_NOTIFICATIONS)));
  return final;
}

/** Message simple (erreur d'automatisation, test) : journal dans le studio + email si configuré. */
export async function pushNotification(
  env: Bindings,
  input: { kind: AutomationNotification["kind"]; title: string; body: string },
): Promise<AutomationNotification> {
  const settings = await getSettings(env);
  const note: AutomationNotification = { id: newId("ntf"), at: nowMs(), ...input };
  const lines = input.body.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const html = emailLayout(input.title, "Message de ton agent automatique CLIP & GO.", [
    { heading: "Détail", lines },
  ]);
  const text = `${input.title}\n\n${input.body}\n\n— CLIP & GO`;
  const subject = /— CLIP & GO$/.test(input.title) ? input.title : `${input.title} — CLIP & GO`;
  return deliverNotification(env, settings, note, { subject, text, html });
}

export async function sendTestNotification(env: Bindings): Promise<AutomationNotification> {
  const settings = await getSettings(env);
  const min = automationQualityMin(settings);
  return pushNotification(env, {
    kind: "test",
    title: "Message de test — CLIP & GO",
    body:
      `L'agent automatique fonctionne : tu recevras un message ici, par email et sur Telegram (si le bot est configuré) dès que les clips d'une campagne sont prêts.\n` +
      `Seuil qualité : seuls les clips à ${min}/100 minimum sont gardés.`,
  });
}

// ---------------------------------------------------------------------------
// Digest « X clips prêts pour Y campagnes »
// ---------------------------------------------------------------------------

export function buildDigest(
  pending: PendingNotice[],
  fallbackMin: number,
): {
  kind: "clips_ready" | "quality_empty";
  title: string;
  body: string;
  campaigns: AutomationNotificationCampaign[];
  text: string;
  html: string;
} {
  const byCampaign = new Map<string, AutomationNotificationCampaign>();
  for (const entry of pending) {
    const existing = byCampaign.get(entry.campaignId);
    const clips = Array.isArray(entry.clips) ? entry.clips : [];
    if (existing) {
      existing.clips.push(...clips);
      if (entry.minScore != null) existing.minScore = entry.minScore;
    } else {
      byCampaign.set(entry.campaignId, {
        id: entry.campaignId,
        name: entry.campaignName || "Campagne",
        clips: [...clips],
        minScore: entry.minScore != null ? entry.minScore : fallbackMin,
      });
    }
  }
  const campaigns = Array.from(byCampaign.values());
  const totalClips = campaigns.reduce((sum, c) => sum + c.clips.length, 0);
  const withClips = campaigns.filter((c) => c.clips.length > 0);
  const threshold = fallbackMin || DEFAULT_QUALITY_MIN;
  const title =
    totalClips > 0
      ? `${totalClips} clip${totalClips > 1 ? "s" : ""} prêt${totalClips > 1 ? "s" : ""} pour ${withClips.length} campagne${withClips.length > 1 ? "s" : ""}`
      : `Aucun clip au-dessus de ${threshold}/100`;
  const bodyLines: string[] = [];
  const blocks: { heading: string; lines: string[] }[] = [];
  for (const c of campaigns) {
    const min = c.minScore ?? threshold;
    const lines: string[] = [];
    if (c.clips.length) {
      lines.push(`${c.clips.length} clip${c.clips.length > 1 ? "s" : ""} prêt${c.clips.length > 1 ? "s" : ""} (seuil ${min}/100)`);
      for (const cl of c.clips) lines.push(`– ${cl.title || cl.hook || "Clip"} (score ${cl.score}/100)`);
    } else {
      lines.push(`Aucun clip au-dessus de ${min}/100 — rien publié`);
    }
    bodyLines.push(`• ${c.name} : ${lines[0]}`);
    for (const l of lines.slice(1)) bodyLines.push(`   ${l}`);
    blocks.push({ heading: c.name, lines });
  }
  const body = bodyLines.join("\n");
  const intro =
    totalClips > 0
      ? `Ton agent automatique a terminé : ${totalClips} clip${totalClips > 1 ? "s" : ""} retenu${totalClips > 1 ? "s" : ""} (score ≥ ${threshold}/100) pour ${withClips.length} campagne${withClips.length > 1 ? "s" : ""}.`
      : `Ton agent automatique a terminé, mais aucun clip n'atteint le seuil de ${threshold}/100 : rien n'a été publié.`;
  const text = `${title}\n\n${intro}\n\n${body}\n\n— CLIP & GO`;
  const html = emailLayout(title, intro, blocks);
  return { kind: totalClips > 0 ? "clips_ready" : "quality_empty", title, body, campaigns, text, html };
}

async function flushDigest(
  env: Bindings,
  settings: Record<string, string>,
  pending: PendingNotice[],
): Promise<AutomationNotification> {
  const digest = buildDigest(pending, automationQualityMin(settings));
  const note: AutomationNotification = {
    id: newId("ntf"),
    at: nowMs(),
    kind: digest.kind,
    title: digest.title,
    body: digest.body,
    campaigns: digest.campaigns,
  };
  const final = await deliverNotification(env, settings, note, {
    subject: `${digest.title} — CLIP & GO`,
    text: digest.text,
    html: digest.html,
  });
  // Ne retire que les entrées envoyées (une complétion concurrente ajoutée entre-temps est conservée).
  const flushed = new Set(pending.map((p) => String(p.id || "")));
  const fresh = await getSettings(env);
  const remaining = parseList<PendingNotice>(fresh.automation_pending).filter((p) => !flushed.has(String(p.id || "")));
  await setSetting(env, "automation_pending", JSON.stringify(remaining));
  return final;
}

/**
 * Fin d'une campagne : mémorise ses clips, puis envoie le message dès qu'aucune autre campagne
 * n'est encore en file / en rendu (un seul message « X clips prêts pour Y campagnes »).
 */
export async function recordCampaignCompletion(env: Bindings, entry: PendingNotice): Promise<AutomationNotification | null> {
  const settings = await getSettings(env);
  const pending = parseList<PendingNotice>(settings.automation_pending);
  pending.push({ ...entry, id: entry.id || newId("pnd") });
  await setSetting(env, "automation_pending", JSON.stringify(pending));
  return flushDigestIfIdle(env);
}

/** Envoie le digest en attente si plus aucune campagne n'est en cours (ou s'il attend depuis trop longtemps). */
export async function flushDigestIfIdle(env: Bindings): Promise<AutomationNotification | null> {
  const settings = await getSettings(env);
  const pending = parseList<PendingNotice>(settings.automation_pending);
  if (!pending.length) return null;
  const activeRow = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM projects WHERE campaign_id IS NOT NULL AND status IN (${ACTIVE_STATUSES.map(() => "?").join(",")})`,
  )
    .bind(...ACTIVE_STATUSES)
    .first<{ n: number }>();
  const active = Number(activeRow?.n ?? 0);
  const oldest = Math.min(...pending.map((p) => Number(p.at || 0)));
  const stale = Date.now() - oldest > PENDING_MAX_AGE_MS;
  if (active > 0 && !stale) return null;
  return flushDigest(env, settings, pending);
}

/** Échec d'un projet lancé par l'agent automatique : message studio + email (si l'agent est ON). */
export async function notifyAutomationFailure(
  env: Bindings,
  input: { campaignName: string; error: string },
): Promise<void> {
  const settings = await getSettings(env);
  if (settings.automation_enabled !== "1") return;
  await pushNotification(env, {
    kind: "automation_error",
    title: "Production automatique : un rendu a échoué",
    body: `Campagne « ${input.campaignName || "Campagne"} » : ${str(input.error, "erreur inconnue").slice(0, 400)}`,
  });
}

// ---------------------------------------------------------------------------
// Passage quotidien : lance les campagnes actives
// ---------------------------------------------------------------------------

async function saveRunStatus(env: Bindings, result: AutomationRunResult, day: string): Promise<void> {
  await setSetting(env, "automation_last_run", String(result.at));
  await setSetting(env, "automation_last_status", JSON.stringify(result));
  await setSetting(env, "automation_day", day);
}

export async function runAutomation(
  env: Bindings,
  deps: CampaignDeps,
  opts: { reason: "cron" | "manual"; force?: boolean },
): Promise<AutomationRunResult> {
  const now = nowMs();
  const settings = await getSettings(env);
  const base: AutomationRunResult = {
    ok: true,
    at: now,
    reason: opts.reason,
    launched: [],
    skippedCampaigns: [],
    dispatch: null,
  };
  if (settings.automation_enabled !== "1") {
    return { ...base, ok: false, skipped: "disabled", detail: "L'agent automatique est sur OFF." };
  }
  const day = dayKey(now);
  if (opts.reason === "cron" && settings.automation_day === day && !opts.force) {
    return { ...base, skipped: "already-ran", detail: "L'agent automatique est déjà passé aujourd'hui." };
  }
  const ids = activeCampaignIds(settings);
  if (!ids.length) {
    const out: AutomationRunResult = {
      ...base,
      skipped: "no-campaigns",
      detail: "Aucune campagne active pour l'agent automatique.",
    };
    await saveRunStatus(env, out, day);
    return out;
  }

  const qualityMin = automationQualityMin(settings);
  const placeholders = ids.map(() => "?").join(",");
  const { results: campRows } = await env.DB.prepare(`SELECT * FROM campaigns WHERE id IN (${placeholders})`)
    .bind(...ids)
    .all<Row>();
  const byId = new Map((campRows || []).map((r) => [String(r.id), r]));
  let activeCount = await countActiveProjects(env, deps.activeStatuses);
  const startOfDay = Date.parse(`${day}T00:00:00.000Z`);
  const launched: AutomationRunLaunch[] = [];
  const skippedCampaigns: AutomationRunSkip[] = [];
  let dispatch: { ok: boolean; detail?: string } | null = null;

  for (const id of ids) {
    const row = byId.get(id);
    if (!row) {
      skippedCampaigns.push({ id, name: id, reason: "campagne introuvable" });
      continue;
    }
    const name = String(row.name ?? "Campagne");
    const rawVideos = await countRawVideos(env, id);
    if (!rawVideos) {
      skippedCampaigns.push({ id, name, reason: "aucune vidéo" });
      continue;
    }
    if (await campaignHasActiveProject(env, id, deps.activeStatuses)) {
      skippedCampaigns.push({ id, name, reason: "génération déjà en cours" });
      continue;
    }
    const brief = safeJsonParse<CampaignBrief | null>(row.brief, null);
    if (!brief) {
      skippedCampaigns.push({ id, name, reason: "brief illisible" });
      continue;
    }
    // Talks suivants : si tous les talks ont déjà leurs clips, on ne relance pas la campagne.
    const unclipped = await unclippedCampaignMainVideos(env, id, brief as unknown as Record<string, unknown>);
    if (!unclipped.length) {
      skippedCampaigns.push({ id, name, reason: "aucun nouveau talk à clipper" });
      continue;
    }
    if (opts.reason === "cron" && !opts.force) {
      const todayRow = await env.DB.prepare("SELECT id FROM projects WHERE campaign_id = ? AND created_at >= ? LIMIT 1")
        .bind(id, startOfDay)
        .first<Row>();
      if (todayRow) {
        skippedCampaigns.push({ id, name, reason: "déjà lancée aujourd'hui" });
        continue;
      }
    }
    if (activeCount >= MAX_ACTIVE_PROJECTS) {
      skippedCampaigns.push({ id, name, reason: "file de rendu pleine" });
      continue;
    }
    const res = await createCampaignGeneration(env, deps, row, brief, { qualityMin, auto: true });
    if (!res.ok) {
      skippedCampaigns.push({ id, name, reason: res.error });
      continue;
    }
    activeCount += 1;
    launched.push({ id, name, projectId: res.pid });
    if (res.dispatch) dispatch = res.dispatch;
  }

  const failed = launched.length > 0 && Boolean(dispatch && !dispatch.ok);
  const result: AutomationRunResult = {
    ...base,
    ok: !failed,
    launched: failed ? [] : launched,
    skippedCampaigns,
    dispatch,
  };
  if (failed) {
    // Le moteur n'a pas démarré : on annule les projets tout juste mis en file ; la campagne reste
    // active et sera retentée au prochain passage (cron suivant ou « Lancer maintenant »).
    for (const l of launched) {
      try {
        await env.DB.prepare("DELETE FROM clips WHERE project_id = ?").bind(l.projectId).run();
        await env.DB.prepare("DELETE FROM projects WHERE id = ?").bind(l.projectId).run();
        await env.DB.prepare(
          "UPDATE campaigns SET status='draft', generation_id=NULL, error=NULL, updated_at=? WHERE id=? AND generation_id=?",
        )
          .bind(now, l.id, l.projectId)
          .run();
      } catch (e) {
        console.error("annulation lancement auto", e);
      }
      skippedCampaigns.push({ id: l.id, name: l.name, reason: "moteur de rendu indisponible" });
    }
    result.detail = `Moteur de rendu indisponible : ${dispatch?.detail || "raison inconnue"}`;
    const retryText =
      launched.length > 1
        ? "elles restent actives et seront retentées au prochain passage"
        : "elle reste active et sera retentée au prochain passage";
    try {
      await pushNotification(env, {
        kind: "automation_error",
        title: "Production automatique : lancement impossible",
        body:
          `${launched.length} campagne${launched.length > 1 ? "s" : ""} en attente (${launched.map((l) => l.name).join(", ")}), ` +
          `mais le moteur de rendu n'a pas pu démarrer : ${retryText}.\n${str(dispatch?.detail, "Raison inconnue").slice(0, 400)}`,
      });
    } catch (e) {
      console.error("notification automatisation", e);
    }
  } else if (!launched.length) {
    result.detail = skippedCampaigns.length
      ? `Aucune campagne lancée : ${skippedCampaigns.map((s) => `${s.name} (${s.reason})`).join(" ; ")}`.slice(0, 400)
      : "Aucune campagne à lancer.";
  }
  await saveRunStatus(env, result, day);
  return result;
}

// ---------------------------------------------------------------------------
// Chaînage de session : si la file contient encore des campagnes quand la sandbox s'endort
// (session max ~35 min), on relance une session pour ne pas attendre le lendemain.
// ---------------------------------------------------------------------------

export async function chainAfterSleep(
  env: Bindings,
  deps: ChainDeps,
): Promise<{ chained: boolean; queued: number; detail?: string }> {
  const settings = await getSettings(env);
  const queuedRow = await env.DB.prepare("SELECT COUNT(*) AS n FROM projects WHERE status='queued'").first<{ n: number }>();
  const queued = Number(queuedRow?.n ?? 0);
  if (queued <= 0) return { chained: false, queued };
  if (settings.automation_enabled !== "1") {
    // Agent automatique OFF : on enchaîne quand même une campagne multi-sessions remise en file
    // par le moteur (/yield) pour finir ses talks suivants sans attendre le lendemain.
    const campRow = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM projects WHERE status='queued' AND source_type='campaign'",
    ).first<{ n: number }>();
    if (Number(campRow?.n ?? 0) <= 0) return { chained: false, queued };
  }
  const day = dayKey(nowMs());
  const chain = safeJsonParse<{ day?: string; count?: number }>(settings.automation_chain, {});
  const count = chain.day === day ? Number(chain.count || 0) : 0;
  if (count >= MAX_CHAIN_PER_DAY) {
    return { chained: false, queued, detail: "Limite de relances quotidiennes atteinte." };
  }
  await setSetting(env, "automation_chain", JSON.stringify({ day, count: count + 1 }));
  const res = await deps.triggerRunner(env);
  return { chained: res.ok, queued, detail: res.detail };
}

// ---------------------------------------------------------------------------
// Routes HTTP (auth studio pour /api/automation*, cron Vercel pour /api/cron/auto)
// ---------------------------------------------------------------------------

export function registerAutomationRoutes(
  app: Hono<{ Bindings: Bindings }>,
  deps: CampaignDeps,
  hooks: { runWatchdog?: (env: Bindings) => Promise<unknown> } = {},
): void {
  // Cron Vercel quotidien (06:00 UTC) : même protection que /api/cron/watchdog.
  app.get("/api/cron/auto", async (c) => {
    const secret = c.env.CRON_SECRET;
    const auth = c.req.header("authorization") || "";
    // Vercel ajoute automatiquement « Authorization: Bearer $CRON_SECRET » à ses crons.
    if (secret && auth !== `Bearer ${secret}`) return error("Non autorisé.", 401);
    // Filet de sécurité : réveille / remet en file un projet bloqué avant de lancer les campagnes du jour.
    const settings = await getSettings(c.env);
    let watchdog: unknown = null;
    if (settings.automation_enabled === "1" && hooks.runWatchdog) {
      try {
        watchdog = await hooks.runWatchdog(c.env);
      } catch (e) {
        console.error("watchdog auto", e);
      }
    }
    const result = await runAutomation(c.env, deps, { reason: "cron" });
    return json({ ...result, watchdog });
  });

  app.get("/api/automation", async (c) => json(await getAutomationState(c.env)));

  app.patch("/api/automation", async (c) => {
    const body = (await c.req.json().catch(() => null)) as AutomationConfigInput | null;
    if (!body || typeof body !== "object") return error("Requête invalide.");
    if (body.notifyEmail !== undefined) {
      const email = str(body.notifyEmail).trim();
      if (email && !EMAIL_RE.test(email)) return error("Adresse email invalide.");
    }
    const state = await updateAutomationConfig(c.env, body);
    return json({ ok: true, state });
  });

  app.post("/api/automation/run", async (c) => {
    const result = await runAutomation(c.env, deps, { reason: "manual", force: true });
    return json({ ok: result.ok, result, state: await getAutomationState(c.env) });
  });

  app.post("/api/automation/campaigns/:id", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as { active?: boolean };
    const exists = await c.env.DB.prepare("SELECT id FROM campaigns WHERE id = ?").bind(id).first<Row>();
    if (!exists) return error("Campagne introuvable.", 404);
    const state = await setCampaignAutomation(c.env, id, body.active === true);
    return json({ ok: true, state });
  });

  app.post("/api/automation/test-email", async (c) => {
    const notification = await sendTestNotification(c.env);
    return json({
      ok: notification.email?.status !== "failed" && notification.telegram?.status !== "failed",
      notification,
      state: await getAutomationState(c.env),
    });
  });
}
