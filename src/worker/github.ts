// Accès GitHub : il ne sert plus qu'au stockage des clips (releases publiques du dépôt)
// et à la suppression de ces releases quand un projet est supprimé. Aucun workflow GitHub
// Actions n'est déclenché : le rendu tourne dans une sandbox Vercel (voir sandboxRunner.ts).

import type { Bindings } from "./env";

export function githubRepo(env: Bindings): string {
  return env.GITHUB_REPO || "SuccessNFB/clip-and-go";
}

export function ghHeaders(env: Bindings, extra: Record<string, string> = {}): Record<string, string> {
  return {
    authorization: `Bearer ${env.GITHUB_DISPATCH_TOKEN || ""}`,
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "user-agent": "clip-and-go-worker",
    ...extra,
  };
}

export function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  }
  return btoa(out);
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
