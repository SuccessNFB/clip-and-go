// Téléchargement direct des fichiers reliés à Google Drive (un seul appel, avec repli sur le
// formulaire de confirmation pour les gros fichiers). Utilisé par le moteur et testé hors ligne.

import { createWriteStream } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export const DRIVE_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function driveEntities(s) {
  return String(s || "").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"');
}

/** URL du formulaire de confirmation Google (gros fichiers) avec tous ses champs cachés. */
export function driveConfirmFormUrl(html, id) {
  if (!/download-form|confirm/i.test(String(html || ""))) return null;
  const action = String(html).match(/<form[^>]+action="([^"]+)"/i)?.[1];
  if (!action) return null;
  const url = new URL(driveEntities(action).replace(/&amp;/g, "&"));
  for (const m of String(html).matchAll(/<input[^>]+name="([^"]+)"[^>]*value="([^"]*)"/gi)) {
    url.searchParams.set(m[1], driveEntities(m[2]));
  }
  for (const m of String(html).matchAll(/<input[^>]+value="([^"]*)"[^>]*name="([^"]+)"/gi)) {
    if (!url.searchParams.has(m[2])) url.searchParams.set(m[2], driveEntities(m[1]));
  }
  if (!url.searchParams.has("id")) url.searchParams.set("id", id);
  url.searchParams.set("confirm", "t");
  return url.toString();
}

/**
 * Télécharge un fichier du Drive en UN seul appel (jamais de plages répétées : Google limite
 * alors le fichier). Un refus temporaire (quota) est signalé par l'erreur « Drive : … ».
 */
export async function fetchDriveDirect(f, dest, { fetchImpl = fetch, retryPauseMs = 300 } = {}) {
  const headers = { "user-agent": DRIVE_UA };
  const base = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(f.driveId)}&export=download&confirm=t`;
  let res = await fetchImpl(base, { headers, redirect: "follow" });
  let ctype = (res.headers.get("content-type") || "").toLowerCase();
  if (res.ok && ctype.includes("text/html")) {
    const html = await res.text();
    if (/quota exceeded|too many users|download quota|demande d'accès/i.test(html)) {
      throw new Error("Google Drive limite temporairement ce fichier (quota)");
    }
    if (/access denied|you need permission|request access|autorisation/i.test(html)) {
      throw new Error("Google Drive a refusé l'accès à ce fichier (non partagé)");
    }
    const next = driveConfirmFormUrl(html, f.driveId);
    if (!next) throw new Error("Google Drive a refusé le téléchargement");
    res = await fetchImpl(next, { headers, redirect: "follow" });
    ctype = (res.headers.get("content-type") || "").toLowerCase();
    if (!res.ok || ctype.includes("text/html")) throw new Error("Google Drive a refusé le téléchargement");
  }
  if (!res.ok || !res.body) throw new Error(`Google Drive a refusé le téléchargement (${res.status})`);
  await mkdir(path.dirname(dest), { recursive: true });
  try {
    await pipeline(Readable.fromWeb(res.body), createWriteStream(dest));
    const st = await stat(dest).catch(() => null);
    if (!st || st.size < 1) throw new Error("fichier Drive vide");
    if (Number(f.size) > 0 && st.size !== Number(f.size)) {
      throw new Error(`téléchargement incomplet (${st.size}/${f.size} octets)`);
    }
  } catch (e) {
    // Jamais de fichier tronqué laissé dans raw/ : il serait pris pour une vidéo locale au tour suivant.
    await rm(dest, { force: true }).catch(() => {});
    throw e;
  }
  if (retryPauseMs > 0) await sleep(retryPauseMs);
}

/** Erreur temporaire (quota Drive, réseau, 5xx) : le fichier sera retenté automatiquement. */
export function isTemporaryDriveError(e) {
  const m = String(e?.message || e || "").toLowerCase();
  if (!m) return false;
  if (/morceau .* introuvable|introuvable dans le stockage|fichier drive vide|refusé l'accès|non partagé|invalide/.test(m)) return false;
  // Refus de téléchargement : seuls 429 et 5xx sont temporaires ; 400/403/404 et la page de
  // refus sans code sont définitifs (ne jamais retenter sans fin un fichier inaccessible).
  if (/refusé le téléchargement/.test(m)) return /\b(429|500|502|503|504)\b|trop de demandes/.test(m);
  return /google drive|drive :|quota|limite|temporaire|refus|incomplet|fetch failed|network|econn|etimedout|timeout|aborted|socket|trop de|429|50[0234]/.test(
    m,
  );
}
