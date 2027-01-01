// Règles pures de retouche d'un clip : validation des réglages (musique, CTA, B-roll, B-roll
// choisi, direction artistique Opuscar, variante de montage, silences) et fusion cumulée.
// Séparées de clipEdits.ts (file de rendu, stockage) pour être testées sans dépendances cloud.

import type { ClipEditInput, ClipEditState } from "../shared/types";
import { nowMs, str } from "./util";
import { opuscarBySlug } from "../shared/opuscar";

export function clipEditActive(edit: ClipEditState | null | undefined): boolean {
  if (!edit) return false;
  return (
    edit.music === "off" ||
    Number(edit.musicShift || 0) !== 0 ||
    edit.cta === "off" ||
    edit.brollOff === true ||
    Number(edit.brollShift || 0) !== 0 ||
    (Array.isArray(edit.brollPick) && edit.brollPick.length > 0) ||
    Boolean(edit.da) ||
    Number(edit.lookShift || 0) !== 0 ||
    Boolean(edit.engine) ||
    Boolean(edit.captions) ||
    Boolean(edit.typography) ||
    Boolean(edit.energy && edit.energy !== "standard") ||
    edit.cutSilences === true ||
    edit.cutSilences === false
  );
}

/** Valide le corps de POST /api/clips/:id/edit (champs connus uniquement). */
export function normalizeClipEditInput(raw: unknown): { input?: ClipEditInput; error?: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: "Modification invalide." };
  const src = raw as Record<string, unknown>;
  const input: ClipEditInput = {};
  if (src.reset === true) input.reset = true;
  if (src.music !== undefined) {
    const v = str(src.music).trim().toLowerCase();
    if (!["off", "original", "next"].includes(v)) return { error: "Réglage musique invalide." };
    input.music = v as ClipEditInput["music"];
  }
  if (src.cta !== undefined) {
    const v = str(src.cta).trim().toLowerCase();
    if (!["off", "original"].includes(v)) return { error: "Réglage CTA invalide." };
    input.cta = v as ClipEditInput["cta"];
  }
  if (src.broll !== undefined) {
    const v = str(src.broll).trim().toLowerCase();
    if (!["off", "original", "next"].includes(v)) return { error: "Réglage B-roll invalide." };
    input.broll = v as ClipEditInput["broll"];
  }
  if (src.brollPick !== undefined) {
    if (src.brollPick === null) {
      input.brollPick = null;
    } else if (Array.isArray(src.brollPick)) {
      const picks = Array.from(new Set(src.brollPick.map((n) => str(n).trim()).filter(Boolean)));
      if (picks.length > 3) return { error: "Trois B-rolls au maximum pour un clip." };
      if (picks.some((n) => n.length > 200)) return { error: "Nom de B-roll invalide." };
      input.brollPick = picks.length ? picks : null;
    } else {
      return { error: "Choix de B-roll invalide." };
    }
  }
  if (src.da !== undefined) {
    const v = str(src.da).trim();
    if (!v || v === "auto") input.da = "auto";
    else if (v === "none") input.da = "none";
    else if (opuscarBySlug(v)) input.da = v;
    else return { error: "Direction artistique Opuscar inconnue." };
  }
  if (src.lookShift !== undefined) {
    const v = str(src.lookShift).trim().toLowerCase();
    if (v !== "next" && v !== "original") return { error: "Variante de montage invalide." };
    input.lookShift = v;
  }
  if (src.engine !== undefined) {
    const v = str(src.engine).trim().toLowerCase();
    if (v === "auto" || v === "") input.engine = "auto";
    else if (["hyperframes", "remotion"].includes(v)) input.engine = v as ClipEditInput["engine"];
    else return { error: "Moteur de rendu inconnu." };
  }
  if (src.captions !== undefined) {
    const v = src.captions === true ? "on" : src.captions === false ? "off" : str(src.captions).trim().toLowerCase();
    if (!["auto", "on", "off"].includes(v)) return { error: "Réglage sous-titres invalide." };
    input.captions = v as ClipEditInput["captions"];
  }
  if (src.typography !== undefined) {
    const v = str(src.typography).trim().toLowerCase();
    if (v === "auto" || v === "") input.typography = "auto";
    else if (["display", "sans", "condensed", "editorial", "serif", "script"].includes(v)) {
      input.typography = v as ClipEditInput["typography"];
    } else return { error: "Typographie inconnue." };
  }
  if (src.energy !== undefined) {
    const v = str(src.energy).trim().toLowerCase();
    if (v === "auto" || v === "") input.energy = "auto";
    else if (["calm", "standard", "punchy"].includes(v)) input.energy = v as ClipEditInput["energy"];
    else return { error: "Énergie de montage invalide." };
  }
  if (src.cutSilences !== undefined) {
    if (typeof src.cutSilences !== "boolean") return { error: "Réglage silences invalide." };
    input.cutSilences = src.cutSilences;
  }
  if (!Object.keys(input).length) return { error: "Aucune modification du montage demandée." };
  return { input };
}

