// Types d'environnement partagés par l'API (Worker Hono) et ses modules.
// En production, l'API tourne dans une fonction Vercel (api/index.ts) branchée sur Neon
// et sur une sandbox de rendu Vercel ; les bindings D1/KV/AI/ASSETS restent un secours local.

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
  MAX_UPLOAD_MB: string;
  MAX_SOURCE_MIN: string;
  STUDIO_PASSWORD?: string;
  SESSION_SECRET?: string;
  RUNNER_SECRET?: string;
  /** Jeton GitHub : suppression des releases de clips et publication des clips par la sandbox. */
  GITHUB_DISPATCH_TOKEN?: string;
  /** Chaîne de connexion PostgreSQL Neon : base + stockage des médias. */
  NEON_DATABASE_URL?: string;
  /** Nom de la sandbox Vercel persistante qui exécute runner/worker.mjs. */
  RENDER_SANDBOX_NAME?: string;
  /** Secret du cron Vercel quotidien (/api/cron/watchdog). */
  CRON_SECRET?: string;
}

export type Row = Record<string, unknown>;
