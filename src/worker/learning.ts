// Apprentissage terrain de Clipio : chaque lancement et chaque retour de performance
// (ça marche / moyen / flop, note, vues, son utilisé) est enregistré dans Neon/D1.
// Clipio relit ces données à chaque tour pour voir ce qui fonctionne ou pas et adapter
// ses conseils et ses propositions. Tables créées à la demande (migration 0005).

import type {
  AgentFeedbackRating,
  AgentInsightSummary,
  AgentLaunchRecord,
  PlatformId,
  StyleId,
} from "../shared/types";
import { PLATFORMS, STYLES } from "../shared/types";
import type { Bindings } from "./env";
import { newId, nowMs } from "./util";

const ensured = new WeakSet<object>();
const RATINGS: AgentFeedbackRating[] = ["top", "ok", "flop"];

async function ensureTables(env: Bindings): Promise<void> {
  const key = env.DB as unknown as object;
  if (ensured.has(key)) return;
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS agent_launches (
      id TEXT PRIMARY KEY,
      project_id TEXT,
      campaign_id TEXT,
      title TEXT NOT NULL,
      request TEXT,
      style TEXT NOT NULL,
      platform TEXT NOT NULL,
      min_dur DOUBLE PRECISION,
      max_dur DOUBLE PRECISION,
      brand_name TEXT,
      brand_category TEXT,
      sound TEXT,
      created_at DOUBLE PRECISION NOT NULL
    )`,
  ).run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS agent_feedback (
      id TEXT PRIMARY KEY,
      launch_id TEXT,
      project_id TEXT,
      rating TEXT NOT NULL,
      note TEXT,
      views DOUBLE PRECISION,
      sound TEXT,
      created_at DOUBLE PRECISION NOT NULL
    )`,
  ).run();
  ensured.add(key);
}

function emptyInsights(): AgentInsightSummary {
  return {
    totalLaunches: 0,
    rated: 0,
    wins: 0,
    winRate: null,
    lessons: ["Aucun lancement enregistré pour l'instant : Clipio s'appuie sur son playbook clipping et sur les tendances en direct."],
    recent: [],
  };
}

function validStyle(raw: unknown): StyleId {
  return STYLES.some((s) => s.id === raw) ? (raw as StyleId) : "neon";
}

function validPlatform(raw: unknown): PlatformId {
  return PLATFORMS.some((p) => p.id === raw) ? (raw as PlatformId) : "tiktok";
}

