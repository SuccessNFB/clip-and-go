// Couche Neon (PostgreSQL serverless) : base de données + stockage privé des médias.
//
// Le Worker garde son code écrit pour D1/KV : ce module fournit des adaptateurs compatibles
// (DB.prepare/bind/first/all/run/batch et UPLOADS.get/put/delete) branchés sur Neon via HTTP.
// Sans NEON_DATABASE_URL, les bindings D1/KV d'origine restent utilisés (secours).

import { neon } from "@neondatabase/serverless";
import type { Bindings, D1Database, D1Prepared, KVNamespace } from "./env";

type NeonQuery = ReturnType<ReturnType<typeof neon>["query"]>;

/** Espace de travail : « owner » = schéma public (historique), « friend » = schéma dédié `ami`. */
export type Workspace = "owner" | "friend";

/** Schéma PostgreSQL isolé pour l'espace ami : aucune donnée du propriétaire n'y est visible. */
export const FRIEND_SCHEMA = "ami";

/** Tables de l'application (les requêtes les nomment sans schéma : on les qualifie pour l'ami). */
const APP_TABLES = new Set([
  "projects",
  "clips",
  "posts",
  "settings",
  "campaigns",
  "campaign_files",
  "kv_store",
  "agent_memory",
  "agent_trends",
  "agent_launches",
  "agent_feedback",
  "agent_conversations",
  "agent_messages",
  "project_live",
]);

const TABLE_INTRODUCERS = new Set(["from", "join", "into", "update", "table", "exists", "on"]);

/**
 * Préfixe par le schéma les noms de tables (FROM, JOIN, INTO, UPDATE, TABLE, EXISTS, ON d'un
 * index). Sans schéma, la requête reste inchangée. Les chaînes '…' et commentaires -- sont ignorés.
 */
export function qualifyTables(sql: string, schema: string | null): string {
  if (!schema) return sql;
  let out = "";
  let prevWord = "";
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const ch = sql[i];
    if (ch === "'") {
      let j = i + 1;
      while (j < n) {
        if (sql[j] === "'") {
          if (sql[j + 1] === "'") j += 2;
          else {
            j++;
            break;
          }
        } else j++;
      }
      out += sql.slice(i, j);
      i = j;
      prevWord = "";
      continue;
    }
    if (ch === "-" && sql[i + 1] === "-") {
      let j = sql.indexOf("\n", i);
      if (j === -1) j = n;
      out += sql.slice(i, j);
      i = j;
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      while (j < n) {
        if (sql[j] === '"') {
          if (sql[j + 1] === '"') j += 2;
          else {
            j++;
            break;
          }
        } else j++;
      }
      out += sql.slice(i, j);
      i = j;
      prevWord = '"';
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_]/.test(sql[j])) j++;
      const word = sql.slice(i, j);
      const lower = word.toLowerCase();
      out += APP_TABLES.has(lower) && TABLE_INTRODUCERS.has(prevWord) ? `${schema}.${word}` : word;
      prevWord = lower;
      i = j;
      continue;
    }
    out += ch;
    if (ch === ".") {
      // « public.projects » reste explicite : le mot suivant n'est pas un nom de table nu.
      prevWord = ".";
    } else if (!/\s/.test(ch)) {
      prevWord = "";
    }
    i++;
  }
  return out;
}

/** Traduit les placeholders `?` de SQLite en `$1, $2…` Postgres (hors chaînes). */
export function sqliteToPg(sql: string): string {
  let out = "";
  let n = 0;
  let inSingle = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      out += ch;
      if (inSingle && sql[i + 1] === "'") {
        out += "'";
        i++;
      } else {
        inSingle = !inSingle;
      }
    } else if (ch === "?" && !inSingle) {
      n++;
      out += `$${n}`;
    } else {
      out += ch;
    }
  }
  return out;
}

function normalizeParams(values: unknown[]): unknown[] {
  return values.map((v) => (v === undefined ? null : v));
}

