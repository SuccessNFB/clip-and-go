#!/usr/bin/env node
// CLIP & GO by SuccessNFB — reprise des campagnes stockées dans git vers le stockage privé KV.
//
// Les anciennes versions commitaient campaigns/<slug>/ dans le dépôt. Ce script :
//   1. lit les lignes campaign_files encore en storage='repo' (base D1) ;
//   2. envoie chaque fichier local campaigns/<slug>/<folder>/<name> dans Cloudflare KV
//      sous la clé cup/<campaignId>/<fileId>/0 (un seul morceau, taille ≤ 10 Mo à l'époque) ;
//   3. copie campaigns/<slug>/renders/manifest.json vers KV sous manifest/<projectId> ;
//   4. passe les lignes migrées en storage='kv', chunk_count=1 et met la taille à jour.
//
// Prérequis : wrangler connecté, et l'ancien dossier `campaigns/` récupéré localement
// (ex. `git checkout <ancien commit> -- campaigns`). Le dossier est ignoré par .gitignore.
//
// Usage : node scripts/migrate-campaigns-to-kv.mjs [--dry-run] [--local]
//   --dry-run  affiche les opérations sans rien écrire
//   --local    cible la base et le KV locaux de wrangler au lieu de la production

import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import path from "node:path";

const args = new Set(process.argv.slice(2));
const DRY = args.has("--dry-run");
const TARGET = args.has("--local") ? "--local" : "--remote";
const NS = process.env.KV_NAMESPACE_ID || "6832072a0653466bb283ad3d73fec56d";
const DB = process.env.D1_DATABASE || "clip-and-go-db";
const ROOT = process.cwd();
const BASE = path.join(ROOT, "campaigns");

function wrangler(wranglerArgs) {
  return execFileSync("npx", ["wrangler", ...wranglerArgs], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function d1Json(sql) {
  const out = wrangler(["d1", "execute", DB, TARGET, "--json", "--command", sql]);
  const i = out.indexOf("[");
  return JSON.parse(out.slice(i))[0]?.results || [];
}

function d1(sql) {
  if (DRY) return;
  wrangler(["d1", "execute", DB, TARGET, "--command", sql]);
}

function kvPut(key, file) {
  if (DRY) {
    console.log(`[dry-run] KV ${key} <- ${path.relative(ROOT, file)}`);
    return;
  }
  wrangler(["kv", "key", "put", key, "--path", file, "--namespace-id", NS, TARGET]);
}

const esc = (v) => String(v).replace(/'/g, "''");

if (!existsSync(BASE)) {
  console.error("Dossier local `campaigns/` introuvable. Récupérez-le d'abord : git checkout <ancien commit> -- campaigns");
  process.exit(1);
}

const rows = d1Json(
  "SELECT f.id, f.campaign_id, f.folder, f.name, f.storage, f.chunk_count, c.slug FROM campaign_files f JOIN campaigns c ON c.id = f.campaign_id ORDER BY f.campaign_id, f.folder, f.name",
);

let migrated = 0;
let missing = 0;
for (const r of rows) {
  if (r.storage === "kv") continue;
  const file = path.join(BASE, String(r.slug), String(r.folder), String(r.name));
  if (!existsSync(file) || !statSync(file).isFile()) {
    console.warn(`fichier local absent, ligne laissée en 'repo' : campaigns/${r.slug}/${r.folder}/${r.name}`);
    missing++;
    continue;
  }
  const size = statSync(file).size;
  kvPut(`cup/${r.campaign_id}/${r.id}/0`, file);
  d1(
    `UPDATE campaign_files SET storage = 'kv', chunk_count = 1, size = ${size}, uploaded_chunks = '[0]' WHERE id = '${esc(r.id)}'`,
  );
  console.log(`fichier migré : campaigns/${r.slug}/${r.folder}/${r.name} (${size} o)`);
  migrated++;
}

const projects = d1Json(
  "SELECT p.id, p.campaign_id, c.slug FROM projects p JOIN campaigns c ON c.id = p.campaign_id ORDER BY p.created_at",
);
let manifests = 0;
for (const p of projects) {
  const mf = path.join(BASE, String(p.slug), "renders", "manifest.json");
  if (!existsSync(mf)) continue;
  kvPut(`manifest/${p.id}`, mf);
  console.log(`manifeste copié : manifest/${p.id}`);
  manifests++;
}

if (missing === 0) {
  d1("UPDATE campaign_files SET storage = 'kv' WHERE storage = 'repo'");
} else {
  console.warn(`${missing} fichier(s) introuvable(s) : relancez le script une fois les fichiers récupérés (rien d'autre à faire).`);
}

console.log(
  `\nTerminé${DRY ? " (dry-run)" : ""} : ${migrated} fichier(s), ${manifests} manifeste(s), ${missing} manquant(s).`,
);
if (!DRY && missing === 0) console.log("Vous pouvez maintenant retirer campaigns/ du dépôt et réécrire l'historique (voir docs/CAMPAGNES.md).");
