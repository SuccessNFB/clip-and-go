// Couche complémentaire Lemo-Opuscar (https://github.com/lemomo-ai/lemo-opuscar, MIT).
// S'ajoute au montage existant (tokens, décor, B-rolls, CTA, musique) sans rien remplacer :
// - une direction artistique choisie (slug du catalogue) ajoute un habillage (cadre, motif,
//   ticker/HUD, texture), une étiquette de couleur lue dans le STYLE.md du style et une
//   légère étalonnage (filtre CSS sur la vidéo) ;
// - les B-rolls existants restent pilotés par le matching ; la DA peut seulement demander
//   un plan de coupe supplémentaire (extraBrolls) quand le pool de B-rolls pertinents existe.
// Aucun style Lemo-Opuscar n'est exécuté (pas de Chrome/Python supplémentaire) : le rendu
// reste HyperFrames/Remotion/FFmpeg et 100 % local au runner.

import { OPUSCAR_STYLES } from "./opuscar-data.mjs";

export { OPUSCAR_STYLES };

export const OPUSCAR_INFO = {
  id: "lemo-opuscar",
  repo: "https://github.com/lemomo-ai/lemo-opuscar",
  license: "MIT",
  role: "Directions artistiques complémentaires (montage, habillage, b-rolls, styles)",
};

