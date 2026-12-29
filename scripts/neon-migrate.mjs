// Applique le schéma PostgreSQL (Neon) : tables, index et table de stockage privé.
// Lancement : NEON_DATABASE_URL="postgresql://..." npm run db:migrate:neon
// (ou renseignez NEON_DATABASE_URL dans l'environnement / .dev.vars).
import { neon } from "@neondatabase/serverless";
import { readFile } from "node:fs/promises";

const url = process.env.NEON_DATABASE_URL;
if (!url) {
  console.error("NEON_DATABASE_URL manquant (chaîne de connexion du projet Neon « CLIP & GO »).");
  process.exit(1);
}
const sqlText = await readFile(new URL("../migrations/neon_schema.sql", import.meta.url), "utf8");
const statements = sqlText
  .split("\n")
  .filter((line) => !line.trim().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter(Boolean);

const sql = neon(url);
for (const stmt of statements) {
  await sql.query(stmt);
}
console.log(`Schéma Neon appliqué (${statements.length} instructions).`);
