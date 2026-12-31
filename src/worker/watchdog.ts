// Watchdog des projets bloqués — filet de sécurité du moteur de rendu cloud (sandbox Vercel).
//
// Déclenché de trois façons :
// - paresseusement à chaque consultation de l'état d'un projet (/api/projects/:id, /api/status),
//   au plus une fois par minute (maybeWatchdog) ;
// - par le cron Vercel quotidien (/api/cron/watchdog) ;
// - manuellement via POST /api/runner/watchdog (protégé par RUNNER_SECRET).
//
// Il : 1. reprend les projets actifs dont le runner a disparu (verrou expiré ou heartbeat
// absent depuis plus de 3 min) : remis en file, ou en erreur après 3 interruptions ;
// 2. réveille la sandbox quand des projets attendent sans runner vivant ;
// 3. si le runner est vivant (heartbeat frais) mais bloqué (projet repris ou file qui n'avance
// plus), stoppe la sandbox puis la relance proprement.

import type { Bindings, D1Prepared } from "./env";
import type { ProjectQueueInfo } from "../shared/types";
import { RUNNER_STATUSES } from "./constants";
import { engineState } from "./engine";
import { purgeExpiredNeonKV } from "./neon";
import {
  activeSandboxName,
  deleteSandbox,
  restartInFreshSandbox,
  sandboxBaseName,
  stopSandbox,
  triggerRunner,
} from "./sandboxRunner";
import { getSettings, setSetting } from "./settings";
import { clipJobQueue } from "./clipEdits";
import { nowMs, safeJsonParse, str } from "./util";

export const MAX_AUTO_ATTEMPTS = 3;
/** Un projet actif doit aussi être sans mise à jour depuis ce délai pour être repris. */
const ACTIVE_STALE_MS = 2 * 60 * 1000;
const FAILED_MSG = "Le moteur de rendu a été interrompu plusieurs fois. Relancez le projet.";
const FRESH_BOOT_FAILED_MSG =
  "La nouvelle sandbox n'a pas pu démarrer. Réessayez le projet ou importez le fichier MP4.";
const WATCHDOG_THROTTLE_MS = 60_000;
const QUEUED_STALL_MS = 90_000;

export interface WatchdogResult {
  at: number;
  requeued: number;
  failed: number;
  queued: number;
  runnerOnline: boolean;
  /** Toujours null : plus aucun workflow GitHub Actions n'est utilisé (champ conservé pour compatibilité). */
  workflowActive: boolean | null;
  stopped: boolean;
  dispatched: boolean;
  detail: string;
}

/**
 * Reprend les projets actifs bloqués. Renvoie le nombre de projets remis en file et
 * le nombre abandonnés (3 interruptions ou plus). Appelé par le watchdog et par /claim.
 */
export async function requeueStaleProjects(
  env: Bindings,
  now: number,
  runnerOnline: boolean,
): Promise<{ requeued: number; failed: number }> {
  const placeholders = RUNNER_STATUSES.map(() => "?").join(", ");
  const offlineCutoff = now - ACTIVE_STALE_MS;
  const { results } = await env.DB.prepare(
    `SELECT id, campaign_id, attempts FROM projects
     WHERE status IN (${placeholders})
       AND ((lease_until IS NOT NULL AND lease_until < ?) OR (? = 1 AND updated_at < ?))`,
  )
    .bind(...RUNNER_STATUSES, now, runnerOnline ? 0 : 1, offlineCutoff)
    .all<{ id: string; campaign_id?: string | null; attempts?: number | null }>();
  const rows = results || [];
  if (!rows.length) return { requeued: 0, failed: 0 };

  const stmts: D1Prepared[] = [];
  let requeued = 0;
  let failed = 0;
  for (const r of rows) {
    const id = String(r.id);
    const attempts = Number(r.attempts ?? 0);
    if (attempts >= MAX_AUTO_ATTEMPTS) {
      failed++;
      stmts.push(
        env.DB.prepare(
          `UPDATE projects SET status='error', stage='Erreur', error=?, lease_until=NULL, updated_at=?
           WHERE id=? AND status IN (${placeholders})`,
        ).bind(FAILED_MSG, now, id, ...RUNNER_STATUSES),
      );
      if (r.campaign_id) {
        stmts.push(
          env.DB.prepare(
            "UPDATE campaigns SET status='error', error=?, updated_at=? WHERE generation_id=? AND status='generating'",
          ).bind(FAILED_MSG, now, id),
        );
      }
    } else {
      requeued++;
      stmts.push(
        env.DB.prepare(
          `UPDATE projects SET status='queued', stage='Reprise après interruption', lease_until=NULL, updated_at=?
           WHERE id=? AND status IN (${placeholders})`,
        ).bind(now, id, ...RUNNER_STATUSES),
      );
      if (r.campaign_id) {
        stmts.push(
          env.DB.prepare(
            "UPDATE campaigns SET status='generating', error=NULL, updated_at=? WHERE generation_id=? AND status != 'generating'",
          ).bind(now, id),
        );
      }
    }
  }
  await env.DB.batch(stmts);
  return { requeued, failed };
}

