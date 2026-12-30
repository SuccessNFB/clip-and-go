// Point d'entrée Vercel : toutes les routes /api/* arrivent ici (rewrite vercel.json),
// l'application Hono (src/worker/index.ts) est branchée sur Neon + sandbox Vercel.

import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { app } from "../src/worker/index";
import { neonD1, neonKV } from "../src/worker/neon";
import type { Bindings } from "../src/worker/env";

export const config = {
  api: { bodyParser: false },
  maxDuration: 300,
};

function vercelEnv(): Bindings {
  const url = process.env.NEON_DATABASE_URL || "";
  if (!url) throw new Error("NEON_DATABASE_URL manquant dans les variables d'environnement Vercel.");
  const proto =
    process.env.APP_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "https://clip-and-go.vercel.app");
  return {
    DB: neonD1(url),
    UPLOADS: neonKV(url),
    APP_NAME: process.env.APP_NAME || "CLIP & GO",
    APP_URL: proto,
    GITHUB_REPO: process.env.GITHUB_REPO || "SuccessNFB/clip-and-go",
    CHUNK_MB: process.env.CHUNK_MB || "4",
    MAX_SOURCE_MIN: process.env.MAX_SOURCE_MIN || "45",
    STUDIO_PASSWORD: process.env.STUDIO_PASSWORD,
    STUDIO_FRIEND_PASSWORD: process.env.STUDIO_FRIEND_PASSWORD,
    SESSION_SECRET: process.env.SESSION_SECRET,
    RUNNER_SECRET: process.env.RUNNER_SECRET,
    GITHUB_DISPATCH_TOKEN: process.env.GITHUB_DISPATCH_TOKEN || process.env.GITHUB_TOKEN,
    NEON_DATABASE_URL: url,
    RENDER_SANDBOX_NAME: process.env.RENDER_SANDBOX_NAME || "clipio-render",
    CRON_SECRET: process.env.CRON_SECRET,
    BASETEN_API_KEY: process.env.BASETEN_API_KEY,
    BASETEN_MODEL_ID: process.env.BASETEN_MODEL_ID,
    BASETEN_API_URL: process.env.BASETEN_API_URL,
    TAVILY_API_KEY: process.env.TAVILY_API_KEY,
    NOVADA_API_KEY: process.env.NOVADA_API_KEY,
    BRAVE_SEARCH_API_KEY: process.env.BRAVE_SEARCH_API_KEY,
    SERPER_API_KEY: process.env.SERPER_API_KEY,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    NOTIFICATION_EMAIL: process.env.NOTIFICATION_EMAIL,
    NOTIFICATION_FROM: process.env.NOTIFICATION_FROM,
  };
}

function firstHeader(v: string | string[] | undefined): string {
  const s = Array.isArray(v) ? v[0] : v || "";
  return s.split(",")[0].trim();
}

/** Adaptateur Web Request/Response ↔ fonction Node Vercel (streaming des uploads et des réponses). */
async function handleNode(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const env = vercelEnv();
  const proto = firstHeader(req.headers["x-forwarded-proto"]) || "https";
  const host = firstHeader(req.headers["x-forwarded-host"]) || req.headers.host || "localhost";
  const url = `${proto}://${host}${req.url || "/"}`;

  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value == null) continue;
    if (Array.isArray(value)) value.forEach((v) => headers.append(key, v));
    else headers.set(key, value);
  }
  const method = req.method || "GET";
  const hasBody = method !== "GET" && method !== "HEAD";
  let request: Request;
  try {
    request = new Request(url, {
      method,
      headers,
      body: hasBody ? (Readable.toWeb(req) as unknown as ReadableStream<Uint8Array>) : undefined,
      // @ts-expect-error duplex est requis par undici pour un corps en streaming.
      duplex: "half",
    });
  } catch (e) {
    res.statusCode = 400;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ ok: false, error: (e as Error).message || "Requête invalide." }));
    return;
  }

  let response: Response;
  try {
    response = await app.fetch(request, env);
  } catch (e) {
    console.error("api error", e);
    response = new Response(JSON.stringify({ ok: false, error: `Erreur interne : ${(e as Error).message || "inconnue"}` }), {
      status: 500,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }

  res.statusCode = response.status;
  const setCookies =
    typeof (response.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie === "function"
      ? (response.headers as unknown as { getSetCookie: () => string[] }).getSetCookie()
      : [];
  response.headers.forEach((value, key) => {
    if (key.toLowerCase() === "set-cookie") return;
    res.setHeader(key, value);
  });
  if (setCookies.length) res.setHeader("set-cookie", setCookies);

  if (!response.body) {
    res.end();
    return;
  }
  const reader = response.body.getReader();
  let aborted = false;
  // Le client a coupé la requête (avance rapide, fermeture d'onglet, téléchargement annulé) :
  // on libère le flux amont au lieu de laisser l'invocation bloquée jusqu'au timeout.
  const onClientClose = () => {
    aborted = true;
    reader.cancel().catch(() => undefined);
  };
  res.once("close", onClientClose);
  try {
    for (;;) {
      if (aborted || res.destroyed || res.writableEnded) break;
      const { done, value } = await reader.read();
      if (done || aborted || res.destroyed || res.writableEnded) break;
      if (value && value.byteLength) {
        if (!res.write(Buffer.from(value))) {
          await new Promise<void>((resolve) => {
            const wake = () => {
              res.off("drain", wake);
              res.off("close", wake);
              resolve();
            };
            res.once("drain", wake);
            res.once("close", wake);
          });
        }
      }
    }
  } catch (e) {
    if (!aborted && !res.destroyed) console.error("api stream error", e);
  } finally {
    res.off("close", onClientClose);
    reader.cancel().catch(() => undefined);
    if (!res.destroyed && !res.writableEnded) res.end();
  }
}

export default async function handler(
  req: IncomingMessage | Request,
  res?: ServerResponse,
): Promise<Response | void> {
  if (req instanceof Request) {
    // Signature Web standard (si Vercel l'utilise) : rien à adapter.
    return app.fetch(req, vercelEnv());
  }
  await handleNode(req, res as ServerResponse);
}
