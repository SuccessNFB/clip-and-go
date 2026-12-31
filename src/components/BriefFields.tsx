import React, { useRef, useState } from "react";
import { Icon } from "../lib/ui";
import {
  DURATIONS,
  isStrictBrief,
  type CampaignBrief,
  type CampaignBriefInput,
  type EngineId,
  type PlatformId,
  type StyleId,
  type TypographyId,
} from "../shared/types";

// Formulaire du brief de projet, partagé entre la création et la page projet.
// Le style, la plateforme, la durée, la langue et le moteur se choisissent au moment
// de créer les clips (carte « Créer les clips » de la page projet).

export const LANGUAGES = [
  { id: "auto", label: "Détection automatique" },
  { id: "fr", label: "Français" },
  { id: "en", label: "English" },
  { id: "es", label: "Español" },
  { id: "pt", label: "Português" },
  { id: "de", label: "Deutsch" },
  { id: "it", label: "Italiano" },
  { id: "ar", label: "العربية" },
];

export interface BriefForm {
  name: string;
  /** Texte des briefs joints, extrait automatiquement (non saisi dans le formulaire). */
  notes: string;
  /** Projet strict : true → aucun texte LLM, aucun recadrage IA. */
  strict: boolean;
  /** Champ de compatibilité (plus d'interrupteur affiché) : la voix-off IA a été retirée. */
  noVoiceover: boolean;
  tags: string;
  logo: string;
  platform: PlatformId;
  style: StyleId;
  engine: EngineId;
  language: string;
  /** Champ de compatibilité : 0 = auto (tous les passages viraux). */
  clipCount: number;
  durId: string;
  sfx: boolean;
  cutSilences: boolean;
  music: string;
  /** Liens de vidéos de référence (un par ligne, 3 max) pour apprendre le style de montage. */
  referenceUrls: string;
  /** Police d'écriture des clips ("" = auto : Bebas Neue pour le titre, Inter pour les sous-titres). */
  typography: TypographyId | "";
}

export const TYPOGRAPHIES: { id: TypographyId; label: string; sample: string; family: string; weight: number; note: string }[] = [
  { id: "condensed", label: "Condensée", sample: "Bebas Neue", family: "'Bebas Neue', 'Anton', sans-serif", weight: 400, note: "Titres hauts et serrés, façon affiche de presse" },
  { id: "editorial", label: "Éditoriale", sample: "Playfair Display", family: "'Playfair Display', Georgia, serif", weight: 800, note: "Serif de magazine, élégante et affirmée" },
  { id: "serif", label: "Serif", sample: "DM Serif Display", family: "'DM Serif Display', Georgia, serif", weight: 400, note: "Serif ronde, chaleureuse et lisible" },
  { id: "script", label: "Manuscrite", sample: "Caveat", family: "'Caveat', cursive", weight: 700, note: "Écriture à la main pour un ton complice" },
  { id: "display", label: "Impact", sample: "Anton", family: "'Anton', Impact, sans-serif", weight: 400, note: "Bloc massif, très direct" },
  { id: "sans", label: "Sans", sample: "Inter", family: "'Inter', system-ui, sans-serif", weight: 900, note: "Sobre et moderne" },
];

export const DEFAULT_BRIEF_FORM: BriefForm = {
  name: "",
  notes: "",
  strict: true,
  noVoiceover: true,
  tags: "",
  logo: "",
  platform: "tiktok",
  style: "neon",
  engine: "hyperframes",
  language: "auto",
  clipCount: 0,
  durId: "std",
  sfx: true,
  cutSilences: true,
  music: "",
  referenceUrls: "",
  typography: "",
};

