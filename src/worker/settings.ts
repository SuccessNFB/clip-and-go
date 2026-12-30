// Accès à la table D1 `settings` (clé/valeur) : préférences du studio et état du moteur.

import type { Bindings } from "./env";
import { DEFAULT_QUALITY_MIN } from "./constants";
import { nowMs } from "./util";

export async function getSettings(env: Bindings): Promise<Record<string, string>> {
  const { results } = await env.DB.prepare("SELECT key, value FROM settings").all<{ key: string; value: string }>();
  const out: Record<string, string> = {};
  for (const row of results || []) out[String(row.key)] = String(row.value);
  return out;
}

export async function setSetting(env: Bindings, key: string, value: string): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
  )
    .bind(key, value, nowMs())
    .run();
}

export async function deleteSetting(env: Bindings, key: string): Promise<void> {
  await env.DB.prepare("DELETE FROM settings WHERE key = ?").bind(key).run();
}

/** Seuil qualité des campagnes (0–100) : réglage de l'agent automatique, 90 par défaut. */
export function automationQualityMin(settings: Record<string, string>): number {
  const n = Math.round(Number(settings.automation_quality_min));
  if (!Number.isFinite(n)) return DEFAULT_QUALITY_MIN;
  return Math.max(0, Math.min(100, n));
}