export function mergeClipEdits(prev: ClipEditState | null, input: ClipEditInput, now = nowMs()): ClipEditState {
  const next: ClipEditState = input.reset ? {} : { ...(prev || {}) };
  if (input.music === "off") {
    next.music = "off";
  } else if (input.music === "original") {
    next.music = "original";
    next.musicShift = 0;
  } else if (input.music === "next") {
    const base = input.reset || prev?.music === "off" ? 0 : Math.trunc(Number(prev?.musicShift) || 0);
    next.music = "original";
    next.musicShift = base + 1;
  }
  if (input.cta === "off" || input.cta === "original") next.cta = input.cta;
  if (input.broll === "next") {
    next.brollOff = false;
    next.brollPick = undefined;
    next.brollShift = (input.reset ? 0 : Math.trunc(Number(prev?.brollShift) || 0)) + 1;
  } else if (input.broll === "off") {
    next.brollOff = true;
  } else if (input.broll === "original") {
    next.brollOff = false;
    next.brollShift = 0;
    next.brollPick = undefined;
  }
  if (input.brollPick !== undefined) {
    if (Array.isArray(input.brollPick) && input.brollPick.length) {
      // B-roll imposé : il remplace la rotation automatique.
      next.brollPick = input.brollPick.slice(0, 3);
      next.brollOff = false;
      next.brollShift = 0;
    } else {
      next.brollPick = undefined;
    }
  }
  if (input.da !== undefined) {
    if (input.da === "auto") next.da = undefined;
    else next.da = input.da;
  }
  if (input.lookShift === "next") {
    next.lookShift = (input.reset ? 0 : Math.trunc(Number(prev?.lookShift) || 0)) + 1;
  } else if (input.lookShift === "original") {
    next.lookShift = 0;
  }
  if (input.engine !== undefined) {
    if (input.engine === "auto") next.engine = undefined;
    else next.engine = input.engine;
  }
  if (input.captions !== undefined) {
    if (input.captions === "auto") next.captions = undefined;
    else next.captions = input.captions;
  }
  if (input.typography !== undefined) {
    if (input.typography === "auto") next.typography = undefined;
    else next.typography = input.typography;
  }
  if (input.energy !== undefined) {
    if (input.energy === "auto") next.energy = undefined;
    else next.energy = input.energy;
  }
  if (typeof input.cutSilences === "boolean") next.cutSilences = input.cutSilences;
  next.updatedAt = now;
  return next;
}

/** Libellé court d'une modification pour les réponses et toasts. */
export function describeClipEdit(input: ClipEditInput, prev?: ClipEditState | null): string {
  const parts: string[] = [];
  if (input.reset) return "montage d'origine remis";
  if (input.music === "off") parts.push("musique retirée");
  else if (input.music === "next") parts.push("musique changée");
  else if (input.music === "original") parts.push(prev?.music === "off" ? "musique remise" : "musique d'origine");
  if (input.cta === "off") parts.push("CTA retiré");
  else if (input.cta === "original") parts.push("CTA remis");
  if (input.broll === "next") parts.push("B-roll changé");
  else if (input.broll === "off") parts.push("B-roll retiré");
  else if (input.broll === "original") parts.push("B-roll d'origine");
  if (input.brollPick !== undefined) parts.push(Array.isArray(input.brollPick) && input.brollPick.length ? "B-roll choisi" : "B-roll automatique remis");
  if (input.da !== undefined) parts.push(input.da === "auto" ? "habillage Opuscar auto" : input.da === "none" ? "habillage Opuscar retiré" : "habillage Opuscar changé");
  if (input.lookShift === "next") parts.push("variante de montage changée");
  else if (input.lookShift === "original") parts.push("variante de montage d'origine");
  if (input.engine !== undefined) parts.push(input.engine === "auto" ? "moteur du projet" : `moteur ${input.engine}`);
  if (input.captions !== undefined) parts.push(input.captions === "auto" ? "sous-titres auto" : input.captions === "off" ? "sous-titres retirés" : "sous-titres ajoutés");
  if (input.typography !== undefined) parts.push(input.typography === "auto" ? "typographie auto" : "typographie changée");
  if (input.energy !== undefined) parts.push(input.energy === "auto" ? "énergie normale" : `énergie ${input.energy}`);
  if (input.cutSilences === true) parts.push("silences coupés");
  else if (input.cutSilences === false) parts.push("coupe des silences retirée");
  return parts.join(", ") || "montage modifié";
}
