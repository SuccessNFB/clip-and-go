import React from "react";
import { isStrictBrief, type CampaignBrief, type CampaignBriefInput } from "../shared/types";
import { OPUSCAR_CATEGORIES, OPUSCAR_STYLES } from "../shared/opuscar";

// Formulaire du brief de projet, volontairement court : nom, consignes extraites des
// fichiers joints et vidéos de référence. Tout le reste est automatique côté studio.

export interface BriefForm {
  name: string;
  /** Texte des briefs joints, extrait automatiquement (non saisi dans le formulaire). */
  notes: string;
  /** Projet strict : true → aucun texte LLM, aucun recadrage IA. */
  strict: boolean;
  /** Champ de compatibilité : la voix-off IA a été retirée. */
  noVoiceover: boolean;
  /** Liens de vidéos de référence (TikTok, YouTube, Instagram, 3 max). */
  referenceUrls: string;
  /** Direction artistique Lemo-Opuscar (slug du catalogue) — vide = automatique. */
  da?: string;
}

export const DEFAULT_BRIEF_FORM: BriefForm = {
  name: "",
  notes: "",
  strict: true,
  noVoiceover: true,
  referenceUrls: "",
  da: "",
};

export function splitList(v: string): string[] {
  return v
    .split(/[\n,;\s]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

export function briefToForm(brief: CampaignBrief): BriefForm {
  return {
    name: brief.name,
    notes: brief.notes || "",
    strict: isStrictBrief(brief),
    noVoiceover: brief.voiceover === false,
    referenceUrls: (brief.referenceUrls || []).join("\n"),
    da: brief.da || "",
  };
}

export function formToBriefInput(form: BriefForm): CampaignBriefInput {
  return {
    name: form.name.trim(),
    notes: form.notes.trim(),
    strict: form.strict,
    voiceover: form.strict ? false : !form.noVoiceover,
    sfx: true,
    cutSilences: true,
    referenceUrls: splitList(form.referenceUrls),
    // Chaîne vide explicite : permet de revenir à « Automatique » et d'effacer une DA enregistrée.
    da: form.da || "",
  };
}

export default function BriefFields({
  form,
  onChange,
  showName = true,
}: {
  form: BriefForm;
  onChange: (patch: Partial<BriefForm>) => void;
  showName?: boolean;
}) {
  return (
    <div className="brief-fields">
      {showName && (
        <label className="field">
          <span>Nom du projet</span>
          <input
            value={form.name}
            onChange={(e) => onChange({ name: e.target.value })}
            placeholder="Nom du projet"
            maxLength={90}
            required
          />
        </label>
      )}

      <label className="field">
        <span>Vidéos de référence (TikTok, YouTube, Instagram, 3 max)</span>
        <textarea
          rows={3}
          value={form.referenceUrls}
          onChange={(e) => onChange({ referenceUrls: e.target.value })}
          placeholder={"https://www.tiktok.com/@compte/video/...\nhttps://www.youtube.com/shorts/...\nhttps://www.instagram.com/reel/..."}
          maxLength={1800}
        />
      </label>
      <p className="field-hint">
        Clipio ouvre les vidéos de référence et en reprend le rythme et la palette au lancement. Sans référence, le
        montage garde ses règles automatiques : accroche visuelle et sonore, B-rolls pertinents, sous-titres animés.
      </p>
      <label className="field">
        <span>Direction artistique — Lemo-Opuscar (complément du montage)</span>
        <select value={form.da || ""} onChange={(e) => onChange({ da: e.target.value })}>
          <option value="">Automatique (selon la marque et le style)</option>
          {OPUSCAR_CATEGORIES.map((cat) => (
            <optgroup key={cat} label={cat}>
              {OPUSCAR_STYLES.filter((s) => s.category === cat).map((s) => (
                <option key={s.slug} value={s.slug}>
                  {s.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <p className="field-hint">
        Lemo-Opuscar ajoute une couche d'habillage (palette, décor, grain, traitement d'image, B-rolls) en complément :
        les sous-titres, la musique, le CTA et les règles de montage existantes restent intacts. « Automatique » laisse
        Clipio choisir selon la marque, ou n'ajoute rien si rien ne convient.
      </p>
      <p className="field-hint">
        Le reste est automatique : image de marque détectée depuis le projet, musique choisie clip par clip, coupe des
        silences, effets sonores et polices variées selon les mots-clés.
      </p>
      <div className="brief-fields-end" hidden aria-hidden="true" />
    </div>
  );
}
