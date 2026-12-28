import React from "react";
import { Icon } from "../lib/ui";
import {
  DURATIONS,
  ENGINES_META,
  PLATFORMS,
  STYLES,
  type CampaignBrief,
  type CampaignBriefInput,
  type EngineId,
  type PlatformId,
  type StyleId,
} from "../shared/types";

// Formulaire du brief de campagne, partagé entre la création et la page campagne.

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
  /** Campagne stricte : true → brief.json "strict": true (aucun texte LLM, aucune voix-off IA, aucun recadrage IA). */
  strict: boolean;
  /** Case « Sans voix-off » : true → brief.json "voiceover": false (aucun TTS). */
  noVoiceover: boolean;
  cpm: string;
  geo: string;
  tags: string;
  logo: string;
  forbidden: string;
  accounts: string;
  driveUrl: string;
  proofDueDate: string;
  proofDone: boolean;
  proofNote: string;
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
  strict: true,
  noVoiceover: true,
  cpm: "",
  geo: "FR",
  tags: "",
  logo: "",
  forbidden: "",
  accounts: "",
  driveUrl: "",
  proofDueDate: "",
  proofDone: false,
  proofNote: "",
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

function splitLines(v: string): string[] {
  return v
    .split(/\n+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

function parseAccounts(v: string): { network: string; handle: string }[] {
  return splitLines(v).map((line) => {
    const m = line.match(/^([^:]+):\s*(.+)$/);
    return m ? { network: m[1].trim().toLowerCase(), handle: m[2].trim() } : { network: "compte", handle: line };
  });
}

export function briefToForm(brief: CampaignBrief): BriefForm {
  const dur = DURATIONS.find((d) => d.min === brief.minDur && d.max === brief.maxDur) || DURATIONS.find((d) => d.min === brief.minDur) || DURATIONS[1];
  return {
    name: brief.name,
    strict: typeof brief.strict === "boolean" ? brief.strict : brief.voiceover === false,
    noVoiceover: brief.voiceover === false,
    cpm: brief.cpm != null ? String(brief.cpm) : "",
    geo: brief.geo.join(", "),
    tags: brief.tags.join(" "),
    logo: brief.logo || "",
    forbidden: brief.forbidden.join("\n"),
    accounts: brief.accounts.map((a) => (a.network && a.network !== "compte" ? `${a.network}: ${a.handle}` : a.handle)).join("\n"),
    driveUrl: brief.driveUrl || "",
    proofDueDate: brief.proofJ3?.dueDate || "",
    proofDone: Boolean(brief.proofJ3?.done),
    proofNote: brief.proofJ3?.note || "",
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
  const cpmRaw = form.cpm.trim().replace(",", ".");
  const cpmNum = cpmRaw === "" ? null : Number(cpmRaw);
  return {
    name: form.name.trim(),
    strict: form.strict,
    voiceover: form.strict ? false : !form.noVoiceover,
    cpm: cpmNum != null && Number.isFinite(cpmNum) ? cpmNum : null,
    geo: splitList(form.geo),
    tags: splitList(form.tags),
    logo: form.logo.trim(),
    forbidden: splitLines(form.forbidden),
    accounts: parseAccounts(form.accounts),
    driveUrl: form.driveUrl.trim(),
    proofJ3: {
      dueDate: form.proofDueDate || undefined,
      done: form.proofDone,
      note: form.proofNote.trim(),
    },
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
  return (
    <div className="brief-fields">
      {showName && (
        <div className="two-col">
          <label className="field">
            <span>Nom de la campagne</span>
            <input
              value={form.name}
              onChange={(e) => onChange({ name: e.target.value })}
              placeholder="Ex. : Campagne Studio Julie — janvier"
              maxLength={90}
              required
            />
          </label>
          <label className="field">
            <span>Lien Drive (dossier de travail)</span>
            <input
              value={form.driveUrl}
              onChange={(e) => onChange({ driveUrl: e.target.value })}
              placeholder="https://drive.google.com/drive/folders/…"
              spellCheck={false}
            />
          </label>
        </div>
      )}

      {/* Campagne stricte → brief.json "strict": true : zéro IA ajoutée */}
      <div className={`vo-card strict-card ${form.strict ? "off" : "on"}`}>
        <button
          type="button"
          role="switch"
          aria-checked={form.strict}
          aria-label="Campagne stricte"
          className={`switch ${form.strict ? "checked" : ""}`}
          onClick={() => onChange({ strict: !form.strict })}
        >
          <i />
        </button>
        <div className="vo-copy">
          <b>
            <Icon name="shield" size={15} /> Campagne stricte (zéro IA ajoutée)
          </b>
          <small>
            {form.strict
              ? "Activée : aucun texte réécrit par IA (titre, accroche et légende tirés mot pour mot de la transcription), aucune voix-off IA, aucun recadrage IA. AutoClip (règles de score) et video-use (coupe des silences) n'ajoutent rien d'autre ; l'habillage est rendu par Remotion."
              : "Désactivée : l'IA peut sélectionner les moments et rédiger titre, accroche et légende. La voix-off IA reste soumise à l'option ci-dessous."}
          </small>
          <code>brief.json → "strict": {form.strict ? "true" : "false"}</code>
        </div>
      </div>

      {/* Option « Sans voix-off » → brief.json "voiceover": false (forcée en campagne stricte) */}
      <div className={`vo-card ${form.strict || form.noVoiceover ? "off" : "on"} ${form.strict ? "vo-locked" : ""}`}>
        <button
          type="button"
          role="switch"
          aria-checked={form.strict || form.noVoiceover}
          aria-label="Sans voix-off"
          disabled={form.strict}
          className={`switch ${form.strict || form.noVoiceover ? "checked" : ""}`}
          onClick={() => {
            if (!form.strict) onChange({ noVoiceover: !form.noVoiceover });
          }}
        >
          <i />
        </button>
        <div className="vo-copy">
          <b>
            <Icon name={form.strict || form.noVoiceover ? "shield" : "zap"} size={15} /> Sans voix-off
          </b>
          <small>
            {form.strict
              ? "Forcée par la campagne stricte : aucun TTS ni voix-off IA n'est généré ou ajouté. Seul l'audio original du rush est gardé (ou la musique d'ambiance définie), et les sous-titres restent synchronisés sur l'audio source."
              : form.noVoiceover
                ? "Activé : aucun TTS ni voix-off IA n'est généré ou ajouté. Seul l'audio original du rush est gardé (ou la musique d'ambiance définie), et les sous-titres restent synchronisés sur l'audio source."
                : "Désactivé : la voix-off IA est autorisée. Elle lit l'accroche au début du clip (l'audio original est baissé le temps de la voix), quand la langue est prise en charge."}
          </small>
          <code>brief.json → "voiceover": {form.strict || form.noVoiceover ? "false" : "true"}</code>
        </div>
      </div>

      <div className="two-col">
        <label className="field">
          <span>CPM cible (€ pour 1 000 vues)</span>
          <input
            type="number"
            min={0}
            step="0.1"
            inputMode="decimal"
            value={form.cpm}
            onChange={(e) => onChange({ cpm: e.target.value })}
            placeholder="2.5"
          />
          <small className="field-hint">Sert de repère à l'analyse : priorité aux accroches qui retiennent et convertissent.</small>
        </label>
        <label className="field">
          <span>Géographie cible</span>
          <input value={form.geo} onChange={(e) => onChange({ geo: e.target.value })} placeholder="FR, BE, CH" />
          <small className="field-hint">Codes pays séparés par des virgules.</small>
        </label>
      </div>

      <div className="two-col">
        <label className="field">
          <span>Tags / hashtags imposés</span>
          <input value={form.tags} onChange={(e) => onChange({ tags: e.target.value })} placeholder="#clipping #business" />
          <small className="field-hint">Ajoutés en priorité dans les hashtags et la légende de chaque clip.</small>
        </label>
        <label className="field">
          <span>Logo</span>
          <input value={form.logo} onChange={(e) => onChange({ logo: e.target.value })} placeholder="raw/logo.png" />
          <small className="field-hint">Déposez le logo dans raw/ puis indiquez son nom (il reste dans le brief).</small>
        </label>
      </div>

      <div className="two-col">
        <label className="field">
          <span>Interdictions (une par ligne)</span>
          <textarea
            rows={3}
            value={form.forbidden}
            onChange={(e) => onChange({ forbidden: e.target.value })}
            placeholder={"promesse de gain facile\ncontenu médical\njeu d'argent"}
          />
          <small className="field-hint">Sujets et promesses interdits : l'analyse IA les évite et écarte les clips qui les mentionnent.</small>
        </label>
        <label className="field">
          <span>Comptes de diffusion (un par ligne)</span>
          <textarea
            rows={3}
            value={form.accounts}
            onChange={(e) => onChange({ accounts: e.target.value })}
            placeholder={"tiktok: @moncompte\ninstagram: @moncompte\nyoutube: @machaine"}
          />
        </label>
      </div>

      <div className="proof-grid">
        <label className="field">
          <span>Preuve J+3 — date attendue</span>
          <input type="date" value={form.proofDueDate} onChange={(e) => onChange({ proofDueDate: e.target.value })} />
          <small className="field-hint">Renseignée automatiquement à J+3 à la création.</small>
        </label>
        <label className="field">
          <span>Note preuve J+3</span>
          <input
            value={form.proofNote}
            onChange={(e) => onChange({ proofNote: e.target.value })}
            placeholder="Captures de statistiques à J+3, lien, remarques…"
          />
          <label className="check-line">
            <input type="checkbox" checked={form.proofDone} onChange={(e) => onChange({ proofDone: e.target.checked })} />
            Preuve fournie (capture déposée dans proofs/)
          </label>
        </label>
      </div>

      <h3 className="bf-sub">Rendu des clips</h3>
      <div className="two-col">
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
          <small className="field-hint">Remotion Motion 4K : habillage motion design sur mesure, rendu en 2160×3840 puis réduit en 1080×1920.</small>
        </label>
      </div>

      <div className="two-col">
        <label className="field">
          <span>Musique d'ambiance (fichier dans raw/)</span>
          <input
            list="campaign-audio-files"
            value={form.music}
            onChange={(e) => onChange({ music: e.target.value })}
            placeholder="ambiance.mp3 (vide = aucune)"
          />
          <datalist id="campaign-audio-files">
            {audioFiles.map((f) => (
              <option key={f} value={f} />
            ))}
          </datalist>
          <small className="field-hint">
            Mixée à faible volume sous l'audio original (boucle + fondu). Laissez vide pour garder uniquement le son du rush.
          </small>
        </label>
        <div className="field">
          <span>Options audio / montage</span>
          <label className="check-line">
            <input type="checkbox" checked={form.cutSilences} onChange={(e) => onChange({ cutSilences: e.target.checked })} />
            Couper les passages vides (silences ≥ 0,55 s et mots parasites)
          </label>
          <label className="check-line">
            <input type="checkbox" checked={form.sfx} onChange={(e) => onChange({ sfx: e.target.checked })} />
            Effets sonores (earshot, sinon Openverse)
          </label>
        </div>
      </div>
    </div>
  );
}
