// Watchdog des projets bloqués — filet de sécurité fiable du moteur cloud.
//
// Déclenché par le Cron Trigger Cloudflare (wrangler.jsonc : toutes les 5 minutes), il :
// 1. reprend les projets actifs dont le runner a disparu (verrou expiré, ou heartbeat
//    absent depuis plus de 3 min) : remis en file, ou en erreur après 3 interruptions ;
// 2. réveille le workflow GitHub Actions (workflow_dispatch) quand des projets attendent
//    alors qu'aucun runner n'est en ligne (ou qu'aucun projet n'a de verrou vivant).
//    Si un run GitHub reste actif alors que le projet a été repris (runner vivant mais bloqué),
//    le run est annulé puis relancé.
//
// Le runner envoie un heartbeat (/api/runner/ping) toutes les 45 s : un long rendu Remotion
// n'est donc jamais pris pour un blocage. La reprise a lieu au passage suivant du watchdog
// (toutes les 5 min, léger retard possible) ; s'y ajoute le démarrage GitHub Actions (2 à 4 min).

import type { Bindings, D1Prepared } from "./env";
import { cancelActiveWorkflowRuns, triggerRunner, workflowRunnerActive } from "./github";

/** Statuts d'un projet pris en charge par un runner (hors "uploading" et "queued"). */
export const RUNNER_STATUSES = ["claimed", "downloading", "transcribing", "analyzing", "rendering"];
export const MAX_AUTO_ATTEMPTS = 3;
/** Au-delà de ce délai sans heartbeat, le runner est considéré comme disparu. */
export const RUNNER_OFFLINE_MS = 3 * 60 * 1000;
/** Un projet actif doit aussi être sans mise à jour depuis ce délai pour être repris. */
const ACTIVE_STALE_MS = 2 * 60 * 1000;
const FAILED_MSG = "Le moteur cloud a été interrompu plusieurs fois. Relancez le projet.";

export interface WatchdogResult {
  at: number;
  requeued: number;
  failed: number;
  queued: number;
  runnerOnline: boolean;
  workflowActive: boolean | null;
  dispatched: boolean;
  detail: string;
}

async function putSetting(env: Bindings, key: string, value: string, now: number): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
  )
    .bind(key, value, now)
    .run();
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

/** Passage du watchdog : reprise des projets bloqués puis réveil du workflow si nécessaire. */
export async function runWatchdog(env: Bindings, opts: { now?: number } = {}): Promise<WatchdogResult> {
  const now = opts.now ?? Date.now();
  const { results: settingRows } = await env.DB.prepare("SELECT key, value FROM settings").all<{
    key: string;
    value: string;
  }>();
  const settings = new Map<string, string>();
  for (const row of settingRows || []) settings.set(String(row.key), String(row.value));
  const lastSeen = settings.get("runner_last_seen") ? Number(settings.get("runner_last_seen")) : null;
  const runnerOnline = lastSeen != null && Number.isFinite(lastSeen) && now - lastSeen < RUNNER_OFFLINE_MS;

  const { requeued, failed } = await requeueStaleProjects(env, now, runnerOnline);

  const countRow = await env.DB.prepare("SELECT COUNT(*) AS n FROM projects WHERE status='queued'").first<{ n: number }>();
  const queued = Number(countRow?.n ?? 0);
  // Projets encore tenus par un verrou vivant : un runner travaille réellement dessus.
  const placeholders = RUNNER_STATUSES.map(() => "?").join(", ");
  const liveRow = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM projects WHERE status IN (${placeholders}) AND lease_until IS NOT NULL AND lease_until > ?`,
  )
    .bind(...RUNNER_STATUSES, now)
    .first<{ n: number }>();
  const activeLive = Number(liveRow?.n ?? 0);
  // Attente du plus ancien projet en file : un runner sain réclame en quelques secondes.
  const oldestRow = await env.DB.prepare("SELECT MIN(updated_at) AS oldest FROM projects WHERE status='queued'").first<{
    oldest: number | null;
  }>();
  const queuedWaitingMs = queued > 0 ? now - Number(oldestRow?.oldest ?? now) : 0;
  const runnerStalled = requeued > 0 || queuedWaitingMs >= 90_000;

  let workflowActive: boolean | null = null;
  let dispatched = false;
  let detail = "";
  if (queued === 0) {
    detail = "file vide";
  } else if (runnerOnline && (activeLive > 0 || !runnerStalled)) {
    detail = "runner actif";
  } else {
    workflowActive = await workflowRunnerActive(env);
    if (workflowActive === true && runnerStalled && activeLive === 0) {
      // Runner vivant (heartbeat) mais projet repris : le job est bloqué → on annule le run et on relance.
      const cancel = await cancelActiveWorkflowRuns(env);
      if (!cancel.ok) {
        detail = `run bloqué non annulé : ${cancel.detail || "erreur GitHub"}`;
      } else {
        const res = await triggerRunner(env);
        dispatched = res.ok;
        detail = res.ok ? "run bloqué annulé, workflow relancé" : res.detail || "échec du déclenchement";
      }
    } else if (workflowActive === true) {
      detail = "workflow déjà en cours";
    } else {
      const res = await triggerRunner(env);
      dispatched = res.ok;
      detail = res.ok ? "workflow réveillé" : res.detail || "échec du déclenchement";
    }
  }

  const result: WatchdogResult = { at: now, requeued, failed, queued, runnerOnline, workflowActive, dispatched, detail };
  await putSetting(env, "watchdog_last_run", String(now), now);
  await putSetting(
    env,
    "watchdog_last_status",
    JSON.stringify({ requeued, failed, queued, runnerOnline, dispatched, detail }),
    now,
  );
  if (dispatched) await putSetting(env, "watchdog_last_dispatch", String(now), now);
  return result;
}
