// Types d'environnement Cloudflare partagés par le Worker et ses modules.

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
  AI: AiBinding;
  ASSETS: Fetcher;
  APP_NAME: string;
  APP_URL: string;
  GITHUB_REPO: string;
  CHUNK_MB: string;
  MAX_UPLOAD_MB: string;
  MAX_SOURCE_MIN: string;
  STUDIO_PASSWORD?: string;
  SESSION_SECRET?: string;
  RUNNER_SECRET?: string;
  /** Secret dédié au moteur local (Mac) ; accepté en plus de RUNNER_SECRET sur /api/runner/*. */
  LOCAL_RUNNER_SECRET?: string;
  GITHUB_DISPATCH_TOKEN?: string;
  /** Chaîne de connexion PostgreSQL Neon (secret Wrangler) : base + stockage des médias. */
  NEON_DATABASE_URL?: string;
}

export type Row = Record<string, unknown>;
