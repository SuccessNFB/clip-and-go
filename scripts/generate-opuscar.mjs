// Génère le catalogue Lemo-Opuscar embarqué dans CLIP & GO (studio + rendu) à partir du dépôt
// lemomo-ai/lemo-opuscar (MIT) : styles/<slug>/style.json + palette lue dans STYLE.md (§3 Couleur).
// Usage : node scripts/generate-opuscar.mjs [chemin-du-clone]
// Écrit : src/shared/opuscar.ts et runner/lib/opuscar-data.mjs (fichiers versionnés).
import { readdir, readFile, writeFile, access } from "node:fs/promises";
import path from "node:path";

const candidates = [
  process.argv[2],
  "vendor/lemo-opuscar",
  "/tmp/lemo-opuscar",
].filter(Boolean);
let src = null;
for (const c of candidates) {
  try {
    await access(path.join(c, "styles"));
    src = c;
    break;
  } catch {
    // essaie le suivant
  }
}
if (!src) {
  console.error("Clone lemo-opuscar introuvable (vendor/lemo-opuscar). Lance d'abord scripts/install-tools.sh.");
  process.exit(1);
}

function hsl(hex) {
  const h = hex.replace("#", "");
  const r = parseInt(h.slice(0, 2), 16) / 255;
  const g = parseInt(h.slice(2, 4), 16) / 255;
  const b = parseInt(h.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  return { l, s };
}

function paletteFrom(md) {
  const sec = md.match(/##\s*3\.[^\n]*\n([\s\S]*?)(?:\n##\s*4\.|\n#\s|$)/);
  const hay = sec ? sec[1] : "";
  const ex = hay.match(/(?:example|palette|colou?rs?)[^\n]*/gi) || [];
  const scan = (ex.join("\n") + "\n" + hay).match(/#[0-9a-fA-F]{6}\b/g) || [];
  const all = [...new Set(scan.map((x) => x.toUpperCase()))].slice(0, 8);
  if (!all.length) return null;
  const ranked = all.map((hex) => ({ hex, ...hsl(hex) }));
  const chroma = ranked.filter((c) => c.l > 0.08 && c.l < 0.92).sort((a, b) => b.s - a.s);
  const accent = (chroma[0] || ranked[0]).hex;
  const paper = [...ranked].sort((a, b) => b.l - a.l)[0].hex;
  const ink = [...ranked].sort((a, b) => a.l - b.l)[0].hex;
  return { accent, paper, ink, swatch: all.slice(0, 4) };
}

const dirs = (await readdir(path.join(src, "styles"), { withFileTypes: true }))
  .filter((d) => d.isDirectory())
  .map((d) => d.name);
const out = [];
for (const dir of dirs) {
  let meta;
  try {
    meta = JSON.parse(await readFile(path.join(src, "styles", dir, "style.json"), "utf8"));
  } catch {
    continue;
  }
  if (!meta || !meta.slug || !meta.num) continue;
  let md = "";
  try {
    md = await readFile(path.join(src, "styles", dir, "STYLE.md"), "utf8");
  } catch {
    md = "";
  }
  out.push({
    slug: String(meta.slug),
    num: String(meta.num),
    name: String(meta.en || meta.slug),
    category: String(meta.category_en || "Other"),
    line: String(meta.line || "").replace(/\s+/g, " ").trim().slice(0, 220),
    uses: Array.isArray(meta.uses) ? meta.uses.map((u) => String(u).slice(0, 80)).slice(0, 3) : [],
    needs: Array.isArray(meta.needs) ? meta.needs.map((u) => String(u).slice(0, 40)) : [],
    palette: paletteFrom(md),
  });
}
out.sort((a, b) => Number(a.num) - Number(b.num) || a.slug.localeCompare(b.slug));

const json = JSON.stringify(out, null, 1);
await writeFile(
  "src/shared/opuscar.ts",
  `// Catalogue Lemo-Opuscar embarqué (généré par scripts/generate-opuscar.mjs — ne pas éditer à la main).\n// Source : https://github.com/lemomo-ai/lemo-opuscar (MIT), ${out.length} directions artistiques.\n// Chaque entrée reprend le style.json du dépôt + la palette de couleur lue dans son STYLE.md.\n\nexport interface OpuscarPalette {\n  accent: string;\n  paper: string;\n  ink: string;\n  swatch: string[];\n}\n\nexport interface OpuscarStyle {\n  slug: string;\n  num: string;\n  name: string;\n  category: string;\n  line: string;\n  uses: string[];\n  needs?: string[];\n  palette: OpuscarPalette | null;\n}\n\nexport const OPUSCAR_SOURCE = {\n  repo: "https://github.com/lemomo-ai/lemo-opuscar",\n  license: "MIT",\n  version: "2026-11-26",\n} as const;\n\nexport const OPUSCAR_STYLES: OpuscarStyle[] = ${json};\n\nexport const OPUSCAR_CATEGORIES: string[] = Array.from(new Set(OPUSCAR_STYLES.map((s) => s.category)));\n\nexport function opuscarBySlug(slug: string | null | undefined): OpuscarStyle | null {\n  const s = String(slug || "").trim();\n  if (!s) return null;\n  return OPUSCAR_STYLES.find((x) => x.slug === s) || null;\n}\n`,
);
await writeFile(
  "runner/lib/opuscar-data.mjs",
  `// Catalogue Lemo-Opuscar embarqué pour le rendu (généré par scripts/generate-opuscar.mjs).\n// Source : https://github.com/lemomo-ai/lemo-opuscar (MIT), ${out.length} directions artistiques.\nexport const OPUSCAR_STYLES = ${JSON.stringify(out)};\n`,
);
console.log(`opuscar: ${out.length} styles générés (src/shared/opuscar.ts + runner/lib/opuscar-data.mjs)`);
