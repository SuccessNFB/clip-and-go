// Emballe la fonction Vercel (server/vercel.ts + src/worker/* + src/shared/*) en un seul
// fichier ESM api/index.js : les imports relatifs sans extension ne sont pas résolus par
// Node ESM une fois compilés séparément par Vercel, donc on bundle le code local.
// Les dépendances npm (hono, @neondatabase/serverless, @vercel/sandbox) restent externes.
import { build } from "esbuild";

const result = await build({
  entryPoints: ["server/vercel.ts"],
  outfile: "api/index.js",
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node20",
  packages: "external",
  logLevel: "error",
  metafile: true,
});
const out = Object.values(result.metafile.outputs)[0];
console.log(`api/index.js ${(out.bytes / 1024).toFixed(0)} Ko`);