/** Base de données Neon exposée avec l'interface D1 utilisée par le Worker. */
export function neonD1(connectionString: string, workspace: Workspace = "owner"): D1Database {
  const sql = neon(connectionString);
  const schema = workspace === "friend" ? FRIEND_SCHEMA : null;

  class Prepared implements D1Prepared {
    readonly text: string;
    readonly params: unknown[];
    readonly schema: string | null;

    constructor(text: string, params: unknown[] = [], schema: string | null = null) {
      this.text = text;
      this.params = params;
      this.schema = schema;
    }

    bind(...values: unknown[]): D1Prepared {
      return new Prepared(this.text, normalizeParams(values), this.schema);
    }

    query(): NeonQuery {
      return sql.query(qualifyTables(sqliteToPg(this.text), this.schema), this.params) as NeonQuery;
    }

    async first<T = Record<string, unknown>>(): Promise<T | null> {
      const rows = (await this.query()) as unknown as T[];
      return rows[0] ?? null;
    }

    async all<T = Record<string, unknown>>(): Promise<{ results?: T[] }> {
      const rows = (await this.query()) as unknown as T[];
      return { results: rows };
    }

    async run(): Promise<{ success: boolean; meta?: { changes?: number } }> {
      const rows = (await this.query()) as unknown as unknown[];
      const list = Array.isArray(rows) ? rows : [];
      // `results` porte les lignes des requêtes RETURNING (ex. claim atomique d'un projet).
      return { success: true, meta: { changes: list.length }, results: list } as { success: boolean; meta?: { changes?: number } };
    }
  }

  return {
    prepare(query: string) {
      return new Prepared(query, [], schema);
    },
    async batch(statements: D1Prepared[]) {
      if (!statements.length) return [];
      const queries = statements.map((s) => (s as Prepared).query());
      return sql.transaction(queries as Parameters<typeof sql.transaction>[0]) as Promise<unknown[]>;
    },
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  // Buffer (nodejs_compat sur Cloudflare Workers, Node en local) : natif et rapide, pas de
  // boucle JS sur des morceaux de 4 Mo (limite de temps CPU des Workers).
  if (typeof Buffer !== "undefined") return Buffer.from(bytes).toString("base64");
  let bin = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== "undefined") return new Uint8Array(Buffer.from(b64, "base64"));
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Stockage privé Neon (table `kv_store`) exposé avec l'interface KV du Worker. */
export function neonKV(connectionString: string, workspace: Workspace = "owner"): KVNamespace {
  const sql = neon(connectionString);
  // Espace ami : même structure dans son propre schéma, aucun fichier du propriétaire accessible.
  const kvTable = workspace === "friend" ? `${FRIEND_SCHEMA}.kv_store` : "kv_store";

  return {
    async get(key: string, type?: "text" | "arrayBuffer"): Promise<unknown> {
      const rows = (await sql.query(
        `SELECT text_value, encode(data, 'base64') AS data_b64, expires_at FROM ${kvTable} WHERE key = $1`,
        [key],
      )) as { text_value: string | null; data_b64: string | null; expires_at: number | null }[];
      const row = rows[0];
      if (!row) return null;
      if (row.expires_at != null && Number(row.expires_at) < Date.now()) {
        await sql.query(`DELETE FROM ${kvTable} WHERE key = $1`, [key]).catch(() => undefined);
        return null;
      }
      if (type === "arrayBuffer") {
        if (row.data_b64 == null) return null;
        return base64ToBytes(row.data_b64).buffer;
      }
      return row.text_value ?? null;
    },

    async put(key: string, value: ArrayBuffer | string, options?: Record<string, unknown>): Promise<void> {
      const now = Date.now();
      const ttl = Number(options?.expirationTtl);
      const expiresAt = Number.isFinite(ttl) && ttl > 0 ? now + ttl * 1000 : null;
      if (typeof value === "string") {
        await sql.query(
          `INSERT INTO ${kvTable} (key, text_value, data, expires_at, created_at, updated_at)
           VALUES ($1, $2, NULL, $3, $4, $4)
           ON CONFLICT(key) DO UPDATE SET text_value = excluded.text_value, data = NULL,
             expires_at = excluded.expires_at, updated_at = excluded.updated_at`,
          [key, value, expiresAt, now],
        );
      } else {
        const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
        const b64 = bytesToBase64(bytes);
        await sql.query(
          `INSERT INTO ${kvTable} (key, text_value, data, expires_at, created_at, updated_at)
           VALUES ($1, NULL, decode($2, 'base64'), $3, $4, $4)
           ON CONFLICT(key) DO UPDATE SET text_value = NULL, data = excluded.data,
             expires_at = excluded.expires_at, updated_at = excluded.updated_at`,
          [key, b64, expiresAt, now],
        );
      }
    },

    async delete(key: string): Promise<void> {
      await sql.query(`DELETE FROM ${kvTable} WHERE key = $1`, [key]);
    },
  };
}

/** Supprime les entrées expirées de `kv_store` (TTL des imports abandonnés). Sans effet en mode D1/KV. */
export async function purgeExpiredNeonKV(env: Bindings, now = Date.now()): Promise<void> {
  if (!env.NEON_DATABASE_URL) return;
  await env.DB.prepare("DELETE FROM kv_store WHERE expires_at IS NOT NULL AND expires_at < ?").bind(now).run();
}

/** Crée le schéma `ami` et y clone les tables du propriétaire (structure seule, sans données). */
let friendSchemaUrl: string | null = null;
let friendSchemaPromise: Promise<void> | null = null;

async function ensureFriendSchema(url: string): Promise<void> {
  if (friendSchemaUrl === url && friendSchemaPromise) return friendSchemaPromise;
  const run = (async () => {
    const sql = neon(url);
    await sql.query(`CREATE SCHEMA IF NOT EXISTS ${FRIEND_SCHEMA}`);
    const pub = (await sql.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'",
    )) as { table_name?: string }[];
    const cur = (await sql.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = '${FRIEND_SCHEMA}' AND table_type = 'BASE TABLE'`,
    )) as { table_name?: string }[];
    const have = new Set(cur.map((r) => String(r.table_name || "")));
    for (const r of pub) {
      const t = String(r.table_name || "");
      if (!t || have.has(t) || !/^[a-z_][a-z0-9_]*$/.test(t)) continue;
      try {
        await sql.query(`CREATE TABLE IF NOT EXISTS ${FRIEND_SCHEMA}."${t}" (LIKE public."${t}" INCLUDING ALL)`);
      } catch (e) {
        // Course entre deux requêtes simultanées : la table existe peut-être déjà.
        const check = (await sql.query(
          "SELECT 1 AS ok FROM information_schema.tables WHERE table_schema = $1 AND table_name = $2",
          [FRIEND_SCHEMA, t],
        )) as unknown[];
        if (!check.length) throw e;
      }
    }
  })().catch((e) => {
    friendSchemaUrl = null;
    friendSchemaPromise = null;
    throw e;
  });
  friendSchemaUrl = url;
  friendSchemaPromise = run;
  return run;
}

const scopedBindings = new Map<string, { DB: D1Database; UPLOADS: KVNamespace }>();

function neonBindings(url: string, workspace: Workspace): { DB: D1Database; UPLOADS: KVNamespace } {
  const key = `${workspace}:${url}`;
  let b = scopedBindings.get(key);
  if (!b) {
    b = { DB: neonD1(url, workspace), UPLOADS: neonKV(url, workspace) };
    scopedBindings.set(key, b);
  }
  return b;
}

/** Enveloppe l'environnement du Worker : Neon remplace D1 et KV quand NEON_DATABASE_URL est présent. */
export function withNeon(env: Bindings): Bindings {
  const url = env.NEON_DATABASE_URL;
  if (!url) return env;
  return { ...env, ...neonBindings(url, "owner") };
}

/**
 * Bascule l'environnement sur l'espace de travail demandé. L'espace ami a son propre schéma
 * Neon (`ami`) : il ne voit aucun projet, clip, campagne, réglage ni fichier du propriétaire.
 * Retourne null si Neon n'est pas configuré (isolation impossible).
 */
export async function withWorkspace(env: Bindings, workspace: Workspace): Promise<Bindings | null> {
  if (workspace === "owner") return env;
  const url = env.NEON_DATABASE_URL;
  if (!url) return null;
  await ensureFriendSchema(url);
  return { ...env, ...neonBindings(url, workspace) };
}