export function splitList(v: string): string[] {
  return v
    .split(/[\n,;]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

export function briefToForm(brief: CampaignBrief): BriefForm {
  const dur = DURATIONS.find((d) => d.min === brief.minDur && d.max === brief.maxDur) || DURATIONS.find((d) => d.min === brief.minDur) || DURATIONS[1];
  return {
    name: brief.name,
    notes: brief.notes || "",
    strict: isStrictBrief(brief),
    noVoiceover: brief.voiceover === false,
    tags: (brief.tags || []).join(" "),
    logo: brief.logo || "",
    platform: brief.platform,
    style: brief.style,
    engine: brief.engine,
    language: brief.language,
    clipCount: 0,
    durId: dur.id,
    sfx: brief.sfx !== false,
    cutSilences: brief.cutSilences !== false,
    music: brief.music || "",
    referenceUrls: (brief.referenceUrls || []).join("\n"),
    typography: brief.typography || "",
  };
}

export function formToBriefInput(form: BriefForm): CampaignBriefInput {
  const dur = DURATIONS.find((d) => d.id === form.durId) || DURATIONS[1];
  return {
    name: form.name.trim(),
    notes: form.notes.trim(),
    strict: form.strict,
    voiceover: form.strict ? false : !form.noVoiceover,
    tags: splitList(form.tags),
    logo: form.logo.trim(),
    platform: form.platform,
    style: form.style,
    engine: form.engine,
    language: form.language,
    clipCount: 0,
    minDur: dur.min,
    maxDur: dur.max,
    sfx: form.sfx,
    cutSilences: form.cutSilences,
    music: form.music.trim(),
    referenceUrls: splitList(form.referenceUrls),
    ...(form.typography ? { typography: form.typography } : {}),
  };
}

export default function BriefFields({
  form,
  onChange,
  audioFiles = [],
  showName = true,
  onLogoFile,
  logoBusy = false,
  onClearLogo,
}: {
  form: BriefForm;
  onChange: (patch: Partial<BriefForm>) => void;
  audioFiles?: string[];
  showName?: boolean;
  /** Dépose une image de logo (PNG, JPG, WEBP) : elle est optimisée puis envoyée dans raw/. */
  onLogoFile?: (file: File) => void | Promise<void>;
  logoBusy?: boolean;
  onClearLogo?: () => void;
}) {
  const [logoOver, setLogoOver] = useState(false);
  const logoInput = useRef<HTMLInputElement>(null);
  const musicChoices = Array.from(new Set([...(form.music.trim() ? [form.music.trim()] : []), ...audioFiles.filter((f) => f !== form.music.trim())]));
  const logoBase = form.logo.trim().replace(/^raw\//, "").replace(/^\/+/, "");

  function takeLogoFile(file: File | undefined | null) {
    if (!file || !onLogoFile || logoBusy) return;
    void onLogoFile(file);
  }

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

      <h3 className="bf-sub">Musique & montage</h3>
      <label className="field">
        <span>Musique du clip</span>
        <select value={form.music} onChange={(e) => onChange({ music: e.target.value })}>
          <option value="">Aucune musique — j'ajoute le son tendance dans TikTok</option>
          {musicChoices.map((f) => (
            <option key={f} value={f}>
              Musique du projet : {f}
            </option>
          ))}
        </select>
      </label>
      <div className="cf-music-tip">
        <b>
          <Icon name="bolt" size={14} /> Son tendance TikTok
        </b>
        <p>
          TikTok ne partage pas ses sons tendance avec d'autres outils. Deux solutions :
        </p>
        <ul>
          <li>
            <strong>Sans musique</strong> (choix par défaut) : le clip garde la voix originale de la vidéo. Ajoutez le
            son tendance dans TikTok au moment de publier.
          </li>
          <li>
            <strong>Musique du projet</strong> : déposez un fichier audio (MP3, M4A, WAV) dans le projet et choisissez-le
            ici. Le studio le mixe dans le clip, à faible volume sous la voix.
          </li>
        </ul>
        <p>
          Plusieurs musiques (et plusieurs CTA / B-rolls) importés d'un dossier Drive tournent automatiquement d'un clip
          à l'autre pour varier le montage.
        </p>
      </div>

      <div className="two-col">
        <div className="field brief-logo-field">
          <span>Image de marque (optionnelle)</span>
          <input
            ref={logoInput}
            type="file"
            accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
            style={{ display: "none" }}
            onChange={(e) => {
              takeLogoFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <div
            className={`cf-logo-drop ${logoOver ? "over" : ""} ${logoBusy ? "busy" : ""}`}
            role="button"
            tabIndex={0}
            aria-label="Déposer une image de marque"
            onClick={() => !logoBusy && logoInput.current?.click()}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                if (!logoBusy) logoInput.current?.click();
              }
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setLogoOver(true);
            }}
            onDragLeave={() => setLogoOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setLogoOver(false);
              takeLogoFile(e.dataTransfer.files?.[0]);
            }}
          >
            {logoBase ? (
              <>
                <span className="cf-logo-ico">
                  <Icon name="image" size={17} />
                </span>
                <div className="cf-logo-current">
                  <b title={logoBase}>{logoBase}</b>
                </div>
                {onClearLogo && (
                  <button
                    type="button"
                    className="cf-logo-clear"
                    onClick={(e) => {
                      e.stopPropagation();
                      onClearLogo();
                    }}
                  >
                    Retirer
                  </button>
                )}
              </>
            ) : (
              <>
                <span className="cf-logo-ico">{logoBusy ? <Icon name="refresh" size={17} /> : <Icon name="image" size={17} />}</span>
                <div className="cf-logo-copy">
                  <b>{logoBusy ? "Préparation de l'image…" : "Déposer une image de marque"}</b>
                  <span>PNG, JPG ou WEBP — gardée dans le projet comme référence de marque, jamais incrustée : les clips sortent propres, sans filigrane.</span>
                </div>
              </>
            )}
          </div>
        </div>
        <div className="field">
          <span>Options de montage</span>
          <label className="check-line">
            <input type="checkbox" checked={form.cutSilences} onChange={(e) => onChange({ cutSilences: e.target.checked })} />
            Couper les passages vides (silences ≥ 0,55 s et mots parasites)
          </label>
          <label className="check-line">
            <input type="checkbox" checked={form.sfx} onChange={(e) => onChange({ sfx: e.target.checked })} />
            Effets sonores contextuels et discrets (whoosh, pop, tick, riser, impact)
          </label>
        </div>
      </div>

      <h3 className="bf-sub">Style de montage appris sur tes références</h3>
      <label className="field">
        <span>Vidéos de référence (YouTube, TikTok, Shorts, Reels ou Facebook, 3 max)</span>
        <textarea
          rows={3}
          value={form.referenceUrls}
          onChange={(e) => onChange({ referenceUrls: e.target.value })}
          placeholder={"https://www.youtube.com/shorts/...\nhttps://www.tiktok.com/@compte/video/..."}
          maxLength={1800}
        />
      </label>
      <p className="field-hint">
        Clipio analyse la vidéo au lancement de la création : rythme des coupes, durée des plans, palette, mouvement.
        Le montage appris s'applique ensuite à tous les clips. Aucun style préfait n'est imposé.
      </p>
      <h3 className="bf-sub">Police d'écriture des clips</h3>
      <p className="field-hint">
        Les polices sont embarquées dans le rendu : elles s'appliquent au titre et aux sous-titres, sans téléchargement au moment du montage.
      </p>
      <div className="type-picker" role="radiogroup" aria-label="Police d'écriture des clips">
        {TYPOGRAPHIES.map((t) => {
          const active = form.typography === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={active}
              className={`type-card${active ? " is-active" : ""}`}
              onClick={() => onChange({ typography: active ? "" : t.id })}
              title={t.note}
            >
              <span className="type-sample" style={{ fontFamily: t.family, fontWeight: t.weight }}>
                {t.sample}
              </span>
              <span className="type-label">{t.label}</span>
              <span className="type-note">{t.note}</span>
            </button>
          );
        })}
      </div>
      <p className="field-hint">
        {form.typography
          ? "Cette police remplace le duo automatique. Cliquez à nouveau pour revenir à Bebas Neue + Inter."
          : "Automatique : Bebas Neue pour le titre, Inter pour les sous-titres. Choisissez une police pour l'appliquer aux deux."}
      </p>
      <div className="brief-fields-end" hidden aria-hidden="true" />
    </div>
  );
}
