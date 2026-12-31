// Recherche web et extraction de marque pour Clipio.
// - Recherche : Tavily, NOVADA, Brave ou Serper si une clé est configurée, sinon recherche
//   publique DuckDuckGo (best effort). Chaque appel est borné dans le temps.
// - Extraction : oEmbed YouTube/TikTok, pages du créateur / de la marque, métadonnées,
//   couleurs du site, puis synthèse structurée par le modèle (ou heuristique locale).
// Aucune donnée n'est inventée : les tendances et musiques ne viennent que de sources réelles.

import type { BrandKit, BrandVideo, PlatformId, StyleId } from "../shared/types";
import { STYLES } from "../shared/types";
import type { Bindings } from "./env";
import { completeBrainChat, type BrainConfig } from "./brain";
import { extractJson } from "./util";

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36 ClipioBot/1.0";

export interface WebResult {
  title: string;
  url: string;
  content: string;
}

export interface WebSearchResponse {
  results: WebResult[];
  provider: string;
}

export interface PageData {
  url: string;
  title: string;
  description: string;
  siteName: string;
  text: string;
  image?: string;
  colors: string[];
  themeColor?: string;
}

export interface OEmbedInfo {
  url: string;
  provider: string;
  title: string;
  authorName: string;
  authorUrl: string;
  thumbnailUrl: string;
}

export interface BrandSeed {
  message: string;
  urls?: string[];
  fileNames?: string[];
  campaignName?: string;
  campaignNotes?: string;
  /** Détection locale uniquement (sans recherche web) : lancement rapide et hors réseau. */
  skipWeb?: boolean;
}

interface Evidence {
  oembed: OEmbedInfo | null;
  pages: PageData[];
  results: WebResult[];
  provider: string;
}

