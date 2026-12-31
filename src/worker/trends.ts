// Veille tendances & sons pour Clipio.
// - Interroge une vraie recherche web (Tavily / NOVADA / Brave / Serper / DuckDuckGo public)
//   pour les tendances de la semaine et les sons qui montent, sans distinction de plateforme.
// - Fait synthétiser les résultats par le modèle, avec sources. Sans résultat réel, aucune
//   tendance ni musique n'est inventée : seul le playbook clipping est renvoyé (live=false).
// - Cache en base (table agent_trends, créée à la demande) pour éviter les appels répétés.

import type { AgentSoundItem, AgentTrendBrief, AgentTrendItem, BrandKit, PlatformId } from "../shared/types";
import { PLATFORMS } from "../shared/types";
import type { Bindings } from "./env";
import { completeBrainChat, type BrainConfig } from "./brain";
import { categoryPreset, detectCategory, platformRegion, webSearch, type WebResult } from "./research";
import { extractJson } from "./util";

const TREND_TTL_MS = 6 * 60 * 60 * 1000;
const TREND_FALLBACK_TTL_MS = 20 * 60 * 1000;
const ensured = new WeakSet<object>();

async function ensureTrendsTable(env: Bindings): Promise<void> {
  const key = env.DB as unknown as object;
  if (ensured.has(key)) return;
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS agent_trends (
      cache_key TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      updated_at DOUBLE PRECISION NOT NULL
    )`,
  ).run();
  ensured.add(key);
}

async function readTrendCache(env: Bindings, cacheKey: string): Promise<AgentTrendBrief | null> {
  try {
    await ensureTrendsTable(env);
    const row = await env.DB.prepare("SELECT payload, updated_at FROM agent_trends WHERE cache_key = ?")
      .bind(cacheKey)
      .first<Record<string, unknown>>();
    if (!row) return null;
    const updatedAt = Number(row.updated_at ?? 0);
    const brief = JSON.parse(String(row.payload || "")) as AgentTrendBrief;
    const ttl = brief.live ? TREND_TTL_MS : TREND_FALLBACK_TTL_MS;
    if (!brief || !Array.isArray(brief.trends) || Date.now() - updatedAt > ttl) return null;
    return brief;
  } catch {
    return null;
  }
}

async function writeTrendCache(env: Bindings, cacheKey: string, brief: AgentTrendBrief): Promise<void> {
  try {
    await ensureTrendsTable(env);
    await env.DB.prepare(
      `INSERT INTO agent_trends (cache_key, payload, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(cache_key) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
    )
      .bind(cacheKey, JSON.stringify(brief), Date.now())
      .run();
  } catch {
    // Cache facultatif : la veille reste utilisable même sans écriture.
  }
}

/** Playbook clipping toujours disponible (règles qui marchent, indépendantes des modes). */
export function clippingPlaybook(_platform: PlatformId, brand?: BrandKit | null): string[] {
  const base = [
    "Accroche dans la première seconde : phrase la plus forte ou question directe, zéro intro lente.",
    "Garde le format court : 15–45 s pour les comptes qui démarrent, coupe tout ce qui n'apporte pas d'info.",
    "Structure : accroche → contexte en une phrase → payoff concret → chute ou question qui relance.",
    "Sous-titres lisibles en gros, mots-clés surlignés, changement de plan ou de texte toutes les 2–3 s.",
    "Fin en boucle : la dernière phrase peut se relier à la première pour faire tourner la vidéo.",
    "Publie avec une question ou un choix simple en légende pour déclencher les commentaires.",
    "Hashtags : 3 à 5 max, un large (thématique du sujet) + deux de niche + un de marque.",
    "Réponds aux commentaires dans l'heure : c'est le signal le plus rentable pour un petit compte.",
    "Teste une variable à la fois (accroche, durée, son) et compare les vues / rétention à 3 s.",
  ];
  // Playbook unique, sans distinction de plateforme : le même clip se publie partout.
  base.push("Garde l'audio original du rush : un son tendance s'ajoute au moment de publier s'il sert vraiment le clip.");
  base.push("La rétention des 3 premières secondes et le taux de complétion comptent plus que le nombre de likes.");
  const preset = brand ? categoryPreset(brand.category) : null;
  const vibes = brand?.musicVibe?.length ? brand.musicVibe : preset?.musicVibe || [];
  if (vibes.length) base.push(`Univers musical de la marque : ${vibes.join(", ")}.`);
  return base.slice(0, 12);
}

