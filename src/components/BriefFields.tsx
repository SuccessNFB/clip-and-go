import React from "react";
import { Icon } from "../lib/ui";
import {
  DURATIONS,
  ENGINES_META,
  PLATFORMS,
  STYLES,
  isStrictBrief,
  type CampaignBrief,
  type CampaignBriefInput,
  type EngineId,
  type PlatformId,
  type StyleId,
} from "../shared/types";

// Formulaire du brief de projet, partagé entre la création et la page projet.

const LANGUAGES = [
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
  /** Brief libre : texte affiché en motion captions sur les montages photos. */
  notes: string;
  /** Projet strict : true → aucun texte LLM, aucune voix-off IA, aucun recadrage IA. */
  strict: boolean;
  /** Case « Sans voix-off » : true → aucun TTS. */
  noVoiceover: boolean;
  tags: string;
  logo: string;
  platform: PlatformId;
  style: StyleId;
  engine: EngineId;
  language: string;
  clipCount: number;
  durId: string;
  sfx: boolean;
  cutSilences: boolean;
  music: string;
}

export const DEFAULT_BRIEF_FORM: BriefForm = {
  name: "",
  notes: "",
  strict: true,
  noVoiceover: true,
  tags: "",
  logo: "",
  platform: "tiktok",
  style: "neon",
  engine: "remotion",
  language: "auto",
  clipCount: 5,
  durId: "std",
  sfx: true,
  cutSilences: true,
  music: "",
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
    clipCount: brief.clipCount,
    durId: dur.id,
    sfx: brief.sfx !== false,
    cutSilences: brief.cutSilences !== false,
    music: brief.music || "",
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
    clipCount: form.clipCount,
    minDur: dur.min,
    maxDur: dur.max,
    sfx: form.sfx,
    cutSilences: form.cutSilences,
    music: form.music.trim(),
  };
}

const COUNTS = [3, 5, 8, 10];

export default function BriefFields({
  form,
  onChange,
  audioFiles = [],
  showName = true,
}: {
  form: BriefForm;
  onChange: (patch: Partial<BriefForm>) => void;
  audioFiles?: string[];
  showName?: boolean;
}) {
  const styleInfo = STYLES.find((s) => s.id === form.style) || STYLES[0];
  const musicChoices = Array.from(new Set([...(form.music.trim() ? [form.music.trim()] : []), ...audioFiles.filter((f) => f !== form.music.trim())]));
  return (
    <div className="brief-fields">
      {showName && (
        <label className="field">
          <span>Nom du projet</span>
          <input
            value={form.name}
            onChange={(e) => onChange({ name: e.target.value })}
            placeholder="Ex. : Lancement produit — janvier"
            maxLength={90}
            required
          />
        </label>
      )}

      <label className="field">
        <span>Brief / texte des captions</span>
        <textarea
          rows={4}
          value={form.notes}
          onChange={(e) => onChange({ notes: e.target.value })}
          placeholder="Ex. : 3 astuces pour vendre sans publicité. Commence par clarifier ton offre…"
          maxLength={2000}
        />
        <small className="field-hint">
          Ce texte devient le titre et les motion captions des montages photos. Il sert aussi de consigne à l'analyse quand
          l'IA est autorisée.
        </small>
      </label>

      <h3 className="bf-sub">Habillage & design</h3>
      <div className="two-col">
        <label className="field">
          <span>Style visuel</span>
          <select value={form.style} onChange={(e) => onChange({ style: e.target.value as StyleId })}>
            {STYLES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} — {s.description.split(".")[0]}
              </option>
            ))}
          </select>
          <small className="field-hint">Accent {styleInfo.accent}.</small>
        </label>
        <label className="field">
          <span>Plateforme cible</span>
          <select value={form.platform} onChange={(e) => onChange({ platform: e.target.value as PlatformId })}>
            {PLATFORMS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="brief-row">
        <div className="field">
          <span>Nombre de clips</span>
          <div className="count-grid">
            {COUNTS.map((n) => (
              <button key={n} type="button" className={`count-btn ${form.clipCount === n ? "active" : ""}`} onClick={() => onChange({ clipCount: n })}>
                {n}
              </button>
            ))}
          </div>
        </div>
        <label className="field">
          <span>Durée cible</span>
          <select value={form.durId} onChange={(e) => onChange({ durId: e.target.value })}>
            {DURATIONS.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Langue</span>
          <select value={form.language} onChange={(e) => onChange({ language: e.target.value })}>
            {LANGUAGES.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Moteur de rendu</span>
          <select value={form.engine} onChange={(e) => onChange({ engine: e.target.value as EngineId })}>
            {ENGINES_META.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </label>
      </div>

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
            <strong>Sans musique</strong> (choix par défaut) : le clip garde la voix originale (ou reste silencieux pour un
            montage photos). Ajoutez le son tendance dans TikTok au moment de publier.
          </li>
          <li>
            <strong>Musique du projet</strong> : déposez un fichier audio (MP3, M4A, WAV) dans le projet et choisissez-le
            ici. Le studio le mixe dans le clip (à faible volume sous la voix, plein volume sur les montages photos).
          </li>
        </ul>
      </div>

      <div className="two-col">
        <label className="field">
          <span>Logo / filigrane (optionnel)</span>
          <input value={form.logo} onChange={(e) => onChange({ logo: e.target.value })} placeholder="logo.png" />
          <small className="field-hint">
            Nom exact d'une image déposée dans le projet (PNG, JPG ou WEBP ≤ 600 Ko). Elle n'est pas utilisée dans les
            montages photos.
          </small>
        </label>
        <div className="field">
          <span>Options de montage</span>
          <label className="check-line">
            <input type="checkbox" checked={form.cutSilences} onChange={(e) => onChange({ cutSilences: e.target.checked })} />
            Couper les passages vides (silences ≥ 0,55 s et mots parasites)
          </label>
          <label className="check-line">
            <input type="checkbox" checked={form.sfx} onChange={(e) => onChange({ sfx: e.target.checked })} />
            Effets sonores discrets (whoosh, pop)
          </label>
        </div>
      </div>
    </div>
  );
}
