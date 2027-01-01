import React, { useEffect, useRef, useState } from "react";
import { Check, Film, Loader2, Palette, RotateCcw, Settings2, Shuffle } from "lucide-react";
import type { Clip, ClipEditInput, ClipMontageOptions, EngineId, TypographyId } from "../shared/types";
import { OPUSCAR_CATEGORIES, OPUSCAR_STYLES, opuscarBySlug } from "../shared/opuscar";
import { api, ApiError } from "../lib/api";
import "./clip-workspace.css";

const ENGINES: { id: EngineId | "auto"; label: string }[] = [
  { id: "auto", label: "Auto (moteur du projet)" },
  { id: "hyperframes", label: "HyperFrames" },
  { id: "remotion", label: "Remotion" },
];

const TYPOS: { id: TypographyId | "auto"; label: string }[] = [
  { id: "auto", label: "Auto (variée selon le clip)" },
  { id: "display", label: "Display — Anton" },
  { id: "condensed", label: "Condensée — Bebas Neue" },
  { id: "sans", label: "Sans — Inter" },
  { id: "editorial", label: "Éditoriale — Playfair Display" },
  { id: "serif", label: "Serif — DM Serif Display" },
  { id: "script", label: "Manuscrite — Caveat" },
];

const ENERGIES: { id: "calm" | "standard" | "punchy"; label: string; hint: string }[] = [
  { id: "calm", label: "Calme", hint: "Zoom doux, coupes discrètes, textes plus petits." },
  { id: "standard", label: "Normale", hint: "Réglage par défaut." },
  { id: "punchy", label: "Punchy", hint: "Zoom marqué, punch-in fort sur les coupes, textes plus grands." },
];

const CAPTION_MODES: { id: "auto" | "on" | "off"; label: string }[] = [
  { id: "auto", label: "Auto" },
  { id: "on", label: "Oui" },
  { id: "off", label: "Non" },
];