function musicTipFor(_platform: PlatformId): string {
  return "Le montage garde l'audio original du rush. Pour utiliser un son tendance, ajoute-le au moment de publier le clip (le son est lié à la publication, pas au rendu 4K).";
}

function monthYear(): string {
  try {
    return new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric" }).format(new Date());
  } catch {
    return String(new Date().getFullYear());
  }
}

// Recherche unique et générique : Clipio apprend des clips viraux du moment, toutes plateformes confondues.
function buildQueries(_platform: PlatformId, region: string, categoryLabel: string | null, brandName?: string): string[] {
  const my = monthYear();
  const country = region === "FR" ? "France" : region === "US" ? "États-Unis" : region;
  return [
    `clips viraux vidéos courtes tendances sons musiques ${my} ${country}`,
    `viral short form video trends hooks sounds ${my} ${country}`,
    `${brandName ? `${brandName} ` : categoryLabel ? `${categoryLabel} ` : ""}contenus viraux tendances ${my}`,
  ];
}

function fallbackBrief(
  platform: PlatformId,
  region: string,
  brand: BrandKit | null | undefined,
  provider: string,
  live: boolean,
  summary: string,
  sources: { title: string; url: string }[] = [],
): AgentTrendBrief {
  return {
    platform,
    region,
    fetchedAt: Date.now(),
    live,
    provider: provider || undefined,
    summary,
    trends: [],
    sounds: [],
    hashtags: [],
    musicTip: musicTipFor(platform),
    playbook: clippingPlaybook(platform, brand),
    sources,
  };
}