function norm(s: string): string {
  return String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function cleanText(raw: string, max = 7000): string {
  return String(raw || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function decodeEntities(s: string): string {
  return String(s || "")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
}

/**
 * Vérifie qu'une URL est publique (http/https, hôte public, port standard) pour empêcher
 * le serveur d'appeler le réseau interne, la boucle locale ou les métadonnées cloud (SSRF).
 */
export function isSafePublicUrl(raw: string): boolean {
  try {
    const u = new URL(String(raw || "").trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    if (u.username || u.password) return false;
    if (u.port && u.port !== "80" && u.port !== "443") return false;
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
    if (!host) return false;
    if (
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      host.endsWith(".home.arpa") ||
      host === "metadata.google.internal" ||
      host === "::1" ||
      host === "::" ||
      /^f[cd][0-9a-f]{2}:/i.test(host) ||
      /^fe[89ab][0-9a-f]:/i.test(host) ||
      /^::ffff:/i.test(host)
    ) {
      return false;
    }
    const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (v4) {
      const a = Number(v4[1]);
      const b = Number(v4[2]);
      if (v4.slice(1).some((n) => Number(n) > 255)) return false;
      if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
      if (a === 169 && b === 254) return false;
      if (a === 172 && b >= 16 && b <= 31) return false;
      if (a === 192 && b === 168) return false;
      if (a === 100 && b >= 64 && b <= 127) return false;
      if (a === 198 && (b === 18 || b === 19)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, ms = 8000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    // Redirections suivies manuellement : chaque cible est revalidée (anti-SSRF).
    let current = url;
    for (let hop = 0; hop < 4; hop++) {
      if (!isSafePublicUrl(current)) throw new Error("URL non publique refusée");
      const res = await fetch(current, { ...init, redirect: "manual", signal: controller.signal });
      if (![301, 302, 303, 307, 308].includes(res.status)) return res;
      const location = res.headers.get("location");
      if (!location) return res;
      try {
        current = new URL(location, current).toString();
      } catch {
        throw new Error("Redirection invalide");
      }
    }
    throw new Error("Trop de redirections");
  } finally {
    clearTimeout(timer);
  }
}

function normalizeUrl(raw: string): string {
  const u = String(raw || "").trim().replace(/[),.;!?»"']+$/g, "");
  return /^https?:\/\/[^\s]+$/i.test(u) ? u : "";
}

function mapSearchRows(rows: unknown, provider: string): WebSearchResponse {
  const list = Array.isArray(rows) ? rows : [];
  const results: WebResult[] = [];
  for (const row of list.slice(0, 8)) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const url = normalizeUrl(String(r.url ?? r.link ?? r.href ?? ""));
    if (!url) continue;
    const title = String(r.title ?? r.name ?? r.heading ?? url).trim().slice(0, 180);
    const content = cleanText(
      String(r.raw_content ?? r.content ?? r.snippet ?? r.description ?? r.text ?? ""),
      1800,
    );
    if (results.some((x) => x.url === url)) continue;
    results.push({ title, url, content });
  }
  return { results, provider };
}

/** Recherche web réelle. Renvoie aussi le fournisseur utilisé (ou "aucun"). */
export async function webSearch(
  env: Partial<Bindings>,
  query: string,
  opts: { max?: number } = {},
): Promise<WebSearchResponse> {
  const q = String(query || "").trim().slice(0, 300);
  const max = Math.max(1, Math.min(8, opts.max ?? 5));
  if (!q || String(env.CLIPIO_RESEARCH_OFFLINE || "") === "1") return { results: [], provider: "aucun" };

  const tavily = String(env.TAVILY_API_KEY || "").trim();
  if (tavily) {
    try {
      const res = await fetchWithTimeout("https://api.tavily.com/search", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          api_key: tavily,
          query: q,
          max_results: max,
          search_depth: "basic",
          include_raw_content: true,
          include_answer: false,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as Record<string, unknown>;
        const out = mapSearchRows(data.results, "Tavily");
        if (out.results.length) return out;
      }
    } catch {
      // Fournisseur suivant.
    }
  }

  const novada = String(env.NOVADA_API_KEY || "").trim();
  if (novada) {
    try {
      const res = await fetchWithTimeout(
        `https://api.novada.com/search?q=${encodeURIComponent(q)}&api_key=${encodeURIComponent(novada)}&limit=${max}`,
        { headers: { accept: "application/json" } },
      );
      if (res.ok) {
        const data = (await res.json()) as Record<string, unknown>;
        const nested = (data.data && typeof data.data === "object" ? data.data : {}) as Record<string, unknown>;
        const rows =
          data.results ?? data.organic ?? data.organic_results ?? nested.results ?? nested.organic ?? [];
        const out = mapSearchRows(rows, "NOVADA");
        if (out.results.length) return out;
      }
    } catch {
      // Fournisseur suivant.
    }
  }

  const brave = String(env.BRAVE_SEARCH_API_KEY || "").trim();
  if (brave) {
    try {
      const res = await fetchWithTimeout(
        `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(q)}&count=${max}`,
        { headers: { accept: "application/json", "x-subscription-token": brave } },
      );
      if (res.ok) {
        const data = (await res.json()) as Record<string, unknown>;
        const web = (data.web && typeof data.web === "object" ? data.web : {}) as Record<string, unknown>;
        const out = mapSearchRows(web.results, "Brave");
        if (out.results.length) return out;
      }
    } catch {
      // Fournisseur suivant.
    }
  }

  const serper = String(env.SERPER_API_KEY || "").trim();
  if (serper) {
    try {
      const res = await fetchWithTimeout("https://google.serper.dev/search", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": serper },
        body: JSON.stringify({ q, num: max, hl: "fr", gl: "fr" }),
      });
      if (res.ok) {
        const data = (await res.json()) as Record<string, unknown>;
        const out = mapSearchRows(data.organic, "Serper");
        if (out.results.length) return out;
      }
    } catch {
      // Fournisseur suivant.
    }
  }

  // Repli sans clé : recherche publique DuckDuckGo (HTML). Peut être bloquée selon l'hébergeur.
  try {
    const res = await fetchWithTimeout(
      `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}&kl=fr-fr`,
      { headers: { "user-agent": UA, accept: "text/html" } },
      7000,
    );
    if (res.ok) {
      const html = await res.text();
      const rows: { title: string; link: string; snippet: string }[] = [];
      const re = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:<a[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>|<div[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>)?/gi;
      let m: RegExpExecArray | null;
      while ((m = re.exec(html)) && rows.length < max) {
        let link = decodeEntities(m[1] || "");
        try {
          const u = new URL(link, "https://duckduckgo.com");
          const uddg = u.searchParams.get("uddg");
          if (uddg) link = uddg;
        } catch {
          // lien relatif ignoré
        }
        const snippet = cleanText(decodeEntities(m[3] || m[4] || ""), 500);
        if (link.startsWith("http") && !/duckduckgo\.com/i.test(link)) {
          rows.push({ title: cleanText(decodeEntities(m[2] || ""), 180), link, snippet });
        }
      }
      if (rows.length) {
        return {
          provider: "DuckDuckGo",
          results: rows.slice(0, max).map((r) => ({ title: r.title || r.link, url: r.link, content: r.snippet })),
        };
      }
    }
  } catch {
    // Pas de recherche publique accessible.
  }
  return { results: [], provider: "aucun" };
}

/** Récupère une page publique : titre, description, texte et couleurs dominantes du site. */
export async function fetchPageData(url: string, ms = 8000): Promise<PageData | null> {
  const clean = normalizeUrl(url);
  if (!clean) return null;
  try {
    const res = await fetchWithTimeout(clean, { headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml" } }, ms);
    if (!res.ok) return null;
    const type = (res.headers.get("content-type") || "").toLowerCase();
    if (type && !/text\/html|application\/xhtml|text\/plain|application\/json/.test(type)) return null;
    const html = (await res.text()).slice(0, 360000);
    const meta = (name: string): string => {
      const patterns = [
        new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]+content=["']([^"']*)["']`, "i"),
        new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${name}["']`, "i"),
      ];
      for (const re of patterns) {
        const m = html.match(re);
        if (m && m[1]) return decodeEntities(m[1]).trim();
      }
      return "";
    };
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = cleanText(decodeEntities(meta("og:title") || (titleMatch ? titleMatch[1] : "")), 180);
    const description = cleanText(
      decodeEntities(meta("description") || meta("og:description") || meta("twitter:description")),
      500,
    );
    const siteName = cleanText(decodeEntities(meta("og:site_name") || meta("application-name")), 100);
    const image = normalizeUrl(meta("og:image") || meta("twitter:image"));
    const themeColor = /^#[0-9a-f]{3,8}$/i.test(meta("theme-color")) ? meta("theme-color").toLowerCase() : undefined;
    const colorCounts = new Map<string, number>();
    const hexRe = /#([0-9a-f]{6})\b/gi;
    let cm: RegExpExecArray | null;
    while ((cm = hexRe.exec(html)) && colorCounts.size < 400) {
      const hex = `#${cm[1].toLowerCase()}`;
      colorCounts.set(hex, (colorCounts.get(hex) || 0) + 1);
    }
    const colors = [...colorCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([hex]) => hex)
      .filter((hex) => {
        const l = luminance(hex);
        return l > 0.04 && l < 0.94;
      })
      .slice(0, 6);
    return { url: clean, title, description, siteName, text: cleanText(html, 6500), image, colors, themeColor };
  } catch {
    return null;
  }
}

/** oEmbed YouTube / TikTok (ou métadonnées de page sinon) : créateur, titre, miniature. */
export async function fetchOEmbed(url: string): Promise<OEmbedInfo | null> {
  const clean = normalizeUrl(url);
  if (!clean) return null;
  let endpoint = "";
  let provider = "";
  try {
    const host = new URL(clean).hostname.replace(/^www\./, "").toLowerCase();
    if (/youtube\.com|youtu\.be/.test(host)) {
      endpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(clean)}&format=json`;
      provider = "YouTube";
    } else if (/tiktok\.com/.test(host)) {
      endpoint = `https://www.tiktok.com/oembed?url=${encodeURIComponent(clean)}`;
      provider = "TikTok";
    }
  } catch {
    return null;
  }
  if (endpoint) {
    try {
      const res = await fetchWithTimeout(endpoint, { headers: { accept: "application/json", "user-agent": UA } }, 7000);
      if (res.ok) {
        const data = (await res.json()) as Record<string, unknown>;
        const authorName = String(data.author_name ?? data.author_unique_id ?? "").trim();
        if (authorName || data.title) {
          return {
            url: clean,
            provider,
            title: String(data.title ?? "").trim(),
            authorName,
            authorUrl: normalizeUrl(String(data.author_url ?? "")),
            thumbnailUrl: normalizeUrl(String(data.thumbnail_url ?? "")),
          };
        }
      }
    } catch {
      // Repli sur les métadonnées de la page.
    }
  }
  const page = await fetchPageData(clean, 7000);
  if (!page) {
    return { url: clean, provider: provider || "web", title: "", authorName: "", authorUrl: "", thumbnailUrl: "" };
  }
  // « Nom du créateur - YouTube » ou « Nom (@handle) | TikTok »
  let authorName = "";
  const title = page.title || "";
  const yt = title.match(/^(.+?)\s*[-–—]\s*YouTube$/i);
  const tt = title.match(/^(.+?)\s*[\(|]/);
  if (yt) authorName = yt[1].trim();
  else if (provider === "TikTok" && tt) authorName = tt[1].trim();
  return {
    url: clean,
    provider: provider || page.siteName || "web",
    title,
    authorName,
    authorUrl: "",
    thumbnailUrl: page.image || "",
  };
}

// ---------------------------------------------------------------------------
// Catégories de marque et palettes par défaut (utilisées sans indice de couleur fiable)
// ---------------------------------------------------------------------------

export interface CategoryPreset {
  key: string;
  label: string;
  baseStyle: StyleId;
  colors: { accent: string; bg: string; ink: string };
  visualStyle: string;
  tone: string[];
  musicVibe: string[];
}

export const CATEGORY_PRESETS: CategoryPreset[] = [
  {
    key: "humanitaire",
    label: "Humanitaire / cause",
    baseStyle: "clean",
    colors: { accent: "#d8673a", bg: "#fbf5ec", ink: "#2a1a12" },
    visualStyle: "Éditorial chaleureux, lumière naturelle, textes lisibles et sobres, portraits authentiques.",
    tone: ["chaleureux", "engageant", "sincère", "solidaire"],
    musicVibe: ["piano émotionnel", "cordes inspirantes", "ambiance solidaire"],
  },
  {
    key: "streamer",
    label: "Streamer / divertissement live",
    baseStyle: "violet",
    colors: { accent: "#a970ff", bg: "#120d1f", ink: "#ffffff" },
    visualStyle: "Nuit électrique, néons, réactions punchy, sous-titres expressifs et rythme rapide.",
    tone: ["complice", "spontané", "drôle", "énergique"],
    musicVibe: ["phonk", "hyperpop", "EDM punchy", "meme sound"],
  },
  {
    key: "jeu_video",
    label: "Jeu vidéo / gaming",
    baseStyle: "comic",
    colors: { accent: "#ffd23f", bg: "#12121a", ink: "#ffffff" },
    visualStyle: "Contrastes francs, jaune/cyan saturés, gros plans de gameplay, cut rapide et effet BD.",
    tone: ["épique", "fun", "compétitif", "familier"],
    musicVibe: ["electro gaming", "phonk", "trap épique", "8-bit"],
  },
  {
    key: "videaste",
    label: "Vidéaste / réalisateur",
    baseStyle: "cinema",
    colors: { accent: "#e7c48d", bg: "#140d09", ink: "#f7efe2" },
    visualStyle: "Cinématographique, letterbox, étalonnage chaud, plans soignés et silences maîtrisés.",
    tone: ["inspirant", "posé", "authentique", "narratif"],
    musicVibe: ["lo-fi cinématique", "ambient", "bande originale"],
  },
  {
    key: "podcast",
    label: "Podcast / interview",
    baseStyle: "clean",
    colors: { accent: "#ff5a36", bg: "#f4ead8", ink: "#15130f" },
    visualStyle: "Papier crème, typographie éditoriale, citations fortes, mise en page magazine.",
    tone: ["réfléchi", "clair", "direct", "inspirant"],
    musicVibe: ["guitare acoustique", "lo-fi doux", "piano minimal"],
  },
  {
    key: "finance",
    label: "Finance / business",
    baseStyle: "emerald",
    colors: { accent: "#34e3a0", bg: "#06120f", ink: "#ffffff" },
    visualStyle: "Vert émeraude sur nuit, chiffres surlignés, graphiques nets, ton expert.",
    tone: ["expert", "rassurant", "précis", "ambitieux"],
    musicVibe: ["corporate moderne", "électro sobre", "hip-hop instrumental"],
  },
  {
    key: "fitness",
    label: "Sport / fitness",
    baseStyle: "street",
    colors: { accent: "#ff8a1f", bg: "#120b06", ink: "#fff6ea" },
    visualStyle: "Énergie brute, orange brûlé, mouvements rapides, textes qui claquent.",
    tone: ["motivant", "intense", "cash", "positif"],
    musicVibe: ["phonk workout", "trap rapide", "rock énergique"],
  },
  {
    key: "beaute",
    label: "Mode / beauté / lifestyle",
    baseStyle: "terracotta",
    colors: { accent: "#d8673a", bg: "#f6f0e7", ink: "#2a1a12" },
    visualStyle: "Lumière douce, tons crème et terre cuite, cadrage esthétique et rythme léger.",
    tone: ["élégant", "proche", "lumineux", "complémentaire"],
    musicVibe: ["pop douce", "RnB léger", "lofi chic"],
  },
  {
    key: "food",
    label: "Cuisine / food",
    baseStyle: "terracotta",
    colors: { accent: "#c94f2c", bg: "#f8efe3", ink: "#2b1a10" },
    visualStyle: "Plans appétissants, tons chauds, gros plans de texture et gestes simples.",
    tone: ["gourmand", "convivial", "simple", "enthousiaste"],
    musicVibe: ["acoustique joyeux", "lofi cuisine", "jazz léger"],
  },
  {
    key: "education",
    label: "Éducation / formation",
    baseStyle: "sky",
    colors: { accent: "#2f6f9f", bg: "#eef5fb", ink: "#12222f" },
    visualStyle: "Clair et structuré, bleu ciel, schémas lisibles, exemples concrets.",
    tone: ["pédagogue", "clair", "bienveillant", "précis"],
    musicVibe: ["lo-fi study", "piano doux", "électro minimal"],
  },
  {
    key: "voyage",
    label: "Voyage",
    baseStyle: "sky",
    colors: { accent: "#4f86b0", bg: "#f2f7fb", ink: "#142533" },
    visualStyle: "Grands espaces, bleus lumineux, plans aériens et transitions fluides.",
    tone: ["évasion", "chaleureux", "curieux", "inspirant"],
    musicVibe: ["indie folk", "tropical house", "ambient voyage"],
  },
  {
    key: "musique",
    label: "Musique / artiste",
    baseStyle: "violet",
    colors: { accent: "#b9a3ff", bg: "#140f24", ink: "#ffffff" },
    visualStyle: "Nuit violette, lumières de scène, rythme calé sur le beat.",
    tone: ["créatif", "sensible", "incarné", "libre"],
    musicVibe: ["extrait du morceau", "son tendance du moment"],
  },
  {
    key: "autre",
    label: "Marque généraliste",
    baseStyle: "clean",
    colors: { accent: "#d8673a", bg: "#f6f0e7", ink: "#2a1a12" },
    visualStyle: "Direction éditoriale sobre et chaleureuse, fidèle aux couleurs de la marque.",
    tone: ["clair", "proche", "professionnel"],
    musicVibe: ["lo-fi doux", "instrumental moderne"],
  },
];

export function categoryPreset(key: string): CategoryPreset {
  return CATEGORY_PRESETS.find((c) => c.key === key) || CATEGORY_PRESETS[CATEGORY_PRESETS.length - 1];
}

const CATEGORY_WORDS: [string, RegExp][] = [
  [
    "humanitaire",
    /\b(?:humanitaire|humanitaires|association|associatif|ong|charite|caritatif|solidaire|solidarite|benefice|benévole|benevole|benevolat|sensibilisation|refugie|refugies|pauvrete|precarite|ecologie|environnement|climat|don|dons|collecte|entraide|cause)\b/,
  ],
  ["streamer", /\b(?:streamer|streamers|twitch|kick|streameur|streaming|live|live stream|youtube live|reaction|react)\b/],
  [
    "jeu_video",
    /\b(?:jeu video|jeux video|jeu(?:x)?|gaming|gamer|gamers|gameur|gameurs|gameplay|game|games|esport|e-sport|fortnite|valorant|minecraft|roblox|fps|rpg|speedrun|lets play|let's play|playstation|xbox|nintendo|steam)\b/,
  ],
  [
    "videaste",
    /\b(?:videaste|videastes|monteur|monteuse|realisateur|realisatrice|cinéaste|cineaste|youtubeur|youtubeuse|createur video|createurs video|createur de contenu|contenu video|vlog|vlogueur|documentaire|documentariste|drone|film)\b/,
  ],
  ["podcast", /\b(?:podcast|podcasts|interview|interviews|talk|talk show|micro|emission)\b/],
  [
    "finance",
    /\b(?:finance|financier|business|entrepreneur|entrepreneuriat|immobilier|crypto|cryptos|bourse|trading|e-commerce|ecommerce|marketing|vente|investissement|startup)\b/,
  ],
  ["fitness", /\b(?:fitness|musculation|sport|sportif|gym|running|course|trail|crossfit|yoga|pilates|sante|nutrition|workout|bodybuilding)\b/],
  ["beaute", /\b(?:mode|beaute|beauty|maquillage|makeup|coiffure|skincare|cosmetique|lifestyle|shopping|fashion|look)\b/],
  ["food", /\b(?:cuisine|food|recette|recettes|restaurant|patisserie|boulangerie|manger|plat|chef|foodblog)\b/],
  ["education", /\b(?:education|apprentissage|formation|formations|cours|professeur|enseignant|etudiant|etudiants|science|sciences|histoire|maths|langue|langues|conseil|conseils|astuce|astuces)\b/],
  ["voyage", /\b(?:voyage|voyages|travel|tourisme|vacances|destination|vanlife|roadtrip|backpack)\b/],
  ["musique", /\b(?:musique|music|chanteur|chanteuse|rappeur|rapeur|rap|dj|beatmaker|artiste musical|album|concert)\b/],
];

export function detectCategory(...texts: (string | undefined | null)[]): CategoryPreset {
  const hay = norm(texts.filter(Boolean).join(" "));
  for (const [key, re] of CATEGORY_WORDS) {
    if (re.test(hay)) return categoryPreset(key);
  }
  return categoryPreset("autre");
}

// ---------------------------------------------------------------------------
// Couleurs : validation, contraste et luminance
// ---------------------------------------------------------------------------

export function normalizeHex(raw: unknown): string | null {
  const s = String(raw ?? "").trim().toLowerCase();
  const m = s.match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!m) return null;
  const h = m[1];
  if (h.length === 3) return `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`;
  return `#${h}`;
}

function channel(v: number): number {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function luminance(hex: string): number {
  const h = normalizeHex(hex) || "#000000";
  const r = parseInt(h.slice(1, 3), 16);
  const g = parseInt(h.slice(3, 5), 16);
  const b = parseInt(h.slice(5, 7), 16);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(a: string, b: string): number {
  const l1 = luminance(a);
  const l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

export function readableInk(bg: string): string {
  return luminance(bg) > 0.45 ? "#15130f" : "#ffffff";
}

// ---------------------------------------------------------------------------
// Extraction de marque
// ---------------------------------------------------------------------------

function compact(s: string, max: number): string {
  return String(s || "").replace(/\s+/g, " ").trim().slice(0, max);
}

function strList(raw: unknown, maxItems = 8, maxChars = 90): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((x) => compact(typeof x === "string" ? x : "", maxChars))
    .filter((x) => x.length >= 2)
    .slice(0, maxItems);
}

function validStyle(raw: unknown, fallback: StyleId): StyleId {
  return STYLES.some((s) => s.id === raw) ? (raw as StyleId) : fallback;
}

function fileStemHint(fileNames: string[] | undefined): string {
  const generic = new Set([
    "video", "videos", "clip", "clips", "final", "raw", "export", "film", "sequence", "projet", "campagne",
    "montage", "tiktok", "youtube", "reels", "shorts", "rush", "rushes", "capture", "screen", "recording",
    "enregistrement", "partie", "part", "episode", "ep", "test", "demo", "nouveau", "nouvelle", "mon",
  ]);
  for (const name of (fileNames || []).slice(0, 6)) {
    const stem = norm(String(name || "").replace(/\.[a-z0-9]{1,6}$/i, ""))
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
    if (!stem) continue;
    const parts = stem.split(/\s+/).filter((w) => w.length >= 3 && !generic.has(w) && !/^\d+$/.test(w));
    if (parts.length) {
      // Premier mot significatif : souvent le nom de la marque ou du créateur.
      const candidate = parts.slice(0, 2).join(" ");
      if (candidate.length >= 3) return candidate;
    }
  }
  return "";
}

function buildHeuristicBrand(seed: BrandSeed, evidence: Evidence): BrandKit | null {
  const oembed = evidence.oembed;
  const pageTexts = [oembed?.title, oembed?.authorName, ...evidence.pages.map((p) => `${p.title} ${p.description} ${p.text.slice(0, 1200)}`), ...evidence.results.map((r) => `${r.title} ${r.content}`)];
  const messageCategory = detectCategory(seed.message, seed.campaignName, seed.campaignNotes, ...(seed.fileNames || []));
  const evidenceCategory = detectCategory(...pageTexts, oembed?.authorName, oembed?.title);
  const preset = messageCategory.key !== "autre" ? messageCategory : evidenceCategory;
  const creatorName = compact(oembed?.authorName || "", 60);
  const fileHint = fileStemHint(seed.fileNames);
  const campaignName = compact(seed.campaignName || "", 60);
  const brandName = creatorName || campaignName || (fileHint ? fileHint.replace(/\b\w/g, (c) => c.toUpperCase()) : "");
  const hasSignal = Boolean(creatorName || evidence.results.length || evidence.pages.length || preset.key !== "autre" || fileHint);
  if (!hasSignal) return null;

  const themeColor = normalizeHex(evidence.pages.find((p) => p.themeColor)?.themeColor);
  const pageColor = evidence.pages.flatMap((p) => p.colors).map(normalizeHex).find(Boolean) || null;
  const accent = themeColor || pageColor || preset.colors.accent;
  const bg = preset.colors.bg;
  const ink = contrastRatio(bg, preset.colors.ink) >= 4.2 ? preset.colors.ink : readableInk(bg);
  const contextText = [seed.message, seed.campaignName, seed.campaignNotes, oembed?.title, ...evidence.pages.map((p) => p.description || p.text.slice(0, 300)), ...evidence.results.map((r) => r.content)].filter(Boolean).join(" ");
  const keywords = Array.from(
    new Set(
      norm(contextText)
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 5 && !["video", "videos", "clips", "clip", "pour", "avec", "dans", "cette", "leurs", "faire", "creer", "projet", "marque"].includes(w)),
    ),
  ).slice(0, 8);

  return {
    name: brandName || `Marque ${preset.label}`,
    category: preset.key,
    categoryLabel: preset.label,
    tagline: compact(oembed?.title || evidence.pages[0]?.description || "", 120) || undefined,
    description: compact(evidence.pages[0]?.description || evidence.results[0]?.content || contextText, 500) || undefined,
    tone: preset.tone,
    audience: undefined,
    values: [],
    keywords,
    colors: { accent, bg, ink },
    font: preset.baseStyle === "affiche" || preset.baseStyle === "comic" ? "sans" : "display",
    visualStyle: preset.visualStyle,
    baseStyle: preset.baseStyle,
    styleRationale: `Direction ${preset.label.toLowerCase()} : mise en page ${STYLES.find((s) => s.id === preset.baseStyle)?.name || preset.baseStyle} et palette de la marque.`,
    doList: ["Rester fidèle aux couleurs et au ton de la marque", "Accroche dès la première seconde"],
    avoid: ["Le style générique sans rapport avec la marque", "Les promesses chiffrées non vérifiées"],
    musicVibe: preset.musicVibe,
    sources: [
      ...(oembed ? [{ title: oembed.provider || "Vidéo source", url: oembed.url }] : []),
      ...evidence.pages.filter((p) => p.title || p.description).map((p) => ({ title: p.title || p.url, url: p.url })),
      ...evidence.results.slice(0, 4).map((r) => ({ title: r.title, url: r.url })),
    ].slice(0, 8),
    confidence: creatorName ? 0.68 : preset.key !== "autre" ? 0.58 : 0.4,
  };
}

async function synthBrandWithLLM(
  cfg: BrainConfig,
  seed: BrandSeed,
  evidence: Evidence,
  fallback: BrandKit | null,
): Promise<BrandKit | null> {
  const styles = STYLES.map((s) => `${s.id} : ${s.name} — ${s.description}`).join("\n");
  const categories = CATEGORY_PRESETS.map((c) => `${c.key} (${c.label})`).join(", ");
  const evidenceLines: string[] = [];
  if (evidence.oembed) {
    evidenceLines.push(`Vidéo source (${evidence.oembed.provider}) : titre="${evidence.oembed.title || "?"}", créateur="${evidence.oembed.authorName || "?"}", url=${evidence.oembed.url}`);
  }
  if (evidence.pages.length) {
    for (const p of evidence.pages.slice(0, 4)) {
      evidenceLines.push(`Page ${p.url} | titre="${p.title}" | description="${p.description}" | couleurs hex détectées=${[...(p.themeColor ? [p.themeColor] : []), ...p.colors].join(", ") || "aucune"} | site="${p.siteName}"`);
      if (p.text) evidenceLines.push(`Texte page (extrait) : ${p.text.slice(0, 1200)}`);
    }
  }
  if (evidence.results.length) {
    for (const r of evidence.results.slice(0, 6)) {
      evidenceLines.push(`Résultat web : "${r.title}" (${r.url}) — ${r.content.slice(0, 450)}`);
    }
  }
  if (seed.campaignName || seed.campaignNotes) {
    evidenceLines.push(`Brief / projet : "${seed.campaignName || ""}" ${seed.campaignNotes ? `— ${seed.campaignNotes.slice(0, 600)}` : ""}`);
  }
  if (seed.fileNames?.length) evidenceLines.push(`Fichiers joints : ${seed.fileNames.slice(0, 6).join(", ")}`);
  const prompt = `Tu es directeur de marque et stratège de contenu court. Analyse les preuves ci-dessous et extrais l'identité de marque COMPLÈTE du créateur / de la marque / du projet, pour que Clipio habille ses clips d'une direction visuelle fidèle (jamais un style générique qui ne correspond pas).

DEMANDE DE L'UTILISATEUR :
"""${seed.message.slice(0, 900)}"""

PREUVES RÉELLES (web, oEmbed, pages, brief) :
${evidenceLines.join("\n") || "(aucune preuve externe : déduis uniquement de la demande, sans inventer de faits)"}

CATÉGORIES POSSIBLES : ${categories}
STYLES DE MISE EN PAGE DISPONIBLES (choisis le layout le plus compatible avec la marque) :
${styles}

RÈGLES :
- N'invente pas de faits absents des preuves. Si une information manque (audience, valeurs), laisse une chaîne vide ou une liste vide.
- Catégorie : choisis la plus juste (humanitaire, streamer, jeu_video, videaste, podcast, finance, fitness, beaute, food, education, voyage, musique, autre).
- Couleurs : utilise en priorité une couleur hex détectée sur le site / les preuves pour l'accent ; pour bg et ink, choisis une palette lisible et cohérente avec la marque (bg clair ou sombre selon l'univers, ink contrasté). format #rrggbb obligatoire.
- baseStyle : layout le plus fidèle à la marque (ex. humanitaire → clean/terracotta/sky ; streamer/gaming → violet/comic/neon ; vidéaste/cinéma → cinema/affiche ; podcast/conseil → clean ; finance → emerald ; sport → street ; mode/beauté → terracotta/sky).
- styleRationale : une phrase qui explique pourquoi ce layout et cette palette collent à la marque.
- Ton, audience, valeurs, mots-clés, doList, avoid, musicVibe : courts, concrets, en français.
Réponds UNIQUEMENT par un JSON valide :
{"name":"...","category":"...","tagline":"...","description":"...","tone":["..."],"audience":"...","values":["..."],"keywords":["..."],"colors":{"accent":"#rrggbb","bg":"#rrggbb","ink":"#rrggbb"},"font":"display|sans","visualStyle":"...","baseStyle":"...","styleRationale":"...","doList":["..."],"avoid":["..."],"musicVibe":["..."],"confidence":0.8}`;

  let raw = "";
  try {
    raw = await completeBrainChat(
      cfg,
      [
        { role: "system", content: "Tu es un analyste de marque rigoureux. Tu réponds uniquement en JSON valide, sans texte autour." },
        { role: "user", content: prompt },
      ],
      { maxTokens: 900, temperature: 0.2, timeoutMs: 14000 },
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
  const category = CATEGORY_PRESETS.some((c) => c.key === parsed.category) ? String(parsed.category) : fallback?.category || detectCategory(seed.message).key;
  const preset = categoryPreset(category);
  const rawColors = (parsed.colors && typeof parsed.colors === "object" ? parsed.colors : {}) as Record<string, unknown>;
  const bg = normalizeHex(rawColors.bg) || fallback?.colors.bg || preset.colors.bg;
  const accent = normalizeHex(rawColors.accent) || fallback?.colors.accent || preset.colors.accent;
  let ink = normalizeHex(rawColors.ink) || fallback?.colors.ink || preset.colors.ink;
  if (contrastRatio(bg, ink) < 4.2) ink = readableInk(bg);
  const baseStyle = validStyle(parsed.baseStyle, fallback?.baseStyle || preset.baseStyle);
  const sources = [
    ...(evidence.oembed ? [{ title: evidence.oembed.provider || "Vidéo source", url: evidence.oembed.url }] : []),
    ...evidence.pages.filter((p) => p.title || p.description).map((p) => ({ title: p.title || p.url, url: p.url })),
    ...evidence.results.slice(0, 5).map((r) => ({ title: r.title, url: r.url })),
  ].slice(0, 8);
  const name = compact(String(parsed.name || fallback?.name || ""), 70);
  if (!name) return fallback;
  const confidenceRaw = Number(parsed.confidence);
  return {
    name,
    category,
    categoryLabel: compact(String(parsed.categoryLabel || preset.label), 60),
    tagline: compact(String(parsed.tagline || fallback?.tagline || ""), 140) || undefined,
    description: compact(String(parsed.description || fallback?.description || ""), 600) || undefined,
    tone: strList(parsed.tone, 6, 40).length ? strList(parsed.tone, 6, 40) : fallback?.tone || preset.tone,
    audience: compact(String(parsed.audience || fallback?.audience || ""), 140) || undefined,
    values: strList(parsed.values, 6, 50),
    keywords: strList(parsed.keywords, 10, 40),
    colors: { accent, bg, ink },
    font: (["display", "sans", "condensed", "editorial", "serif", "script"].includes(String(parsed.font))
      ? parsed.font
      : fallback?.font || "display") as "display" | "sans" | "condensed" | "editorial" | "serif" | "script",
    visualStyle: compact(String(parsed.visualStyle || fallback?.visualStyle || preset.visualStyle), 260),
    baseStyle,
    styleRationale: compact(String(parsed.styleRationale || fallback?.styleRationale || ""), 240) || undefined,
    doList: strList(parsed.doList, 6, 110),
    avoid: strList(parsed.avoid, 6, 110),
    musicVibe: strList(parsed.musicVibe, 6, 50).length ? strList(parsed.musicVibe, 6, 50) : preset.musicVibe,
    sources: sources.length ? sources : fallback?.sources || [],
    confidence: Number.isFinite(confidenceRaw) ? Math.max(0.1, Math.min(1, confidenceRaw)) : fallback?.confidence ?? 0.65,
  };
}

/**
 * Extrait la marque complète à partir de la demande, des liens vidéo, des noms de fichiers,
 * du brief et d'une vraie recherche web. Retourne null si aucun signal de marque n'existe.
 */
/** Identifiant YouTube d'un lien (youtu.be, watch?v=, shorts, live, embed). */
export function youtubeVideoId(url: string): string | null {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, "").toLowerCase();
    if (host === "youtu.be") return u.pathname.split("/").filter(Boolean)[0] || null;
    if (/(?:^|\.)youtube(?:-nocookie)?\.com$/.test(host)) {
      const v = u.searchParams.get("v");
      if (v) return v;
      const m = u.pathname.match(/\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{6,})/);
      if (m) return m[1];
    }
  } catch {}
  return null;
}

/** Preuve de lecture de la vidéo : miniature (oEmbed ou YouTube), titre, auteur et sujet déduit. */
function buildVideoProof(url: string, oembed: OEmbedInfo | null, brand: BrandKit): BrandVideo | null {
  const clean = normalizeUrl(url || oembed?.url || "");
  if (!clean) return null;
  const ytId = youtubeVideoId(clean);
  const thumb = oembed?.thumbnailUrl || (ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : "");
  const title = compact(oembed?.title || "", 120);
  const authorName = compact(oembed?.authorName || "", 60);
  const subject = brand.category && brand.category !== "autre" ? brand.categoryLabel || brand.category : "";
  if (!title && !authorName && !thumb) return null;
  return {
    url: clean,
    ...(title ? { title } : {}),
    ...(authorName ? { authorName } : {}),
    ...(thumb ? { thumbnailUrl: thumb } : {}),
    ...(oembed?.provider ? { provider: oembed.provider } : {}),
    ...(subject ? { subject } : {}),
  };
}

export async function extractBrandProfile(
  env: Partial<Bindings>,
  cfg: BrainConfig | null,
  seed: BrandSeed,
  onProgress?: (label: string, meta?: string) => void,
): Promise<BrandKit | null> {
  const offline = seed.skipWeb === true || String(env.CLIPIO_RESEARCH_OFFLINE || "") === "1";
  const urls = offline
    ? []
    : Array.from(new Set([...(seed.urls || []), ...(String(seed.message || "").match(/https?:\/\/[^\s<>"']+/gi) || [])]))
        .map(normalizeUrl)
        .filter(Boolean)
        .slice(0, 2);

  const oembedList = (await Promise.all(urls.map((u) => fetchOEmbed(u)))).filter(Boolean) as OEmbedInfo[];
  const oembed = oembedList[0] || null;
  const creatorName = compact(oembed?.authorName || "", 60);
  const creatorUrl = normalizeUrl(oembed?.authorUrl || "");

  const messageCategory = detectCategory(seed.message, seed.campaignName, seed.campaignNotes, ...(seed.fileNames || []));
  const subject = creatorName || compact(seed.campaignName || "", 50) || fileStemHint(seed.fileNames);
  const queries: string[] = [];
  if (creatorName) {
    queries.push(`"${creatorName}" créateur chaîne bio`);
    queries.push(`"${creatorName}" avis identité contenu`);
  } else if (subject) {
    queries.push(`"${subject}" ${messageCategory.key !== "autre" ? messageCategory.label : "marque"}`);
  } else if (messageCategory.key !== "autre") {
    const excerpt = compact(seed.message, 140);
    queries.push(`${messageCategory.label} ${excerpt}`);
  }
  const searchResponses = offline ? [] : await Promise.all(queries.slice(0, 2).map((q) => webSearch(env, q, { max: 4 })));
  const results: WebResult[] = [];
  let provider = "aucun";
  for (const r of searchResponses) {
    if (r.provider !== "aucun") provider = r.provider;
    for (const item of r.results) if (!results.some((x) => x.url === item.url) && results.length < 7) results.push(item);
  }
  onProgress?.(creatorName ? `Créateur identifié : ${creatorName}` : subject ? `Sujet : ${subject}` : "Analyse du brief et des fichiers");

  const pageUrls = [creatorUrl, ...results.map((r) => r.url)]
    .map(normalizeUrl)
    .filter(Boolean)
    .filter((u, i, arr) => arr.indexOf(u) === i)
    .slice(0, 3);
  const pages = offline ? [] : ((await Promise.all(pageUrls.map((u) => fetchPageData(u)))).filter(Boolean) as PageData[]);
  const evidence: Evidence = { oembed, pages, results, provider };

  const fallback = buildHeuristicBrand(seed, evidence);
  if (!fallback) return null;
  let brand: BrandKit = fallback;
  if (cfg) {
    const llmBrand = await synthBrandWithLLM(cfg, seed, evidence, fallback);
    if (llmBrand) brand = llmBrand;
  }
  // Preuve de lecture : la vidéo source est bien récupérée et comprise (miniature + sujet).
  const video = buildVideoProof(urls[0] || oembed?.url || "", oembed, brand);
  return video ? { ...brand, video } : brand;
}

/** Résumé texte de la marque (injecté dans le prompt et dans le brief de campagne). */
export function brandSummary(brand: BrandKit | null | undefined): string {
  if (!brand) return "Aucune marque identifiée pour ce tour.";
  const lines = [
    `Marque : ${brand.name} (${brand.categoryLabel || brand.category}) — confiance ${Math.round((brand.confidence ?? 0.6) * 100)} %.`,
    brand.video
      ? `Vidéo source récupérée : ${brand.video.title || brand.video.url}${brand.video.authorName ? ` de ${brand.video.authorName}` : ""}${brand.video.subject ? ` — sujet : ${brand.video.subject}` : ""}.`
      : "",
    brand.tagline ? `Accroche / positionnement : ${brand.tagline}` : "",
    brand.description ? `Description : ${brand.description}` : "",
    brand.tone.length ? `Ton : ${brand.tone.join(", ")}.` : "",
    brand.audience ? `Audience : ${brand.audience}.` : "",
    brand.values.length ? `Valeurs : ${brand.values.join(", ")}.` : "",
    brand.keywords.length ? `Mots-clés : ${brand.keywords.join(", ")}.` : "",
    `Palette : accent ${brand.colors.accent}, fond ${brand.colors.bg}, texte ${brand.colors.ink}.`,
    brand.visualStyle ? `Direction visuelle : ${brand.visualStyle}` : "",
    `Layout de base : ${STYLES.find((s) => s.id === brand.baseStyle)?.name || brand.baseStyle}${brand.styleRationale ? ` (${brand.styleRationale})` : ""}.`,
    brand.doList.length ? `À faire : ${brand.doList.join(" ; ")}.` : "",
    brand.avoid.length ? `À éviter : ${brand.avoid.join(" ; ")}.` : "",
    brand.musicVibe.length ? `Univers musical : ${brand.musicVibe.join(", ")}.` : "",
    brand.sources.length ? `Sources : ${brand.sources.map((s) => s.url).slice(0, 5).join(" | ")}` : "",
  ];
  return lines.filter(Boolean).join("\n");
}

/** Texte de marque ajouté aux notes du brief pour que l'analyse et le copy restent fidèles. */
export function brandBriefNote(brand: BrandKit | null | undefined): string {
  if (!brand) return "";
  const parts = [
    `[Marque] ${brand.name} — ${brand.categoryLabel || brand.category}.`,
    brand.tone.length ? `Ton : ${brand.tone.join(", ")}.` : "",
    brand.audience ? `Audience : ${brand.audience}.` : "",
    brand.values.length ? `Valeurs : ${brand.values.join(", ")}.` : "",
    brand.keywords.length ? `Mots-clés : ${brand.keywords.join(", ")}.` : "",
    brand.doList.length ? `À faire : ${brand.doList.join(" ; ")}.` : "",
    brand.avoid.length ? `À éviter : ${brand.avoid.join(" ; ")}.` : "",
    `Palette : ${brand.colors.accent} / ${brand.colors.bg} / ${brand.colors.ink}.`,
    brand.visualStyle ? `Direction visuelle : ${brand.visualStyle}` : "",
  ];
  return parts.filter(Boolean).join(" ");
}

export function platformRegion(platform: PlatformId, language?: string): string {
  const l = (language || "fr").toLowerCase().slice(0, 2);
  if (l === "fr") return "FR";
  if (l === "es") return "ES";
  if (l === "de") return "DE";
  if (l === "it") return "IT";
  if (l === "pt") return "PT";
  if (l === "en") return "US";
  return "FR";
}
