// Types d'environnement partagés par l'API (Worker Hono) et ses modules.
// En production, l'API tourne dans un Worker Cloudflare (wrangler.jsonc, src/worker/index.ts)
// branché sur Neon et sur GitHub Actions pour le rendu ; les bindings D1/KV/AI/ASSETS restent
// un secours local (Neon sert de base et de stockage via neonD1/neonKV dans neon.ts).

export interface D1Prepared {
  bind(...values: unknown[]): D1Prepared;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  run(): Promise<{ success: boolean; meta?: { changes?: number } }>;
}

export interface D1Database {
  prepare(query: string): D1Prepared;
  batch(statements: D1Prepared[]): Promise<unknown[]>;
}

export interface KVNamespace {
  get(key: string, type?: "text" | "arrayBuffer"): Promise<unknown>;
  put(key: string, value: ArrayBuffer | string, options?: Record<string, unknown>): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface Fetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export interface AiBinding {
  run(model: string, inputs: Record<string, unknown>): Promise<unknown>;
}

export interface Bindings {
  DB: D1Database;
  UPLOADS: KVNamespace;
  /** Optionnel : plus aucun modèle Cloudflare n'est utilisé en production (Whisper local dans la sandbox). */
  AI?: AiBinding;
  ASSETS?: Fetcher;
  APP_NAME: string;
  APP_URL: string;
  GITHUB_REPO: string;
  CHUNK_MB: string;
  MAX_SOURCE_MIN: string;
  STUDIO_PASSWORD?: string;
  /** Second code d'accès facultatif (ami) : espace séparé et isolé (schéma Neon dédié `ami`). */
  STUDIO_FRIEND_PASSWORD?: string;
  SESSION_SECRET?: string;
  RUNNER_SECRET?: string;
  /** Jeton GitHub : suppression des releases de clips et publication des clips par la sandbox. */
  GITHUB_DISPATCH_TOKEN?: string;
  /** Chaîne de connexion PostgreSQL Neon : base + stockage des médias. */
  NEON_DATABASE_URL?: string;
  /** Legacy Vercel : nom de la sandbox persistante qui exécute runner/worker.mjs (inutilisé sur Cloudflare). */
  RENDER_SANDBOX_NAME?: string;
  /** Secret des crons Cloudflare (/api/cron/watchdog toutes les 5 min, /api/cron/auto à 06:00 UTC). */
  CRON_SECRET?: string;
  /** Cerveau conversationnel de Clipio : API compatible OpenAI (Baseten Model APIs). */
  BASETEN_API_KEY?: string;
  BASETEN_MODEL_ID?: string;
  BASETEN_API_URL?: string;
  /** Recherche web pour les tendances et l'extraction de marque (un fournisseur suffit). */
  TAVILY_API_KEY?: string;
  NOVADA_API_KEY?: string;
  BRAVE_SEARCH_API_KEY?: string;
  SERPER_API_KEY?: string;
  /** "1" = désactive les requêtes web externes (tests hors ligne). */
  CLIPIO_RESEARCH_OFFLINE?: string;
  /** Bot assistant Telegram (Bot API) : jeton du bot et chat destinataire par défaut. */
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
}

export type Row = Record<string, unknown>;