/** Vignette vidéo d'un B-roll du projet : lecture au survol pour choisir en connaissance de cause. */
function BrollTile({
  name,
  url,
  active,
  order,
  disabled,
  eager,
  onToggle,
}: {
  name: string;
  url: string;
  active: boolean;
  order: number;
  disabled: boolean;
  eager: boolean;
  onToggle: () => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [broken, setBroken] = useState(false);
  // Chargement paresseux : seules les premières vignettes chargent leurs métadonnées, les autres
  // ne chargent la vidéo qu'au survol (une banque de projet peut contenir des dizaines de fichiers).
  const [armed, setArmed] = useState(eager);
  const arm = () => {
    if (!armed) setArmed(true);
    window.setTimeout(() => void ref.current?.play().catch(() => undefined), 80);
  };
  const stop = () => {
    const v = ref.current;
    if (!v) return;
    v.pause();
    try {
      v.currentTime = 0.1;
    } catch {
      // ignore
    }
  };
  return (
    <button
      type="button"
      className={`cme-broll${active ? " on" : ""}`}
      onClick={onToggle}
      disabled={disabled}
      aria-pressed={active}
      title={name}
      onMouseEnter={arm}
    >
      {broken || !armed ? (
        <span className="cme-broll-fallback">
          <Film size={22} />
        </span>
      ) : (
        <video
          ref={ref}
          src={`${url}#t=0.1`}
          muted
          playsInline
          preload="metadata"
          onMouseEnter={() => void ref.current?.play().catch(() => undefined)}
          onMouseLeave={stop}
          onError={() => setBroken(true)}
        />
      )}
      <span className="cme-broll-name">{name.replace(/\.[a-z0-9]+$/i, "")}</span>
      {active ? (
        <span className="cme-broll-order" aria-label={`Choix ${order}`}>
          {order}
        </span>
      ) : null}
    </button>
  );
}

/**
 * Éditeur de montage d'un clip : refaire le montage (moteur, énergie, sous-titres, typographie,
 * variante), choisir le B-roll avec aperçus du projet et l'habillage Lemo-Opuscar.
 * Chaque changement relance le rendu du clip.
 */
export default function ClipMontageEditor({
  clip,
  onUpdated,
  onNotify,
}: {
  clip: Clip;
  onUpdated: (clip: Clip) => void;
  onNotify?: (message: string, kind: "ok" | "err") => void;
}) {
  const [options, setOptions] = useState<ClipMontageOptions | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [picks, setPicks] = useState<string[]>([]);
  const edit = clip.edit || {};
  const rendering = clip.rerender?.status === "queued" || clip.rerender?.status === "running";
  const editPicksKey = (edit.brollPick || []).join("|");

  useEffect(() => {
    let dead = false;
    setLoading(true);
    api.clips
      .options(clip.id)
      .then((r) => {
        if (!dead) setOptions(r.options);
      })
      .catch(() => {
        if (!dead) setOptions(null);
      })
      .finally(() => {
        if (!dead) setLoading(false);
      });
    return () => {
      dead = true;
    };
  }, [clip.id]);

  useEffect(() => {
    setPicks(editPicksKey ? editPicksKey.split("|") : []);
  }, [clip.id, editPicksKey]);

  async function apply(edits: ClipEditInput, label: string) {
    if (busy || rendering) return;
    setBusy(label);
    try {
      const res = await api.clips.edit(clip.id, edits);
      onUpdated({ ...clip, ...res.clip });
      if (edits.brollPick === null || edits.broll === "original" || edits.reset) setPicks([]);
      onNotify?.(res.reply || "Nouveau montage lancé : le rendu du clip est relancé.", "ok");
    } catch (e) {
      onNotify?.(e instanceof ApiError ? e.message : "Relance du rendu impossible.", "err");
    } finally {
      setBusy("");
    }
  }

  function togglePick(name: string) {
    setPicks((cur) => {
      if (cur.includes(name)) return cur.filter((n) => n !== name);
      if (cur.length >= 3) return [...cur.slice(1), name];
      return [...cur, name];
    });
  }

  const brolls = options?.brolls || [];
  const activePick = (edit.brollPick || []).join("|");
  const pickChanged = picks.join("|") !== activePick;
  const daValue = edit.da || "auto";
  const suggested = options?.da.suggested || "";
  const daCurrent = edit.da === "none" ? "Aucun habillage Opuscar" : edit.da ? opuscarBySlug(edit.da)?.name || edit.da : "Auto";
  const daSuggested = suggested ? opuscarBySlug(suggested)?.name || suggested : "";
  const lookN = Math.trunc(Number(edit.lookShift) || 0);
  const locked = Boolean(busy) || rendering;
  const engineValue = edit.engine || "auto";
  const typoValue = edit.typography || "auto";
  const energyValue = edit.energy || "standard";
  const captionValue = edit.captions || "auto";
  const burned = options?.defaults?.burnedSubtitles ?? null;
  const energyHint = ENERGIES.find((e) => e.id === energyValue)?.hint || "";
  const engineDefault = options?.defaults?.engine || "hyperframes";
  const captionHint =
    captionValue === "off"
      ? "Sous-titres retirés de ce clip."
      : captionValue === "on"
        ? "Sous-titres ajoutés par le montage, même si la vidéo en a déjà."
        : burned === true
          ? "Sous-titres déjà présents dans la vidéo source : Auto ne les rajoute pas."
          : burned === false
            ? "Aucun sous-titre détecté dans la vidéo source : Auto les ajoute."
            : "Auto : les sous-titres sont retirés si la vidéo source en a déjà.";

  return (
    <div className="cme">
      <div className="cme-block">
        <div className="cme-head">
          <b>
            <Settings2 size={14} /> Refaire le montage
          </b>
          <small>Moteur, énergie, sous-titres et typographie : chaque changement relance le rendu du clip.</small>
        </div>
        <div className="cme-grid">
          <label className="cme-field">
            <span>Moteur de rendu</span>
            <select
              value={engineValue}
              onChange={(e) => void apply({ engine: e.target.value as EngineId | "auto" }, "engine")}
              disabled={locked}
              aria-label="Moteur de rendu"
            >
              {ENGINES.map((en) => (
                <option key={en.id} value={en.id}>
                  {en.id === "auto" ? `Auto (projet : ${engineDefault})` : en.label}
                </option>
              ))}
            </select>
          </label>
          <label className="cme-field">
            <span>Typographie</span>
            <select
              value={typoValue}
              onChange={(e) => void apply({ typography: e.target.value as TypographyId | "auto" }, "typo")}
              disabled={locked}
              aria-label="Typographie"
            >
              {TYPOS.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.id === "auto" && options?.defaults?.typography
                    ? `Auto (projet : ${TYPOS.find((x) => x.id === options.defaults.typography)?.label || options.defaults.typography})`
                    : t.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="cme-field cme-span">
          <span>Énergie du clip</span>
          <div className="cme-seg" role="group" aria-label="Énergie du clip">
            {ENERGIES.map((en) => (
              <button
                key={en.id}
                type="button"
                className={`cp-chip${energyValue === en.id ? " on" : ""}`}
                onClick={() => void apply({ energy: en.id }, "energy")}
                disabled={locked || (energyValue === en.id && (edit.energy || "standard") === en.id)}
                title={en.hint}
                aria-pressed={energyValue === en.id}
              >
                {en.label}
              </button>
            ))}
            {edit.energy ? (
              <button
                type="button"
                className="cp-chip"
                onClick={() => void apply({ energy: "auto" }, "energy")}
                disabled={locked}
              >
                Auto
              </button>
            ) : null}
          </div>
          <small className="cme-note">
            {energyHint}
            {busy === "energy" ? " Application…" : ""}
          </small>
        </div>

        <div className="cme-field cme-span">
          <span>Sous-titres</span>
          <div className="cme-seg" role="group" aria-label="Sous-titres">
            {CAPTION_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                className={`cp-chip${captionValue === m.id ? " on" : ""}`}
                onClick={() => void apply({ captions: m.id }, "captions")}
                disabled={locked || captionValue === m.id}
                aria-pressed={captionValue === m.id}
              >
                {m.label}
              </button>
            ))}
          </div>
          <small className="cme-note">{captionHint}</small>
        </div>

        <div className="cme-actions">
          <button
            type="button"
            className="cp-chip"
            onClick={() => void apply({ reset: true }, "reset")}
            disabled={locked || !clip.edit}
            title="Remet tous les réglages de montage d'origine et relance le rendu"
          >
            {busy === "reset" ? <Loader2 size={13} className="spin" /> : <RotateCcw size={13} />} Refaire le montage d'origine
          </button>
        </div>
      </div>

      <div className="cme-block">
        <div className="cme-head">
          <b>
            <Film size={14} /> B-rolls du projet
          </b>
          <small>Choisis l'image qui colle au clip (survole pour lire). Sans choix, Clipio garde le B-roll automatique.</small>
        </div>
        {loading ? (
          <p className="cme-note">
            <Loader2 size={14} className="spin" /> Chargement des B-rolls…
          </p>
        ) : brolls.length === 0 ? (
          <p className="cme-note">
            {options && !options.hasCampaign
              ? "Ce clip vient d'un lien : ajoute-le à un projet avec des vidéos pour choisir un B-roll."
              : "Aucune vidéo B-roll disponible dans ce projet. Ajoute des vidéos dans la médiathèque pour pouvoir en choisir une."}
          </p>
        ) : (
          <>
            <div className="cme-brolls">
              {brolls.map((b, bi) => {
                const order = picks.indexOf(b.name);
                return (
                  <BrollTile
                    key={b.name}
                    name={b.name}
                    url={b.url}
                    active={order >= 0}
                    order={order + 1}
                    disabled={locked}
                    eager={bi < 6}
                    onToggle={() => togglePick(b.name)}
                  />
                );
              })}
            </div>
            <div className="cme-actions">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void apply({ brollPick: picks }, "broll")}
                disabled={locked || !picks.length || !pickChanged}
              >
                {busy === "broll" ? <Loader2 size={14} className="spin" /> : <Check size={14} />} Utiliser{" "}
                {picks.length > 1 ? `ces ${picks.length} B-rolls` : "ce B-roll"}
              </button>
              <button
                type="button"
                className="cp-chip"
                onClick={() => void apply({ brollPick: null }, "broll")}
                disabled={locked || !(edit.brollPick || []).length}
              >
                B-roll auto
              </button>
              <button
                type="button"
                className="cp-chip"
                onClick={() => void apply({ broll: "off" }, "broll")}
                disabled={locked || edit.brollOff === true}
              >
                Sans B-roll
              </button>
            </div>
            <p className="cme-note">
              {edit.brollOff
                ? "B-rolls retirés pour ce clip."
                : (edit.brollPick || []).length
                  ? `B-roll actif : ${(edit.brollPick || []).join(", ")}`
                  : "B-roll automatique (selon les mots prononcés, ou rotation du pool du projet)."}
            </p>
          </>
        )}
      </div>

      <div className="cme-block">
        <div className="cme-head">
          <b>
            <Palette size={14} /> Habillage Opuscar
          </b>
          <small>Direction artistique de la banque Lemo-Opuscar (99 styles) : décor animé, cadres et étalonnage.</small>
        </div>
        <label className="cme-da">
          <select
            value={daValue}
            onChange={(e) => void apply({ da: e.target.value }, "da")}
            disabled={locked}
            aria-label="Habillage Opuscar"
          >
            <option value="auto">Auto{daSuggested ? ` — ${daSuggested}` : ""}</option>
            <option value="none">Aucun habillage Opuscar</option>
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
          {busy === "da" ? <Loader2 size={15} className="spin" /> : null}
        </label>
        <p className="cme-note">
          {edit.da ? `Choisi : ${daCurrent}.` : `Auto : ${daSuggested || "suggestion du projet"}.`} Le style s'applique en
          plus du titre et des sous-titres, avec son étalonnage.
        </p>
      </div>

      <div className="cme-block">
        <div className="cme-head">
          <b>
            <Shuffle size={14} /> Variante de montage
          </b>
          <small>Change le look, le décor et la typographie du clip sans toucher au texte.</small>
        </div>
        <div className="cme-actions">
          <button
            type="button"
            className="cp-chip"
            onClick={() => void apply({ lookShift: "next" }, "look")}
            disabled={locked}
          >
            {busy === "look" ? <Loader2 size={13} className="spin" /> : <Shuffle size={13} />} Variante suivante
            {lookN > 0 ? ` (n°${lookN + 1})` : ""}
          </button>
          {lookN > 0 ? (
            <button
              type="button"
              className="cp-chip"
              onClick={() => void apply({ lookShift: "original" }, "look")}
              disabled={locked}
            >
              Variante d'origine
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
