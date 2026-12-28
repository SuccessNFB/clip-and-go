// Accès GitHub du Worker : en-têtes/repo pour supprimer une release de clips et utilitaires
// base64. Les données de campagne ne sont plus écrites dans le dépôt (stockage privé D1 + KV).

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

export type CommitChange =
  | { path: string; content: string }
  | { path: string; base64: string; encoding: "base64" }
  | { path: string; sha: null };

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

interface GitResult {
  ok: boolean;
  detail?: string;
  commitSha?: string;
}

function isDelete(ch: CommitChange): ch is { path: string; sha: null } {
  return "sha" in ch && ch.sha === null;
}

/** Crée un commit sur main avec les ajouts, remplacements et suppressions demandés. */
export async function githubCommit(env: Bindings, message: string, changes: CommitChange[]): Promise<GitResult> {
  if (!env.GITHUB_DISPATCH_TOKEN) {
    return { ok: false, detail: "Jeton GitHub non configuré (GITHUB_DISPATCH_TOKEN)." };
  }
  if (!changes.length) return { ok: true };
  const api = `https://api.github.com/repos/${githubRepo(env)}`;
  const headers = ghHeaders(env, { "content-type": "application/json" });

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const refRes = await fetch(`${api}/git/ref/heads/main`, { headers });
      if (!refRes.ok) return { ok: false, detail: `GitHub ${refRes.status} (lecture de la branche main)` };
      const ref = (await refRes.json()) as { object?: { sha?: string } };
      const headSha = ref.object?.sha;
      if (!headSha) return { ok: false, detail: "Branche main introuvable." };

      const commitRes = await fetch(`${api}/git/commits/${headSha}`, { headers });
      if (!commitRes.ok) return { ok: false, detail: `GitHub ${commitRes.status} (lecture du commit)` };
      const headCommit = (await commitRes.json()) as { tree?: { sha?: string } };
      const baseTree = headCommit.tree?.sha;
      if (!baseTree) return { ok: false, detail: "Arbre Git introuvable." };

      const entries: Record<string, unknown>[] = [];
      for (const ch of changes) {
        if (isDelete(ch)) {
          entries.push({ path: ch.path, mode: "100644", type: "blob", sha: null });
          continue;
        }
        const body =
          "base64" in ch
            ? { content: ch.base64, encoding: "base64" }
            : { content: ch.content, encoding: "utf-8" };
        const blobRes = await fetch(`${api}/git/blobs`, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
        });
        if (!blobRes.ok) {
          const txt = await blobRes.text();
          return { ok: false, detail: `GitHub ${blobRes.status} (création du fichier ${ch.path}) ${txt.slice(0, 140)}` };
        }
        const blob = (await blobRes.json()) as { sha?: string };
        if (!blob.sha) return { ok: false, detail: "Réponse GitHub sans empreinte de blob." };
        entries.push({ path: ch.path, mode: "100644", type: "blob", sha: blob.sha });
      }

      const treeRes = await fetch(`${api}/git/trees`, {
        method: "POST",
        headers,
        body: JSON.stringify({ base_tree: baseTree, tree: entries }),
      });
      if (!treeRes.ok) {
        const txt = await treeRes.text();
        return { ok: false, detail: `GitHub ${treeRes.status} (arbre) ${txt.slice(0, 140)}` };
      }
      const newTree = (await treeRes.json()) as { sha?: string };
      if (!newTree.sha) return { ok: false, detail: "Réponse GitHub sans arbre." };

      const newCommitRes = await fetch(`${api}/git/commits`, {
        method: "POST",
        headers,
        body: JSON.stringify({ message, tree: newTree.sha, parents: [headSha] }),
      });
      if (!newCommitRes.ok) {
        const txt = await newCommitRes.text();
        return { ok: false, detail: `GitHub ${newCommitRes.status} (commit) ${txt.slice(0, 140)}` };
      }
      const newCommit = (await newCommitRes.json()) as { sha?: string };
      if (!newCommit.sha) return { ok: false, detail: "Réponse GitHub sans commit." };

      const patchRes = await fetch(`${api}/git/refs/heads/main`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ sha: newCommit.sha, force: false }),
      });
      if (patchRes.ok) return { ok: true, commitSha: newCommit.sha };
      // La branche a bougé entre-temps (autre envoi simultané) : un second essai suffit.
      if (patchRes.status === 422 || patchRes.status === 409) continue;
      const txt = await patchRes.text();
      return { ok: false, detail: `GitHub ${patchRes.status} (mise à jour de main) ${txt.slice(0, 140)}` };
    } catch (e) {
      return { ok: false, detail: (e as Error).message };
    }
  }
  return { ok: false, detail: "La branche main a changé pendant l'envoi. Réessayez." };
}