async function synthTrendsWithLLM(
  cfg: BrainConfig,
  _platform: PlatformId,
  region: string,
  brand: BrandKit | null | undefined,
  results: WebResult[],
): Promise<{ summary: string; trends: AgentTrendItem[]; sounds: AgentSoundItem[]; hashtags: string[] } | null> {
  const material = results
    .slice(0, 10)
    .map((r, i) => `[${i + 1}] ${r.title} — ${r.url}\n${r.content.slice(0, 650)}`)
    .join("\n\n");
  const date = new Date().toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
  const prompt = `Tu es veilleur de tendances de vidéos courtes verticales (${region}), nous sommes le ${date}.
À partir UNIQUEMENT des résultats de recherche ci-dessous (aucune invention, aucune musique qui n'est pas citée dans les sources), prépare une veille utile pour Clipio${brand ? `, marque « ${brand.name} » (${brand.categoryLabel || brand.category}, ton ${brand.tone.join(", ") || "libre"})` : ""}.

RÉSULTATS DE RECHERCHE :
${material}

Réponds UNIQUEMENT en JSON valide :
{"summary":"2 phrases max : ce qui monte cette semaine et ce qu'il faut tester","trends":[{"title":"nom court de la tendance/format","detail":"pourquoi ça marche et comment l'utiliser","format":"conseil de format concret"}],"sounds":[{"title":"titre du son ou de la musique","artist":"artiste si cité","vibe":"ambiance","useFor":"pour quel type de clip"}],"hashtags":["#hashtag pertinent"]}
Limites : 5 tendances, 6 sons, 8 hashtags. Si aucun son n'est cité dans les sources, laisse "sounds": []. Ne cite que des sons présents dans les sources. Les hashtags doivent être génériques et pertinents (pas de hashtags inventés sans lien).`;
  let raw = "";
  try {
    raw = await completeBrainChat(
      cfg,
      [
        { role: "system", content: "Tu es un analyste de tendances rigoureux. Tu réponds uniquement en JSON valide, sans texte autour, et tu n'inventes aucun fait ni aucun son absent des sources." },
        { role: "user", content: prompt },
      ],
      { maxTokens: 950, temperature: 0.2, timeoutMs: 14000 },
    );
  } catch {
    return null;
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = extractJson(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const trends: AgentTrendItem[] = [];
  if (Array.isArray(parsed.trends)) {
    for (const item of parsed.trends.slice(0, 6)) {
      if (!item || typeof item !== "object") continue;
      const o = item as Record<string, unknown>;
      const title = String(o.title ?? "").replace(/\s+/g, " ").trim().slice(0, 110);
      const detail = String(o.detail ?? "").replace(/\s+/g, " ").trim().slice(0, 260);
      if (title && detail) trends.push({ title, detail, format: String(o.format ?? "").replace(/\s+/g, " ").trim().slice(0, 160) || undefined });
    }
  }
  const sounds: AgentSoundItem[] = [];
  if (Array.isArray(parsed.sounds)) {
    for (const item of parsed.sounds.slice(0, 6)) {
      if (!item || typeof item !== "object") continue;
      const o = item as Record<string, unknown>;
      const title = String(o.title ?? "").replace(/\s+/g, " ").trim().slice(0, 90);
      if (!title) continue;
      sounds.push({
        title,
        artist: String(o.artist ?? "").replace(/\s+/g, " ").trim().slice(0, 60) || undefined,
        vibe: String(o.vibe ?? "").replace(/\s+/g, " ").trim().slice(0, 60) || undefined,
        useFor: String(o.useFor ?? "").replace(/\s+/g, " ").trim().slice(0, 110) || undefined,
      });
    }
  }
  const hashtags = Array.isArray(parsed.hashtags)
    ? parsed.hashtags
        .map((h) => String(h ?? "").trim())
        .filter((h) => /^#[\p{L}\p{N}_]{2,28}$/u.test(h))
        .slice(0, 10)
    : [];
  const summary = String(parsed.summary ?? "").replace(/\s+/g, " ").trim().slice(0, 320);
  if (!trends.length && !sounds.length && !summary) return null;
  return { summary: summary || `Veille du ${date}.`, trends, sounds, hashtags };
}

export interface TrendBriefArgs {
  platform: PlatformId;
  language?: string;
  brand?: BrandKit | null;
  message?: string;
  force?: boolean;
  /** Catégorie forcée (veille quotidienne par thématique de campagne). */
  category?: string;
}

/** Veille tendances + sons : cache → recherche web réelle → synthèse modèle → repli playbook. */
export async function getTrendBrief(
  env: Partial<Bindings> & { DB: Bindings["DB"] },
  cfg: BrainConfig | null,
  args: TrendBriefArgs,
  onProgress?: (label: string, meta?: string) => void,
): Promise<AgentTrendBrief> {
  const platform: PlatformId = PLATFORMS.some((p) => p.id === args.platform) ? args.platform : "tiktok";
  const region = platformRegion(platform, args.language);
  const detected = args.category || (args.brand && args.brand.category !== "autre" ? args.brand.category : detectCategory(args.message || "").key);
  const preset = categoryPreset(detected);
  const categoryKey = preset.key !== "autre" ? preset.key : "general";
  const cacheKey = `trend:${platform}:${region}:${categoryKey}`;
  const fullEnv = env as Bindings;

  if (!args.force) {
    const cached = await readTrendCache(fullEnv, cacheKey);
    if (cached) {
      onProgress?.("Veille en cache réutilisée", cached.live ? `${cached.trends.length} tendances · ${cached.sounds.length} sons` : "playbook");
      return cached;
    }
  }

  const offline = String(env.CLIPIO_RESEARCH_OFFLINE || "") === "1";
  const queries = buildQueries(platform, region, preset.key !== "autre" ? preset.label : null, args.brand?.name);
  onProgress?.("Recherche des tendances et sons du moment", preset.key !== "autre" ? preset.label : "tendances générales");

  const responses = offline ? [] : await Promise.all(queries.map((q) => webSearch(env, q, { max: 4 })));
  const results: WebResult[] = [];
  let provider = "aucun";
  for (const r of responses) {
    if (r.provider !== "aucun") provider = r.provider;
    for (const item of r.results) {
      if (!results.some((x) => x.url === item.url) && results.length < 10) results.push(item);
    }
  }

  if (!results.length) {
    const brief = fallbackBrief(
      platform,
      region,
      args.brand,
      provider,
      false,
      offline
        ? "Recherche web désactivée : je m'appuie sur le playbook clipping et je ne cite aucune tendance non vérifiée."
        : "Aucune source web accessible pour l'instant : je m'appuie sur le playbook clipping et je ne cite aucune tendance non vérifiée. Ajoute une clé de recherche (TAVILY_API_KEY ou NOVADA_API_KEY) pour la veille en direct.",
    );
    await writeTrendCache(fullEnv, cacheKey, brief);
    return brief;
  }

  const sources = results.slice(0, 6).map((r) => ({ title: r.title.slice(0, 120), url: r.url }));
  let summary = `Veille web du ${new Date().toLocaleDateString("fr-FR")} via ${provider}.`;
  let trends: AgentTrendItem[] = [];
  let sounds: AgentSoundItem[] = [];
  let hashtags: string[] = [];
  const synth = cfg ? await synthTrendsWithLLM(cfg, platform, region, args.brand, results) : null;
  if (synth) {
    summary = synth.summary;
    trends = synth.trends;
    sounds = synth.sounds;
    hashtags = synth.hashtags;
  } else {
    // Sans modèle : on expose les titres réels des sources, sans fabriquer de sons.
    trends = results.slice(0, 5).map((r) => ({
      title: r.title.slice(0, 100),
      detail: (r.content || "Source à consulter.").slice(0, 200),
    }));
    const counts = new Map<string, number>();
    for (const r of results) {
      for (const m of `${r.title} ${r.content}`.matchAll(/#[\p{L}\p{N}_]{3,24}/gu)) {
        const tag = m[0];
        counts.set(tag, (counts.get(tag) || 0) + 1);
      }
    }
    hashtags = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([t]) => t);
  }
  if (!trends.length && !sounds.length) {
    trends = results.slice(0, 4).map((r) => ({ title: r.title.slice(0, 100), detail: (r.content || "Source à consulter.").slice(0, 200) }));
  }

  const brief: AgentTrendBrief = {
    platform,
    region,
    fetchedAt: Date.now(),
    live: true,
    provider,
    summary,
    trends: trends.slice(0, 6),
    sounds: sounds.slice(0, 6),
    hashtags,
    musicTip: musicTipFor(platform),
    playbook: clippingPlaybook(platform, args.brand),
    sources,
  };
  await writeTrendCache(fullEnv, cacheKey, brief);
  return brief;
}

/**
 * Veille quotidienne forcée (cron) : Clipio apprend chaque jour des clips viraux qui sortent,
 * sans distinction de plateforme. Le résultat est remis en cache pour les conversations du jour.
 */
export async function refreshDailyTrendBrief(
  env: Partial<Bindings> & { DB: Bindings["DB"] },
  cfg: BrainConfig | null,
): Promise<AgentTrendBrief | null> {
  // Thématiques des campagnes existantes : la veille du jour couvre le général et chaque univers.
  const categories: string[] = [];
  try {
    const rows = await env.DB.prepare("SELECT brief FROM campaigns").all<{ brief?: string }>();
    for (const r of rows.results || []) {
      try {
        const brief = JSON.parse(String(r.brief || "{}")) as { brandKit?: { category?: string } };
        const cat = String(brief?.brandKit?.category || "");
        if (cat && cat !== "autre" && !categories.includes(cat)) categories.push(cat);
      } catch {
        // Brief illisible : ignoré.
      }
    }
  } catch {
    // Table absente ou illisible : la veille générale suffit.
  }
  let first: AgentTrendBrief | null = null;
  for (const category of [undefined, ...categories.slice(0, 3)]) {
    try {
      const brief = await getTrendBrief(env, cfg, {
        platform: "tiktok",
        force: true,
        message: "clips viraux du moment",
        ...(category ? { category } : {}),
      });
      if (!first || (brief.live && !first.live)) first = brief;
    } catch {
      // Une thématique en échec ne bloque pas les autres.
    }
  }
  return first;
}

/** Texte compact de la veille pour le prompt système. */
export function trendBriefText(trends: AgentTrendBrief | null | undefined): string {
  if (!trends) return "Aucune veille pour ce tour.";
  const lines: string[] = [];
  lines.push(
    `Veille · région ${trends.region} · ${trends.live ? `données web réelles (${trends.provider || "recherche"})` : "playbook seulement, aucune tendance vérifiée"}.`,
  );
  if (trends.summary) lines.push(`Résumé : ${trends.summary}`);
  if (trends.trends.length) {
    lines.push("Tendances / formats :");
    for (const t of trends.trends.slice(0, 5)) lines.push(`- ${t.title} : ${t.detail}${t.format ? ` (${t.format})` : ""}`);
  }
  if (trends.sounds.length) {
    lines.push("Sons / musiques qui montent (à ajouter dans l'app au moment de publier) :");
    for (const s of trends.sounds.slice(0, 6)) {
      lines.push(`- ${s.title}${s.artist ? ` — ${s.artist}` : ""}${s.vibe ? ` (${s.vibe})` : ""}${s.useFor ? ` : ${s.useFor}` : ""}`);
    }
  } else if (trends.live) {
    lines.push("Sons : aucun son précis confirmé par les sources de ce tour (ne pas en inventer).");
  }
  if (trends.hashtags.length) lines.push(`Hashtags : ${trends.hashtags.join(" ")}`);
  lines.push(trends.musicTip);
  if (trends.sources.length) lines.push(`Sources : ${trends.sources.slice(0, 4).map((s) => s.url).join(" | ")}`);
  return lines.join("\n");
}