/** Recettes visuelles par catégorie du catalogue Lemo-Opuscar. */
export const OPUSCAR_RECIPES = {
  "Edit & Documentary": {
    defaults: { accent: "#d8673a", paper: "#f6f0e7", ink: "#141210" },
    grade: "contrast(1.05) saturate(1.04)",
    grain: 0.06,
    extraBrolls: 0,
    brollHint: "archival, reportage, documentary",
    css: `
.da-root .dae.da-bar{left:0;right:0;bottom:96px;height:14px;background:var(--da-a);transform-origin:left center;transform:scaleX(var(--e,0));}
.da-root .dae.da-kicker{left:48px;bottom:126px;display:flex;align-items:center;gap:14px;font-family:'Bebas Neue','Inter',sans-serif;font-size:30px;letter-spacing:3px;color:var(--da-p);background:var(--da-i);padding:8px 18px 6px;border-left:8px solid var(--da-a);}
.da-root .dae.da-kicker i{width:10px;height:10px;border-radius:50%;background:var(--da-a);}
.da-root .dae.da-rule{left:48px;top:78px;width:150px;height:4px;background:var(--da-a);transform:scaleX(var(--e,0));transform-origin:left center;}`,
    html: `<div class="dae da-bar" data-in="0.12"></div><div class="dae da-rule" data-in="0.2"></div><div class="dae da-kicker" data-in="0.28"><i></i><span>REPORTAGE</span></div>`,
  },
  "Painting & Illustration": {
    defaults: { accent: "#c9714b", paper: "#f3ead9", ink: "#2a1d16" },
    grade: "contrast(1.04) saturate(1.08) sepia(.05)",
    grain: 0.1,
    extraBrolls: 0,
    brollHint: "painting, watercolor, paper, hand-made, illustration",
    css: `
.da-root .dae.da-wash1{left:-120px;top:-100px;width:520px;height:420px;background:radial-gradient(circle at 40% 40%, color-mix(in srgb, var(--da-a) 42%, transparent), transparent 68%);}
.da-root .dae.da-wash2{right:-140px;bottom:220px;width:560px;height:520px;background:radial-gradient(circle at 60% 50%, color-mix(in srgb, var(--da-p) 55%, transparent), transparent 70%);mix-blend-mode:screen;}
.da-root .dae.da-edge{inset:22px;border:3px solid color-mix(in srgb, var(--da-p) 70%, transparent);border-radius:18px;}`,
    html: `<div class="dae da-wash1" data-in="0.06"></div><div class="dae da-wash2" data-in="0.14"></div><div class="dae da-edge" data-in="0.2"></div>`,
  },
  "Sketch & Board": {
    defaults: { accent: "#e8b04b", paper: "#f4f1e8", ink: "#1c1c1c" },
    grade: "contrast(1.06) saturate(.96)",
    grain: 0.08,
    extraBrolls: 0,
    brollHint: "sketch, board, chalk, explanation, drawing",
    css: `
.da-root .dae.da-dash{inset:30px;border:5px dashed color-mix(in srgb, var(--da-p) 78%, transparent);border-radius:26px;}
.da-root .dae.da-underline{left:70px;right:70px;bottom:210px;height:8px;border-radius:8px;background:linear-gradient(90deg, var(--da-a), color-mix(in srgb, var(--da-a) 20%, transparent));transform-origin:left center;transform:scaleX(var(--e,0)) rotate(-1.2deg);}`,
    html: `<div class="dae da-dash" data-in="0.1"></div><div class="dae da-underline" data-in="0.3"></div>`,
  },
  "Traditional Crafts": {
    defaults: { accent: "#b8342b", paper: "#f1e8d2", ink: "#2b2219" },
    grade: "contrast(1.05) saturate(1.02) sepia(.07)",
    grain: 0.09,
    extraBrolls: 0,
    brollHint: "craft, ink, paper, hand-made, tradition",
    css: `
.da-root .dae.da-seal{right:54px;top:120px;width:104px;height:104px;border-radius:50%;border:6px solid var(--da-a);display:flex;align-items:center;justify-content:center;color:var(--da-a);font-family:'Bebas Neue','Inter',sans-serif;font-size:44px;transform:rotate(-8deg) scale(var(--e,0));}
.da-root .dae.da-seal b{transform:rotate(8deg);}
.da-root .dae.da-corner{left:34px;top:34px;width:76px;height:76px;border-left:6px solid var(--da-p);border-top:6px solid var(--da-p);}
.da-root .dae.da-corner2{right:34px;bottom:34px;width:76px;height:76px;border-right:6px solid var(--da-p);border-bottom:6px solid var(--da-p);}`,
    html: `<div class="dae da-corner" data-in="0.08"></div><div class="dae da-corner2" data-in="0.14"></div><div class="dae da-seal" data-in="0.24"><b>印</b></div>`,
  },
  "Print & Printmaking": {
    defaults: { accent: "#e3572b", paper: "#f2eee3", ink: "#181818" },
    grade: "contrast(1.08) saturate(1.02)",
    grain: 0.12,
    extraBrolls: 0,
    brollHint: "print, poster, ink, paper, editorial",
    css: `
.da-root .dae.da-dots{right:0;top:0;width:330px;height:430px;background-image:radial-gradient(var(--da-a) 34%, transparent 37%);background-size:20px 20px;-webkit-mask-image:linear-gradient(215deg,#000,transparent 72%);mask-image:linear-gradient(215deg,#000,transparent 72%);opacity:calc(var(--e,0)*.85);}
.da-root .dae.da-crop{left:26px;top:26px;width:54px;height:54px;border-left:8px solid var(--da-i);border-top:8px solid var(--da-i);}
.da-root .dae.da-crop2{right:26px;bottom:26px;width:54px;height:54px;border-right:8px solid var(--da-i);border-bottom:8px solid var(--da-i);}
.da-root .dae.da-reg{right:56px;bottom:56px;width:34px;height:34px;border-radius:50%;border:3px solid var(--da-a);box-shadow:0 0 0 3px var(--da-p) inset;}`,
    html: `<div class="dae da-dots" data-in="0.06"></div><div class="dae da-crop" data-in="0.12"></div><div class="dae da-crop2" data-in="0.16"></div><div class="dae da-reg" data-in="0.22"></div>`,
  },
  "Graphic & Type": {
    defaults: { accent: "#e30613", paper: "#eae9e5", ink: "#111111" },
    grade: "contrast(1.06) saturate(1.05)",
    grain: 0.04,
    extraBrolls: 0,
    brollHint: "design, typography, brand, bold",
    css: `
.da-root .dae.da-grid{inset:0;background-image:repeating-linear-gradient(90deg, color-mix(in srgb, var(--da-p) 16%, transparent) 0 2px, transparent 2px 132px);opacity:calc(var(--e,0)*.55);}
.da-root .dae.da-block{left:48px;top:64px;width:96px;height:14px;background:var(--da-a);transform-origin:left center;transform:scaleX(var(--e,0));}
.da-root .dae.da-strip{left:0;right:0;bottom:0;height:10px;background:linear-gradient(90deg, var(--da-a) 0 26%, var(--da-i) 26% 100%);transform:scaleY(var(--e,0));transform-origin:bottom;}`,
    html: `<div class="dae da-grid" data-in="0.04"></div><div class="dae da-block" data-in="0.12"></div><div class="dae da-strip" data-in="0.2"></div>`,
  },
  "Line Diagrams": {
    defaults: { accent: "#4fa3d9", paper: "#e8f0f7", ink: "#0e2233" },
    grade: "contrast(1.05) saturate(.98)",
    grain: 0.05,
    extraBrolls: 0,
    brollHint: "diagram, blueprint, schema, explainer, technical",
    css: `
.da-root .dae.da-mesh{inset:0;background-image:linear-gradient(color-mix(in srgb, var(--da-p) 18%, transparent) 1px, transparent 1px),linear-gradient(90deg, color-mix(in srgb, var(--da-p) 18%, transparent) 1px, transparent 1px);background-size:72px 72px;opacity:calc(var(--e,0)*.6);}
.da-root .dae.da-t1{left:32px;top:32px;width:44px;height:44px;border-left:4px solid var(--da-a);border-top:4px solid var(--da-a);}
.da-root .dae.da-t2{right:32px;top:32px;width:44px;height:44px;border-right:4px solid var(--da-a);border-top:4px solid var(--da-a);}
.da-root .dae.da-t3{left:32px;bottom:32px;width:44px;height:44px;border-left:4px solid var(--da-a);border-bottom:4px solid var(--da-a);}
.da-root .dae.da-t4{right:32px;bottom:32px;width:44px;height:44px;border-right:4px solid var(--da-a);border-bottom:4px solid var(--da-a);}`,
    html: `<div class="dae da-mesh" data-in="0.05"></div><div class="dae da-t1" data-in="0.1"></div><div class="dae da-t2" data-in="0.14"></div><div class="dae da-t3" data-in="0.16"></div><div class="dae da-t4" data-in="0.18"></div>`,
  },
  Cartoons: {
    defaults: { accent: "#ffd23f", paper: "#fff7e6", ink: "#111111" },
    grade: "contrast(1.07) saturate(1.1)",
    grain: 0.05,
    extraBrolls: 0,
    brollHint: "cartoon, comic, fun, animated",
    css: `
.da-root .dae.da-frame{inset:20px;border:12px solid var(--da-i);border-radius:18px;box-shadow:0 0 0 5px var(--da-p) inset;}
.da-root .dae.da-burst{right:40px;top:70px;width:120px;height:120px;background:var(--da-a);clip-path:polygon(50% 0%,61% 21%,83% 12%,80% 36%,100% 50%,80% 64%,83% 88%,61% 79%,50% 100%,39% 79%,17% 88%,20% 64%,0% 50%,20% 36%,17% 12%,39% 21%);transform:rotate(calc((1 - var(--e,0)) * -40deg + 8deg)) scale(calc(.5 + .5 * var(--e,0)));}`,
    html: `<div class="dae da-frame" data-in="0.02"></div><div class="dae da-burst" data-in="0.16"></div>`,
  },
  Games: {
    defaults: { accent: "#5cf2c4", paper: "#e8f7ff", ink: "#0b1220" },
    grade: "contrast(1.08) saturate(1.08)",
    grain: 0.04,
    extraBrolls: 0,
    brollHint: "game, gameplay, score, challenge",
    css: `
.da-root .dae.da-px1{left:30px;top:30px;width:64px;height:64px;border-left:10px solid var(--da-a);border-top:10px solid var(--da-a);box-shadow:-6px -6px 0 0 color-mix(in srgb, var(--da-i) 80%, transparent);}
.da-root .dae.da-px2{right:30px;bottom:30px;width:64px;height:64px;border-right:10px solid var(--da-a);border-bottom:10px solid var(--da-a);}
.da-root .dae.da-scan{inset:0;background-image:repeating-linear-gradient(0deg, rgba(0,0,0,.22) 0 2px, transparent 2px 6px);opacity:calc(var(--e,0)*.45);}`,
    html: `<div class="dae da-scan" data-in="0.04"></div><div class="dae da-px1" data-in="0.1"></div><div class="dae da-px2" data-in="0.14"></div>`,
  },
  "Film & Tape": {
    defaults: { accent: "#e7c48d", paper: "#f1e9db", ink: "#0c0705" },
    grade: "contrast(1.06) saturate(.92) sepia(.08)",
    grain: 0.16,
    extraBrolls: 0,
    brollHint: "film, archive, vintage, cinema",
    css: `
.da-root .dae.da-lb{left:0;right:0;top:0;height:64px;background:var(--da-i);}
.da-root .dae.da-lb2{left:0;right:0;bottom:0;height:64px;background:var(--da-i);}
.da-root .dae.da-tc{left:48px;top:22px;font-family:'Inter',monospace;font-weight:700;font-size:22px;letter-spacing:3px;color:var(--da-a);}
.da-root .dae.da-line{left:48px;right:48px;top:58px;height:2px;background:var(--da-a);opacity:calc(var(--e,0)*.8);}`,
    html: `<div class="dae da-lb" data-in="0.02"></div><div class="dae da-lb2" data-in="0.02"></div><div class="dae da-tc" data-in="0.14">● REC</div><div class="dae da-line" data-in="0.18"></div>`,
  },
  "Screens & Interfaces": {
    defaults: { accent: "#8b7cff", paper: "#e8f1ff", ink: "#0b1020" },
    grade: "contrast(1.07) saturate(1.06)",
    grain: 0.04,
    extraBrolls: 0,
    brollHint: "screen, app, tech, demo, ui",
    css: `
.da-root .dae.da-hud1{left:22px;top:22px;width:76px;height:76px;border-left:6px solid var(--da-a);border-top:6px solid var(--da-a);}
.da-root .dae.da-hud2{right:22px;top:22px;width:76px;height:76px;border-right:6px solid var(--da-a);border-top:6px solid var(--da-a);}
.da-root .dae.da-hud3{left:22px;bottom:22px;width:76px;height:76px;border-left:6px solid var(--da-a);border-bottom:6px solid var(--da-a);}
.da-root .dae.da-hud4{right:22px;bottom:22px;width:76px;height:76px;border-right:6px solid var(--da-a);border-bottom:6px solid var(--da-a);}
.da-root .dae.da-scan{inset:0;background-image:repeating-linear-gradient(0deg, rgba(255,255,255,.05) 0 1px, transparent 1px 5px);opacity:calc(var(--e,0)*.7);}
.da-root .dae.da-dot{right:44px;top:44px;width:12px;height:12px;border-radius:50%;background:var(--da-a);box-shadow:0 0 22px var(--da-a);}`,
    html: `<div class="dae da-scan" data-in="0.04"></div><div class="dae da-hud1" data-in="0.08"></div><div class="dae da-hud2" data-in="0.1"></div><div class="dae da-hud3" data-in="0.12"></div><div class="dae da-hud4" data-in="0.14"></div><div class="dae da-dot" data-in="0.2"></div>`,
  },
  "Light & Lines": {
    defaults: { accent: "#b7f34a", paper: "#f2fff4", ink: "#07110c" },
    grade: "contrast(1.08) saturate(1.1)",
    grain: 0.04,
    extraBrolls: 0,
    brollHint: "light, neon, glow, energy, night",
    css: `
.da-root .dae.da-glow1{left:-140px;top:-120px;width:560px;height:560px;border-radius:50%;background:radial-gradient(circle at 50% 50%, color-mix(in srgb, var(--da-a) 65%, transparent), transparent 68%);mix-blend-mode:screen;opacity:calc(var(--e,0)*.7);transform:scale(calc(.75 + .25 * var(--e,0)));}
.da-root .dae.da-line{left:48px;top:74px;width:180px;height:6px;border-radius:6px;background:var(--da-a);box-shadow:0 0 26px var(--da-a);transform-origin:left center;transform:scaleX(var(--e,0));}
.da-root .dae.da-line2{right:48px;bottom:120px;width:120px;height:4px;border-radius:4px;background:var(--da-p);box-shadow:0 0 20px var(--da-p);transform-origin:right center;transform:scaleX(var(--e,0));}`,
    html: `<div class="dae da-glow1" data-in="0.04"></div><div class="dae da-line" data-in="0.14"></div><div class="dae da-line2" data-in="0.22"></div>`,
  },
  "Instruments & Evidence": {
    defaults: { accent: "#ff7a1a", paper: "#f4f6f8", ink: "#0d1117" },
    grade: "contrast(1.07) saturate(1.04)",
    grain: 0.06,
    extraBrolls: 0,
    brollHint: "evidence, analysis, data, investigation, proof",
    css: `
.da-root .dae.da-ring{right:-70px;top:92px;width:280px;height:280px;border-radius:50%;border:2px solid color-mix(in srgb, var(--da-a) 75%, transparent);box-shadow:0 0 0 28px color-mix(in srgb, var(--da-a) 12%, transparent), 0 0 0 58px color-mix(in srgb, var(--da-a) 8%, transparent);opacity:calc(var(--e,0)*.9);}
.da-root .dae.da-cross{left:44px;top:96px;width:26px;height:26px;border-left:3px solid var(--da-a);border-top:3px solid var(--da-a);}
.da-root .dae.da-tag{left:44px;top:134px;font-family:'Inter',sans-serif;font-weight:800;font-size:20px;letter-spacing:2px;color:var(--da-p);background:color-mix(in srgb, var(--da-i) 80%, transparent);padding:6px 12px;border-left:4px solid var(--da-a);}`,
    html: `<div class="dae da-ring" data-in="0.06"></div><div class="dae da-cross" data-in="0.12"></div><div class="dae da-tag" data-in="0.2">PREUVE</div>`,
  },
  "3D & Miniature": {
    defaults: { accent: "#ff9a4d", paper: "#f7efe6", ink: "#191512" },
    grade: "contrast(1.06) saturate(1.06)",
    grain: 0.05,
    extraBrolls: 0,
    brollHint: "product, object, 3d, studio",
    css: `
.da-root .dae.da-floor{left:0;right:0;bottom:0;height:360px;background:linear-gradient(0deg, color-mix(in srgb, var(--da-i) 62%, transparent), transparent);}
.da-root .dae.da-pedestal{left:50%;bottom:118px;width:420px;height:34px;margin-left:-210px;border-radius:50%;background:radial-gradient(ellipse at 50% 50%, color-mix(in srgb, var(--da-a) 55%, transparent), transparent 70%);}
.da-root .dae.da-topline{left:44px;top:64px;width:120px;height:8px;border-radius:8px;background:var(--da-a);transform-origin:left center;transform:scaleX(var(--e,0));}`,
    html: `<div class="dae da-floor" data-in="0.04"></div><div class="dae da-pedestal" data-in="0.12"></div><div class="dae da-topline" data-in="0.18"></div>`,
  },
  "Data & Maps": {
    defaults: { accent: "#3fb6a8", paper: "#eef7f6", ink: "#0c1b1a" },
    grade: "contrast(1.05) saturate(1.04)",
    grain: 0.05,
    extraBrolls: 0,
    brollHint: "map, data, chart, geography, stats",
    css: `
.da-root .dae.da-pins{inset:0;background-image:radial-gradient(color-mix(in srgb, var(--da-p) 22%, transparent) 1.5px, transparent 1.8px);background-size:38px 38px;opacity:calc(var(--e,0)*.6);}
.da-root .dae.da-pin{right:56px;top:118px;width:34px;height:34px;border-radius:50% 50% 50% 0;background:var(--da-a);transform:rotate(-45deg) scale(var(--e,0));box-shadow:0 10px 24px color-mix(in srgb, var(--da-i) 45%, transparent);}
.da-root .dae.da-legend{left:44px;top:80px;width:180px;height:10px;border-radius:6px;background:linear-gradient(90deg, var(--da-a), color-mix(in srgb, var(--da-a) 15%, transparent));transform-origin:left center;transform:scaleX(var(--e,0));}`,
    html: `<div class="dae da-pins" data-in="0.04"></div><div class="dae da-legend" data-in="0.1"></div><div class="dae da-pin" data-in="0.2"></div>`,
  },
};