/** Passage du watchdog : reprise des projets bloqués puis réveil de la sandbox Vercel si nécessaire. */
export async function runWatchdog(env: Bindings, opts: { now?: number } = {}): Promise<WatchdogResult> {
  const now = opts.now ?? Date.now();
  const settings = await getSettings(env);
  const engine = engineState(settings, now);
  const runnerOnline = engine.runnerOnline;
  // Sandbox fraîche en cours de bootstrap : ne pas la stopper ni la relancer en double.
  const bootUntil = Number(settings.sandbox_boot_until || 0);
  const freshBooting = bootUntil > now;
  const bootExpired = bootUntil > 0 && bootUntil <= now;

  let { requeued, failed } = await requeueStaleProjects(env, now, runnerOnline);

  // Projets en file des campagnes en pause : /claim ne les prend pas, ils ne comptent donc pas
  // comme du travail à dispatcher (sinon le watchdog relance un run pour rien).
  const queuedRes = await env.DB.prepare(
    "SELECT p.id AS id, p.updated_at AS updated_at, p.campaign_id AS campaign_id, c.brief AS brief FROM projects p LEFT JOIN campaigns c ON c.id = p.campaign_id WHERE p.status='queued'",
  ).all<{ id: string; updated_at?: number; campaign_id?: string | null; brief?: string | null }>();
  const activeQueued = (queuedRes.results || []).filter(
    (r) => !(r.campaign_id && safeJsonParse<Record<string, unknown>>(r.brief, {}).paused === true),
  );
  const queuedProjects = activeQueued.length;
  const oldestQueuedAt = activeQueued.length
    ? Math.min(...activeQueued.map((r) => Number(r.updated_at ?? now)))
    : now;
  // Retouches de clips en attente (actions Clipio) : comptées comme du travail en file.
  const clipJobs = clipJobQueue(settings);
  const clipQueued = clipJobs.filter((j) => j.status === "queued");
  const clipStale = clipJobs.some(
    (j) => j.status === "running" && now - Number(j.heartbeatAt || j.claimedAt || j.createdAt || now) > 20 * 60 * 1000,
  );
  const clipPending = clipQueued.length + (clipStale ? 1 : 0);
  const queued = queuedProjects + clipPending;
  // Projets encore tenus par un verrou vivant : un runner travaille réellement dessus.
  const placeholders = RUNNER_STATUSES.map(() => "?").join(", ");
  const liveRow = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM projects WHERE status IN (${placeholders}) AND lease_until IS NOT NULL AND lease_until > ?`,
  )
    .bind(...RUNNER_STATUSES, now)
    .first<{ n: number }>();
  const activeLive = Number(liveRow?.n ?? 0);
  // Attente du plus ancien projet en file : un runner sain réclame en quelques secondes.
  const queuedWaitingMs =
    queuedProjects > 0
      ? now - oldestQueuedAt
      : clipPending > 0
        ? now - Math.min(...clipQueued.map((j) => Number(j.createdAt) || now), now)
        : 0;
  const runnerStalled = requeued > 0 || queuedWaitingMs >= QUEUED_STALL_MS;

  let stopped = false;
  let dispatched = false;
  let detail = "";
  if (queued === 0 && requeued === 0) {
    // Aucun projet en file : un projet actif sous verrou vivant n'a besoin de personne.
    detail = activeLive > 0 ? "projet actif (verrou vivant)" : "file vide";
  } else if (freshBooting && activeLive === 0) {
    // Le worker de la sandbox fraîche démarre après le bootstrap complet : il réclamera la file.
    detail = "sandbox fraîche en cours de démarrage";
  } else if (bootExpired && !runnerOnline && activeLive === 0 && settings.fresh_mode === "github") {
    // Relance GitHub Actions : passé le délai de grâce, le run neuf n'a jamais pingé.
    // Aucun projet n'est mis en échec : on redemande simplement un run cloud.
    await setSetting(env, "sandbox_boot_until", "0").catch(() => undefined);
    await setSetting(env, "fresh_mode", "").catch(() => undefined);
    const retry = await triggerRunner(env, { force: true });
    dispatched = retry.ok;
    detail = retry.ok ? "run cloud (GitHub Actions) relancé après relance anti-robot" : retry.detail || "échec du déclenchement";
  } else if (bootExpired && !runnerOnline && activeLive === 0) {
    // Le bootstrap de la sandbox fraîche n'a jamais abouti : échec explicite des relances bloquées
    // et remise à zéro de la sandbox active pour que les projets suivants repartent proprement.
    const stuckRes = await env.DB.prepare(
      "SELECT id, campaign_id FROM projects WHERE status='queued' AND stage LIKE ?",
    )
      .bind("Relance automatique%")
      .all<{ id: string; campaign_id?: string | null }>();
    const stuckRows = stuckRes.results || [];
    const stmts: D1Prepared[] = [];
    for (const r of stuckRows) {
      const pid = String(r.id);
      stmts.push(
        env.DB.prepare(
          "UPDATE projects SET status='error', stage='Erreur', error=?, lease_until=NULL, updated_at=? WHERE id=?",
        ).bind(FRESH_BOOT_FAILED_MSG, now, pid),
      );
      if (r.campaign_id) {
        stmts.push(
          env.DB.prepare("UPDATE campaigns SET status='error', error=?, updated_at=? WHERE id=?").bind(
            FRESH_BOOT_FAILED_MSG,
            now,
            String(r.campaign_id),
          ),
        );
      }
    }
    if (stmts.length) await env.DB.batch(stmts);
    failed += stuckRows.length;
    const failedActive = activeSandboxName(env, settings);
    await deleteSandbox(env, failedActive).catch(() => false);
    await setSetting(env, "sandbox_name", sandboxBaseName(env)).catch(() => undefined);
    await setSetting(env, "sandbox_boot_until", "0").catch(() => undefined);
    await setSetting(env, "fresh_mode", "").catch(() => undefined);
    await setSetting(env, "cloud_runner_last_seen", "0").catch(() => undefined);
    const remainingRow = await env.DB.prepare("SELECT COUNT(*) AS n FROM projects WHERE status='queued'").first<{
      n: number;
    }>();
    if (Number(remainingRow?.n ?? 0) > 0) {
      const retry = await restartInFreshSandbox(env);
      dispatched = retry.ok;
    }
    detail = stuckRows.length
      ? `${stuckRows.length} projet(s) en échec : sandbox fraîche non démarrée après le bootstrap`
      : "sandbox fraîche non démarrée : nouvelle sandbox relancée";
  } else if (runnerOnline && (activeLive > 0 || !runnerStalled)) {
    detail = "runner actif";
  } else {
    if (runnerOnline) {
      // Heartbeat frais mais file bloquée ou projet repris : la sandbox est figée → on la stoppe
      // (snapshot) puis on relance un worker neuf.
      await stopSandbox(env);
      await setSetting(env, "cloud_runner_last_seen", "0").catch(() => undefined);
      stopped = true;
    }
    const res = await triggerRunner(env, { force: true });
    dispatched = res.ok;
    detail = res.ok
      ? stopped
        ? "runner bloqué relancé dans une sandbox neuve"
        : "moteur Vercel réveillé"
      : res.detail || "échec du déclenchement";
  }

  const result: WatchdogResult = {
    at: now,
    requeued,
    failed,
    queued,
    runnerOnline,
    workflowActive: null,
    stopped,
    dispatched,
    detail,
  };
  await purgeExpiredNeonKV(env, now).catch((e) => console.error("purge kv_store error", e));
  await setSetting(env, "watchdog_last_run", String(now));
  await setSetting(
    env,
    "watchdog_last_status",
    JSON.stringify({ requeued, failed, queued, runnerOnline, stopped, dispatched, detail }),
  );
  if (dispatched) await setSetting(env, "watchdog_last_dispatch", String(now));
  return result;
}

/**
 * Watchdog paresseux : appelé à chaque consultation de l'état d'un projet, il ne s'exécute
 * qu'une fois par minute (lecture du dernier passage). Toutes les erreurs sont avalées.
 */
export async function maybeWatchdog(env: Bindings, minIntervalMs = WATCHDOG_THROTTLE_MS): Promise<WatchdogResult | null> {
  try {
    const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'watchdog_last_run'").first<{ value: string }>();
    const last = Number(row?.value || 0);
    const now = nowMs();
    if (last > 0 && now - last < minIntervalMs) return null;
    return await runWatchdog(env, { now });
  } catch (e) {
    console.error("maybeWatchdog", e);
    return null;
  }
}

/** Explication de la file d'attente d'un projet (affichée dans la session). */
export async function queuedProjectInfo(env: Bindings, now = Date.now(), stage = ""): Promise<ProjectQueueInfo> {
  const settings = await getSettings(env);
  // Relance automatique après blocage anti-robot YouTube : le projet n'est pas « bloqué »,
  // un run neuf se prépare pour retenter le téléchargement.
  const relaunch = String(stage || "").match(/Relance automatique[^(]*\(anti-robot YouTube (\d+)\/(\d+)\)/i);
  if (/Relance automatique/i.test(String(stage || ""))) {
    return {
      reason: "relaunch",
      message: relaunch
        ? `YouTube a demandé une vérification anti-robot : Clipio relance automatiquement le téléchargement sur un moteur neuf (relance ${relaunch[1]}/${relaunch[2]}). Aucune action nécessaire.`
        : "YouTube a demandé une vérification anti-robot : Clipio relance automatiquement le téléchargement sur un moteur neuf. Aucune action nécessaire.",
    };
  }
  if (engineState(settings, now).runnerOnline) {
    return {
      reason: "busy",
      message: "Le moteur de rendu termine un autre projet. Celui-ci démarre dès qu'une place se libère.",
    };
  }
  const wd = safeJsonParse<{ detail?: string } | null>(settings.watchdog_last_status, null);
  const detail = str(wd?.detail).trim();
  if (/usage limit exceeded|status code 402|quota/i.test(detail)) {
    const reset = detail.match(/reset on (\d{4}-\d{2}-\d{2}T[\d:.]+Z)/i);
    const retryAt = reset ? Date.parse(reset[1]) : NaN;
    return {
      reason: "quota",
      message:
        "Le moteur de rendu Vercel a atteint le quota mensuel de la sandbox (plan Hobby). Le projet reste en file : il redémarrera automatiquement quand le quota sera réinitialisé.",
      retryAt: Number.isFinite(retryAt) ? retryAt : null,
    };
  }
  if (detail && /^Sandbox Vercel\b/i.test(detail)) {
    return {
      reason: "engine",
      message: "Le moteur de rendu n'a pas pu démarrer. Le projet reste en file et sera relancé automatiquement.",
      detail: detail.slice(0, 300),
    };
  }
  return {
    reason: "starting",
    message: "Le moteur de rendu se prépare : ce projet démarre dans quelques instants.",
  };
}