function clean(v: unknown, max: number): string {
  return String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

export interface AgentLaunchInput {
  projectId?: string | null;
  campaignId?: string | null;
  title?: string;
  request?: string;
  style?: string;
  platform?: string;
  minDur?: number;
  maxDur?: number;
  brandName?: string;
  brandCategory?: string;
  sound?: string;
}

/** Enregistre un lancement fait depuis Clipio (chat ou accueil). */
export async function recordAgentLaunch(env: Bindings, input: AgentLaunchInput): Promise<AgentLaunchRecord> {
  const now = nowMs();
  const record: AgentLaunchRecord = {
    id: newId("lnch"),
    projectId: input.projectId ? String(input.projectId).slice(0, 80) : null,
    campaignId: input.campaignId ? String(input.campaignId).slice(0, 80) : null,
    title: clean(input.title, 110) || "Projet sans titre",
    request: clean(input.request, 600) || undefined,
    style: validStyle(input.style),
    platform: validPlatform(input.platform),
    minDur: Number.isFinite(Number(input.minDur)) ? Math.max(10, Math.min(90, Math.round(Number(input.minDur)))) : undefined,
    maxDur: Number.isFinite(Number(input.maxDur)) ? Math.max(12, Math.min(120, Math.round(Number(input.maxDur)))) : undefined,
    brandName: clean(input.brandName, 80) || undefined,
    brandCategory: clean(input.brandCategory, 60) || undefined,
    sound: clean(input.sound, 100) || undefined,
    createdAt: now,
  };
  try {
    await ensureTables(env);
    await env.DB.prepare(
      `INSERT INTO agent_launches (id, project_id, campaign_id, title, request, style, platform, min_dur, max_dur,
        brand_name, brand_category, sound, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET project_id = excluded.project_id, campaign_id = excluded.campaign_id,
         title = excluded.title, request = excluded.request, style = excluded.style, platform = excluded.platform,
         min_dur = excluded.min_dur, max_dur = excluded.max_dur, brand_name = excluded.brand_name,
         brand_category = excluded.brand_category, sound = excluded.sound, created_at = excluded.created_at`,
    )
      .bind(
        record.id,
        record.projectId,
        record.campaignId,
        record.title,
        record.request ?? null,
        record.style,
        record.platform,
        record.minDur ?? null,
        record.maxDur ?? null,
        record.brandName ?? null,
        record.brandCategory ?? null,
        record.sound ?? null,
        now,
      )
      .run();
  } catch (e) {
    console.warn("Lancement Clipio non enregistré", (e as Error)?.message || e);
  }
  return record;
}

export interface AgentFeedbackInput {
  launchId?: string | null;
  projectId?: string | null;
  rating?: string;
  note?: string;
  views?: number | string | null;
  sound?: string;
}

/** Enregistre un retour de performance et renvoie les apprentissages à jour. */
export async function recordAgentFeedback(
  env: Bindings,
  input: AgentFeedbackInput,
): Promise<{ ok: boolean; insights: AgentInsightSummary }> {
  const rating = RATINGS.includes(input.rating as AgentFeedbackRating) ? (input.rating as AgentFeedbackRating) : null;
  if (!rating) return { ok: false, insights: await getAgentInsights(env) };
  const now = nowMs();
  const launchId = input.launchId ? clean(input.launchId, 80) : null;
  let projectId = input.projectId ? clean(input.projectId, 80) : null;
  try {
    await ensureTables(env);
    // Retrouve le lancement (et son projet) pour rattacher le retour au bon clip.
    if (launchId) {
      const row = await env.DB.prepare("SELECT id, project_id FROM agent_launches WHERE id = ?")
        .bind(launchId)
        .first<Record<string, unknown>>();
      if (row?.project_id) projectId = String(row.project_id);
    }
    const viewsNum = input.views != null && input.views !== "" ? Number(input.views) : NaN;
    const views = Number.isFinite(viewsNum) && viewsNum >= 0 ? Math.round(viewsNum) : null;
    if (launchId) {
      // Un seul retour courant par lancement : le dernier remplace le précédent.
      await env.DB.prepare("DELETE FROM agent_feedback WHERE launch_id = ?").bind(launchId).run();
    }
    await env.DB.prepare(
      `INSERT INTO agent_feedback (id, launch_id, project_id, rating, note, views, sound, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        newId("fbk"),
        launchId,
        projectId,
        rating,
        clean(input.note, 400) || null,
        views,
        clean(input.sound, 100) || null,
        now,
      )
      .run();
    return { ok: true, insights: await getAgentInsights(env) };
  } catch (e) {
    console.warn("Retour Clipio non enregistré", (e as Error)?.message || e);
    return { ok: false, insights: await getAgentInsights(env) };
  }
}

function buildLessons(
  launches: AgentLaunchRecord[],
  rated: { rating: AgentFeedbackRating; note?: string; sound?: string; launch?: AgentLaunchRecord }[],
): string[] {
  const lessons: string[] = [];
  if (!launches.length) {
    return ["Aucun lancement enregistré pour l'instant : Clipio s'appuie sur son playbook clipping et sur les tendances en direct."];
  }
  const withStatus = launches.filter((l) => l.status);
  if (withStatus.length) {
    const done = withStatus.filter((l) => l.status === "done").length;
    const clips = withStatus.reduce((n, l) => n + (l.clipsCount || 0), 0);
    if (clips > 0 || done > 0) {
      lessons.push(`Rendus terminés : ${done}/${withStatus.length}, ${clips} clip(s) généré(s) au total.`);
    }
  }
  const top = rated.filter((r) => r.rating === "top");
  const flop = rated.filter((r) => r.rating === "flop");
  if (rated.length) {
    lessons.push(`${top.length} retour(s) « ça marche » sur ${rated.length} retour(s) de performance.`);
    const byStyle = new Map<string, { top: number; total: number }>();
    const byPlatform = new Map<string, { top: number; total: number }>();
    for (const r of rated) {
      const l = r.launch;
      if (!l) continue;
      const s = byStyle.get(l.style) || { top: 0, total: 0 };
      s.total++;
      if (r.rating === "top") s.top++;
      byStyle.set(l.style, s);
      const p = byPlatform.get(l.platform) || { top: 0, total: 0 };
      p.total++;
      if (r.rating === "top") p.top++;
      byPlatform.set(l.platform, p);
    }
    const styleLines = [...byStyle.entries()]
      .sort((a, b) => b[1].top / b[1].total - a[1].top / a[1].total || b[1].total - a[1].total)
      .slice(0, 3)
      .map(([id, s]) => {
        const name = STYLES.find((x) => x.id === id)?.name || id;
        return `${name} (${s.top}/${s.total} positifs)`;
      });
    if (styleLines.length) lessons.push(`Styles qui marchent le mieux pour cet utilisateur : ${styleLines.join(", ")}.`);
    const platformLines = [...byPlatform.entries()].slice(0, 3).map(([id, p]) => {
      const name = PLATFORMS.find((x) => x.id === id)?.label || id;
      return `${name} (${p.top}/${p.total} positifs)`;
    });
    if (platformLines.length) lessons.push(`Plateformes : ${platformLines.join(", ")}.`);
    const topSounds = top.map((r) => r.sound || r.launch?.sound || "").filter(Boolean);
    if (topSounds.length) lessons.push(`Sons associés aux retours positifs : ${Array.from(new Set(topSounds)).slice(0, 4).join(", ")}.`);
    // Durée : compare les formats des retours positifs et négatifs.
    const avg = (list: typeof rated, field: "minDur" | "maxDur" | "avg") => {
      const vals = list
        .map((r) => {
          const l = r.launch;
          if (!l) return NaN;
          if (field === "minDur") return Number(l.minDur);
          if (field === "maxDur") return Number(l.maxDur);
          return ((Number(l.minDur) || 0) + (Number(l.maxDur) || 0)) / 2;
        })
        .filter((n) => Number.isFinite(n) && n > 0);
      return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : NaN;
    };
    const topAvg = avg(top, "avg");
    const flopAvg = avg(flop, "avg");
    if (Number.isFinite(topAvg) && Number.isFinite(flopAvg) && flopAvg > topAvg + 10) {
      lessons.push(`Les formats plus courts (~${Math.round(topAvg)} s) réussissent mieux que les formats plus longs (~${Math.round(flopAvg)} s).`);
    }
    const notes = rated
      .filter((r) => r.note && r.note.length >= 8)
      .slice(0, 2)
      .map((r) => `"${r.note}"${r.launch ? ` (${STYLES.find((x) => x.id === r.launch!.style)?.name || r.launch.style}, ${PLATFORMS.find((x) => x.id === r.launch!.platform)?.label || r.launch.platform})` : ""}`);
    if (notes.length) lessons.push(`Retours terrain à retenir : ${notes.join(" ; ")}.`);
  } else {
    lessons.push(`${launches.length} lancement(s) enregistré(s), encore aucun retour de performance : demande à l'utilisateur ce qui a marché pour apprendre de ses résultats.`);
  }
  return lessons.slice(0, 8);
}

/** Relit les lancements + retours et en déduit ce qui fonctionne (ou pas). */
export async function getAgentInsights(env: Bindings): Promise<AgentInsightSummary> {
  try {
    await ensureTables(env);
    const launchRows = await env.DB.prepare(
      "SELECT * FROM agent_launches ORDER BY created_at DESC LIMIT 30",
    ).all<Record<string, unknown>>();
    const launchList: AgentLaunchRecord[] = (launchRows.results || []).map((r) => ({
      id: String(r.id),
      projectId: r.project_id ? String(r.project_id) : null,
      campaignId: r.campaign_id ? String(r.campaign_id) : null,
      title: clean(r.title, 110) || "Projet sans titre",
      request: r.request ? String(r.request) : undefined,
      style: validStyle(r.style),
      platform: validPlatform(r.platform),
      minDur: r.min_dur != null ? Number(r.min_dur) : undefined,
      maxDur: r.max_dur != null ? Number(r.max_dur) : undefined,
      brandName: r.brand_name ? String(r.brand_name) : undefined,
      brandCategory: r.brand_category ? String(r.brand_category) : undefined,
      sound: r.sound ? String(r.sound) : undefined,
      createdAt: Number(r.created_at ?? 0),
    }));
    if (!launchList.length) {
      const empty = emptyInsights();
      return empty;
    }

    // Statut de rendu + nombre de clips pour les lancements liés à un projet.
    const projectIds = Array.from(new Set(launchList.map((l) => l.projectId).filter(Boolean))) as string[];
    if (projectIds.length) {
      try {
        const placeholders = projectIds.map(() => "?").join(", ");
        const projRows = await env.DB.prepare(
          `SELECT p.id, p.status, (SELECT COUNT(*) FROM clips c WHERE c.project_id = p.id AND c.video_url IS NOT NULL) AS clips_count
           FROM projects p WHERE p.id IN (${placeholders})`,
        )
          .bind(...projectIds)
          .all<Record<string, unknown>>();
        const byId = new Map((projRows.results || []).map((r) => [String(r.id), r]));
        for (const l of launchList) {
          const p = l.projectId ? byId.get(l.projectId) : null;
          if (p) {
            l.status = String(p.status ?? "");
            l.clipsCount = Number(p.clips_count ?? 0);
          }
        }
      } catch {
        // Projets illisibles : les lancements restent utiles sans statut.
      }
    }

    const fbRows = await env.DB.prepare("SELECT * FROM agent_feedback ORDER BY created_at DESC LIMIT 80").all<Record<string, unknown>>();
    const latestByLaunch = new Map<string, Record<string, unknown>>();
    for (const row of fbRows.results || []) {
      const key = row.launch_id ? `l:${String(row.launch_id)}` : row.project_id ? `p:${String(row.project_id)}` : "";
      if (key && !latestByLaunch.has(key)) latestByLaunch.set(key, row);
      if (row.project_id && !latestByLaunch.has(`p:${String(row.project_id)}`)) latestByLaunch.set(`p:${String(row.project_id)}`, row);
    }
    const rated: { rating: AgentFeedbackRating; note?: string; sound?: string; launch?: AgentLaunchRecord }[] = [];
    for (const l of launchList) {
      const fb = latestByLaunch.get(`l:${l.id}`) || (l.projectId ? latestByLaunch.get(`p:${l.projectId}`) : undefined);
      if (fb && RATINGS.includes(String(fb.rating) as AgentFeedbackRating)) {
        l.feedback = String(fb.rating) as AgentFeedbackRating;
        l.feedbackNote = fb.note ? String(fb.note) : undefined;
        l.feedbackAt = Number(fb.created_at ?? 0) || undefined;
        rated.push({
          rating: l.feedback,
          note: l.feedbackNote,
          sound: fb.sound ? String(fb.sound) : l.sound,
          launch: l,
        });
      } else {
        l.feedback = null;
      }
    }
    const wins = rated.filter((r) => r.rating === "top").length;
    return {
      totalLaunches: launchList.length,
      rated: rated.length,
      wins,
      winRate: rated.length ? Math.round((wins / rated.length) * 100) : null,
      lessons: buildLessons(launchList, rated),
      recent: launchList.slice(0, 8),
    };
  } catch (e) {
    console.warn("Apprentissages Clipio illisibles", (e as Error)?.message || e);
    return emptyInsights();
  }
}

/** Texte compact des apprentissages pour le prompt système. */
export function insightsText(insights: AgentInsightSummary | null | undefined): string {
  if (!insights) return "Aucun apprentissage terrain disponible.";
  const lines = [
    `${insights.totalLaunches} lancement(s) enregistré(s), ${insights.rated} retour(s) de performance${insights.winRate != null ? `, taux de retours positifs ${insights.winRate} %` : ""}.`,
  ];
  for (const l of insights.lessons.slice(0, 7)) lines.push(`- ${l}`);
  const recent = insights.recent.slice(0, 3);
  if (recent.length) {
    lines.push("Derniers lancements :");
    for (const r of recent) {
      const st = STYLES.find((s) => s.id === r.style)?.name || r.style;
      const pl = PLATFORMS.find((p) => p.id === r.platform)?.label || r.platform;
      lines.push(
        `- ${r.title} · ${st} · ${pl}${r.brandName ? ` · marque ${r.brandName}` : ""}${r.status ? ` · rendu ${r.status}` : ""}${r.clipsCount ? ` · ${r.clipsCount} clip(s)` : ""}${r.feedback ? ` · retour ${r.feedback}` : ""}`,
      );
    }
  }
  return lines.join("\n");
}