/** Entrée du catalogue + recette visuelle pour un slug (ou null si inconnu). */
export function opuscarInfo(slug) {
  const s = String(slug || "").trim();
  if (!s) return null;
  const style = OPUSCAR_STYLES.find((x) => x.slug === s);
  if (!style) return null;
  const recipe = OPUSCAR_RECIPES[style.category] || OPUSCAR_RECIPES["Graphic & Type"];
  return { style, recipe };
}

/** Layer prêt à injecter dans la composition HyperFrames (css + html + réglages DA). */
export function buildOpuscarLayer(slug, opts = {}) {
  const info = opuscarInfo(slug);
  if (!info) return null;
  const { style, recipe } = info;
  const pal = style.palette || {};
  const brandAccent = /^#[0-9a-f]{6}$/i.test(String(opts.brandAccent || "")) ? String(opts.brandAccent) : "";
  const accent = pal.accent || brandAccent || recipe.defaults.accent;
  const paper = pal.paper || recipe.defaults.paper;
  const ink = pal.ink || recipe.defaults.ink;
  const grain = Number(recipe.grain) || 0;
  const css = `
#bgvideo{filter:${recipe.grade};}
.da-root{position:absolute;inset:0;pointer-events:none;z-index:7;overflow:hidden;}
.da-root .dae{position:absolute;pointer-events:none;}
.da-root .dae[data-in]{opacity:var(--e,0);}
.da-root .dae.da-grain{inset:0;opacity:calc(var(--e,0)*${grain.toFixed(2)});background-image:repeating-radial-gradient(circle at 17% 32%, rgba(255,255,255,.55) 0 1px, transparent 1px 4px),repeating-radial-gradient(circle at 71% 64%, rgba(0,0,0,.5) 0 1px, transparent 1px 5px);mix-blend-mode:overlay;}
${recipe.css}`;
  const html = `<div class="da-root" style="--da-a:${accent};--da-p:${paper};--da-i:${ink}" data-da="${style.slug}"><div class="dae da-grain" data-in="0.02"></div>${recipe.html}</div>`;
  return {
    slug: style.slug,
    name: style.name,
    category: style.category,
    accent,
    paper,
    ink,
    grade: recipe.grade,
    grain,
    extraBrolls: Number(recipe.extraBrolls) || 0,
    brollHint: recipe.brollHint || "",
    css,
    html,
  };
}

