// Effets sonores (SFX) des clips :
// 1. earshot (https://github.com/Leonxlnx/earshot, open source, CPU) : banque locale
//    d'effets rendus en code (whoosh, pop).
// 2. Openverse (https://github.com/WordPress/openverse) : recherche d'effets sous
//    licence libre (CC0 / domaine public en priorité), avec crédit dans le manifeste.
// Si aucun des deux n'aboutit, le clip est rendu sans SFX (jamais bloquant).

import { existsSync } from "node:fs";
import { stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { run } from "./render.mjs";

const OPENVERSE_ENDPOINT = "https://api.openverse.org/v1/audio/";
const KINDS = {
  whoosh: { prompt: "short soft whoosh transition", queries: ["whoosh", "swoosh", "swish"] },
  pop: { prompt: "soft short pop", queries: ["pop", "bloop", "click"] },
};

async function usableAudio(file) {
  const st = await stat(file).catch(() => null);
  if (!st || st.size < 800) return false;
  const res = await run("ffmpeg", ["-v", "error", "-i", file, "-t", "2", "-f", "null", "-"], { allowFail: true, timeoutMs: 30000 });
  return res.code === 0;
}

async function tryEarshot(kind, outDir, log) {
  const spec = KINDS[kind];
  const candidates = [
    {
      bin: "earshot",
      args:
        kind === "whoosh"
          ? ["sfx", "render", "whoosh_fast/crisp", "-o", path.join(outDir, "sfx-whoosh.wav"), "--dur", "0.8", "--apex", "0.3"]
          : ["sfx", "render", "ui_pop/soft", "-o", path.join(outDir, "sfx-pop.wav"), "--dur", "0.35"],
      file: path.join(outDir, kind === "whoosh" ? "sfx-whoosh.wav" : "sfx-pop.wav"),
    },
    {
      bin: "earshot",
      args: ["make", spec.prompt, "-o", path.join(outDir, `sfx-${kind}-make.wav`)],
      file: path.join(outDir, `sfx-${kind}-make.wav`),
    },
  ];
  const help = await run("earshot", ["--help"], { allowFail: true, timeoutMs: 15000 });
  if (help.code !== 0) return null;
  for (const c of candidates) {
    const res = await run(c.bin, c.args, { allowFail: true, timeoutMs: 120000 });
    if (res.code === 0 && existsSync(c.file) && (await usableAudio(c.file))) {
      log(`SFX ${kind} : earshot (${path.basename(c.file)})`);
      return { path: c.file, source: "earshot", kind };
    }
  }
  return null;
}

async function tryOpenverse(kind, outDir, log) {
  const spec = KINDS[kind];
  for (const q of spec.queries) {
    let data;
    try {
      const res = await fetch(`${OPENVERSE_ENDPOINT}?q=${encodeURIComponent(q)}&license=cc0,pdm&page_size=8`, {
        headers: { "user-agent": "ClipAndGo/1.0 (SFX for video clips; openverse search)" },
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) continue;
      data = await res.json();
    } catch {
      continue;
    }
    const results = Array.isArray(data?.results) ? data.results : [];
    // Durée Openverse en millisecondes : on garde les effets courts.
    const sorted = results
      .filter((r) => r && typeof r.url === "string" && /^https:\/\//i.test(r.url))
      .filter((r) => !r.duration || (r.duration >= 150 && r.duration <= 6000))
      .sort((a, b) => (a.duration || 9999) - (b.duration || 9999));
    for (const r of sorted.slice(0, 5)) {
      try {
        const media = await fetch(r.url, {
          headers: { "user-agent": "ClipAndGo/1.0" },
          signal: AbortSignal.timeout(25000),
        });
        if (!media.ok) continue;
        const buf = Buffer.from(await media.arrayBuffer());
        if (buf.length < 800 || buf.length > 4 * 1024 * 1024) continue;
        const extMatch = String(r.url).toLowerCase().match(/\.(mp3|wav|ogg|flac|m4a)(\?|$)/);
        const ext = extMatch ? extMatch[1] : (r.filetype || "mp3").toLowerCase().slice(0, 4);
        const file = path.join(outDir, `sfx-${kind}-openverse.${ext}`);
        await writeFile(file, buf);
        if (!(await usableAudio(file))) continue;
        log(`SFX ${kind} : Openverse « ${String(r.title || q).slice(0, 50)} » (${r.license})`);
        return {
          path: file,
          source: "openverse",
          kind,
          credit: {
            title: String(r.title || "").slice(0, 120),
            creator: String(r.creator || "").slice(0, 80),
            license: String(r.license || ""),
            licenseVersion: r.license_version ? String(r.license_version) : undefined,
            sourceUrl: String(r.foreign_landing_url || r.url || "").slice(0, 300),
          },
        };
      } catch {
        continue;
      }
    }
  }
  return null;
}

/** Banque SFX de la génération : earshot d'abord, Openverse en secours. */
export async function buildSfxBank(workDir, log = () => {}) {
  const bank = {};
  for (const kind of Object.keys(KINDS)) {
    let hit = null;
    try {
      hit = await tryEarshot(kind, workDir, log);
    } catch (e) {
      log(`earshot indisponible (${kind}) : ${String(e?.message || e).slice(0, 140)}`);
    }
    if (!hit) {
      try {
        hit = await tryOpenverse(kind, workDir, log);
      } catch (e) {
        log(`openverse indisponible (${kind}) : ${String(e?.message || e).slice(0, 140)}`);
      }
    }
    if (hit) bank[kind] = hit;
  }
  return bank;
}

/** Cues SFX d'un clip : whoosh à l'arrivée du titre, pop quand l'accroche se pose. */
export function sfxCuesForClip(bank, duration) {
  const cues = [];
  if (bank?.whoosh?.path) cues.push({ path: bank.whoosh.path, at: 0.08, gain: 0.32, kind: "whoosh" });
  if (bank?.pop?.path) cues.push({ path: bank.pop.path, at: Math.min(1.25, Math.max(0.5, duration * 0.35)), gain: 0.22, kind: "pop" });
  return cues;
}
