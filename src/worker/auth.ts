// Session simple par cookie signé (HMAC-SHA256). Code d'accès studio principal + second code facultatif.
// Le rôle (propriétaire ou ami) est inscrit dans le cookie signé : l'ami a son propre espace isolé.

import { safeEqual } from "./util";

export type SessionRole = "owner" | "friend";

const COOKIE_NAME = "cg_session";
const SESSION_TTL_SEC = 60 * 60 * 24 * 30;

function b64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return b64url(new Uint8Array(sig));
}

export async function createSessionCookie(secret: string, secure = true, role: SessionRole = "owner"): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SEC;
  const sig = await hmac(secret, `cg2:${exp}:${role}`);
  const value = `${exp}.${role}.${sig}`;
  const parts = [
    `${COOKIE_NAME}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${SESSION_TTL_SEC}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function clearSessionCookie(secure = true): string {
  const parts = [`${COOKIE_NAME}=`, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
  return null;
}

export async function isAuthenticated(request: Request, secret: string | undefined): Promise<boolean> {
  return (await sessionRole(request, secret)) !== null;
}

/** Rôle porté par le cookie signé (null si absent, expiré, altéré ou ancien format). */
export async function sessionRole(request: Request, secret: string | undefined): Promise<SessionRole | null> {
  if (!secret) return null;
  const raw = readCookie(request, COOKIE_NAME);
  if (!raw) return null;
  const parts = raw.split(".");
  if (parts.length !== 3) return null;
  const [expRaw, role, sig] = parts;
  if (role !== "owner" && role !== "friend") return null;
  const exp = parseInt(expRaw, 10);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return null;
  const expected = await hmac(secret, `cg2:${exp}:${role}`);
  return (await safeEqual(sig || "", expected)) ? role : null;
}

export async function checkPassword(input: string, expected: string | undefined): Promise<boolean> {
  if (!expected) return false;
  return safeEqual(input || "", expected);
}