/** Texte court pour le prompt de Clipio / la proposition (sélection de DA). */

/** Choisit une DA Lemo-Opuscar pertinente à partir de mots-clés (marque, style, demande). */
export function pickOpuscarDa(text) {
  const t = String(text || "").toLowerCase();
  if (!t.trim()) return null;
  const rules = [
    [/\b(finance|business|argent|bourse|crypto|trading|e-?commerce|vente|marketing|pub|investis)/, ["swiss-motion", "caption-news", "dark-keynote", "blueprint"]],
    [/\b(tech|startup|ia|ai|code|saas|app|logiciel|produit|gadget|smartphone)/, ["dark-keynote", "hologram-hud", "swiss-motion", "circuit-board"]],
    [/\b(histoire|documentaire|reportage|enqu[eê]te|vrai|archive|news|actualit)/, ["caption-news", "news-package", "halftone-dossier", "newsreel"]],
    [/\b(sport|muscu|fitness|run|course|foot|basket|combat|performance)/, ["telestrator", "news-package", "silhouette-rhythm", "dark-keynote"]],
    [/\b(cuisine|recette|voyage|nature|artisan|maison|d[eé]co|plante|jardin)/, ["watercolor", "marker-paper", "woodcut", "risograph"]],
    [/\b(jeu|gaming|game|gamer|stream|esport|rpg|retro|pixel)/, ["pixel-rpg", "arcade", "hologram-hud", "microgame"]],
    [/\b(enfant|école|education|expliquer|apprendre|tuto|conseil|astuce)/, ["chalkboard", "stick-explainer", "whiteboard", "sketchnote"]],
    [/\b(mode|beaut[eé]|luxe|parfum|bijou|marque|premium|lancement)/, ["art-deco", "glass-product", "dark-keynote", "silkscreen-poster"]],
    [/\b(musique|clip|rap|son|concert|danse|artiste)/, ["spy-titles", "neon-tubes", "music-video", "scratch-film"]],
    [/\b(histoire|pass[eé]|vintage|r[eé]tro|ancien|1940|1950|1980)/, ["newsreel", "silent-film", "backrooms", "risograph"]],
  ];
  for (const [re, slugs] of rules) {
    if (!re.test(t)) continue;
    for (const slug of slugs) {
      if (OPUSCAR_STYLES.some((s) => s.slug === slug)) return slug;
    }
  }
  return null;
}
