// Relais média des clips : les assets GitHub Releases sont servis en « application/octet-stream »
// avec « Content-Disposition: attachment ». Safari (macOS / iOS) et plusieurs navigateurs mobiles
// refusent de lire une vidéo dans ces conditions. Ce relais même origine renvoie le bon type MIME,
// un affichage « inline » et relaie les requêtes Range (lecture immédiate, avance rapide).

import type { Hono } from "hono";
import type { Bindings } from "./env";
import { isSingleByteRange } from "./range";

const MIME_BY_EXT: Record<string, string> = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mkv: "video/x-matroska",
  avi: "video/x-msvideo",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
};

function repoOf(env?: Bindings): string {
  return env?.GITHUB_REPO || "SuccessNFB/clip-and-go";
}

/** Vrai si l'URL est un asset de release du dépôt configuré (seule origine relayée). */
export function isReleaseAssetUrl(env: Bindings | undefined, raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.hostname.toLowerCase() !== "github.com") return false;
  const prefix = `/${repoOf(env)}/releases/download/`.toLowerCase();
  return u.pathname.toLowerCase().startsWith(prefix);
}

/** URL de lecture relayée (/api/media) pour un asset de release ; les autres URL restent telles quelles. */
export function proxiedMediaUrl(env: Bindings | undefined, raw: string | null | undefined): string | null {
  if (!raw) return null;
  const url = String(raw);
  return isReleaseAssetUrl(env, url) ? `/api/media?u=${encodeURIComponent(url)}` : url;
}

function mimeFor(filename: string): string {
  const ext = (filename.toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || "";
  return MIME_BY_EXT[ext] || "application/octet-stream";
}

function isAllowedRedirect(u: URL): boolean {
  if (u.protocol !== "https:") return false;
  const host = u.hostname.toLowerCase();
  return host === "github.com" || host === "githubusercontent.com" || host.endsWith(".githubusercontent.com");
}

function textError(message: string, status: number): Response {
  return new Response(message, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
}

export function registerMediaRoutes(app: Hono<{ Bindings: Bindings }>): void {
  app.on(["GET", "HEAD"], "/api/media", async (c) => {
    const env = c.env;
    const raw = c.req.query("u") || "";
    if (!isReleaseAssetUrl(env, raw)) return textError("Média non autorisé.", 400);

    let filename = "media";
    try {
      filename = decodeURIComponent(new URL(raw).pathname.split("/").pop() || "media");
    } catch {
      // Nom de fichier illisible : on garde un nom neutre.
    }

    const upstreamHeaders: Record<string, string> = { "user-agent": "clip-and-go-media" };
    // GitHub ne gère que les plages uniques : une plage multiple/invalide est ignorée (fichier complet).
    const rawRange = c.req.header("range");
    if (isSingleByteRange(rawRange)) upstreamHeaders.range = rawRange!.trim();
    const method = c.req.method === "HEAD" ? "HEAD" : "GET";

    // GitHub répond par une redirection 302 vers son CDN : on la suit en gardant l'en-tête Range.
    let current = raw;
    let upstream: Response | null = null;
    try {
      for (let hop = 0; hop < 5; hop++) {
        const res = await fetch(current, { method, headers: upstreamHeaders, redirect: "manual" });
        if (res.status >= 300 && res.status < 400) {
          const loc = res.headers.get("location");
          await res.body?.cancel().catch(() => undefined);
          if (!loc) break;
          let next: URL;
          try {
            next = new URL(loc, current);
          } catch {
            break;
          }
          if (!isAllowedRedirect(next)) return textError("Redirection refusée.", 502);
          current = next.toString();
          continue;
        }
        upstream = res;
        break;
      }
    } catch {
      return textError("Média indisponible pour le moment.", 502);
    }
    if (!upstream) return textError("Média indisponible pour le moment.", 502);
    if (upstream.status === 404 || upstream.status === 410) {
      await upstream.body?.cancel().catch(() => undefined);
      return textError("Média introuvable.", upstream.status);
    }
    if (upstream.status !== 200 && upstream.status !== 206 && upstream.status !== 416) {
      const status = upstream.status >= 400 && upstream.status < 500 ? upstream.status : 502;
      await upstream.body?.cancel().catch(() => undefined);
      return textError("Média indisponible pour le moment.", status);
    }

    const headers = new Headers();
    headers.set("content-type", mimeFor(filename));
    headers.set(
      "content-disposition",
      `inline; filename="${filename.replace(/[^A-Za-z0-9._-]/g, "_")}"`,
    );
    headers.set("accept-ranges", "bytes");
    headers.set("cache-control", "private, max-age=3600");
    headers.set("vary", "Range");
    const len = upstream.headers.get("content-length");
    if (len) headers.set("content-length", len);
    const contentRange = upstream.headers.get("content-range");
    if (contentRange) headers.set("content-range", contentRange);

    if (method === "HEAD") {
      await upstream.body?.cancel().catch(() => undefined);
      return new Response(null, { status: upstream.status, headers });
    }
    return new Response(upstream.body, { status: upstream.status, headers });
  });
}
