// Couche Neon (PostgreSQL serverless) : base de données + stockage privé des médias.
//
// Le Worker garde son code écrit pour D1/KV : ce module fournit des adaptateurs compatibles
// (DB.prepare/bind/first/all/run/batch et UPLOADS.get/put/delete) branchés sur Neon via HTTP.
// Sans NEON_DATABASE_URL, les bindings D1/KV d'origine restent utilisés (secours).

import { neon } from "@neondatabase/serverless";
import type { Bindings, D1Database, D1Prepared, KVNamespace } from "./env";

type NeonQuery = ReturnType<ReturnType<typeof neon>["query"]>;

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
export function neonD1(connectionString: string): D1Database {
  const sql = neon(connectionString);

  class Prepared implements D1Prepared {
    readonly text: string;
    readonly params: unknown[];

    constructor(text: string, params: unknown[] = []) {
      this.text = text;
      this.params = params;
    }

    bind(...values: unknown[]): D1Prepared {
      return new Prepared(this.text, normalizeParams(values));
    }

    query(): NeonQuery {
      return sql.query(sqliteToPg(this.text), this.params) as NeonQuery;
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
      return new Prepared(query);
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
export function neonKV(connectionString: string): KVNamespace {
  const sql = neon(connectionString);

  return {
    async get(key: string, type?: "text" | "arrayBuffer"): Promise<unknown> {
      const rows = (await sql.query(
        "SELECT text_value, encode(data, 'base64') AS data_b64, expires_at FROM kv_store WHERE key = $1",
        [key],
      )) as { text_value: string | null; data_b64: string | null; expires_at: number | null }[];
      const row = rows[0];
      if (!row) return null;
      if (row.expires_at != null && Number(row.expires_at) < Date.now()) {
        await sql.query("DELETE FROM kv_store WHERE key = $1", [key]).catch(() => undefined);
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
          `INSERT INTO kv_store (key, text_value, data, expires_at, created_at, updated_at)
           VALUES ($1, $2, NULL, $3, $4, $4)
           ON CONFLICT(key) DO UPDATE SET text_value = excluded.text_value, data = NULL,
             expires_at = excluded.expires_at, updated_at = excluded.updated_at`,
          [key, value, expiresAt, now],
        );
      } else {
        const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
        const b64 = bytesToBase64(bytes);
        await sql.query(
          `INSERT INTO kv_store (key, text_value, data, expires_at, created_at, updated_at)
           VALUES ($1, NULL, decode($2, 'base64'), $3, $4, $4)
           ON CONFLICT(key) DO UPDATE SET text_value = NULL, data = excluded.data,
             expires_at = excluded.expires_at, updated_at = excluded.updated_at`,
          [key, b64, expiresAt, now],
        );
      }
    },

    async delete(key: string): Promise<void> {
      await sql.query("DELETE FROM kv_store WHERE key = $1", [key]);
    },
  };
}

/** Supprime les entrées expirées de `kv_store` (TTL des imports abandonnés). Sans effet en mode D1/KV. */
export async function purgeExpiredNeonKV(env: Bindings, now = Date.now()): Promise<void> {
  if (!env.NEON_DATABASE_URL) return;
  await env.DB.prepare("DELETE FROM kv_store WHERE expires_at IS NOT NULL AND expires_at < ?").bind(now).run();
}

/** Enveloppe l'environnement du Worker : Neon remplace D1 et KV quand NEON_DATABASE_URL est présent. */
export function withNeon(env: Bindings): Bindings {
  const url = env.NEON_DATABASE_URL;
  if (!url) return env;
  return { ...env, DB: neonD1(url), UPLOADS: neonKV(url) };
}
