import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api, ApiError, uploadFileChunks } from "../lib/api";
import { Icon, Spinner, StyleSwatch, formatBytes, useToast } from "../lib/ui";
import { DURATIONS, ENGINES_META, PLATFORMS, STYLES, engineLabel, type EngineId, type PlatformId, type StatusInfo, type StyleId } from "../shared/types";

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

const COUNTS = [3, 5, 8, 10];
const VIDEO_EXT = /\.(mp4|mov|m4v|mkv|webm|avi|mpg|mpeg|ts|3gp)$/i;

export default function CreatePage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const toast = useToast();
  const fileInput = useRef<HTMLInputElement>(null);

  // Préremplissage depuis le tableau de bord (/studio/create?url=…&style=…&platform=…&captions=0).
  const qsStyle = searchParams.get("style");
  const qsPlatform = searchParams.get("platform");

  const [status, setStatus] = useState<StatusInfo | null>(null);
  const [sourceTab, setSourceTab] = useState<"url" | "upload">(searchParams.get("tab") === "upload" ? "upload" : "url");
  const [url, setUrl] = useState(() => searchParams.get("url") || "");
  const [file, setFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [title, setTitle] = useState("");
  const [platform, setPlatform] = useState<PlatformId>(() =>
    PLATFORMS.some((p) => p.id === qsPlatform) ? (qsPlatform as PlatformId) : "tiktok",
  );
  const [style, setStyle] = useState<StyleId>(() =>
    STYLES.some((s) => s.id === qsStyle) ? (qsStyle as StyleId) : "neon",
  );
  const [language, setLanguage] = useState("auto");
  const [clipCount, setClipCount] = useState(5);
  const [durId, setDurId] = useState("std");
  const [engine, setEngine] = useState<EngineId>("remotion");
  const [options, setOptions] = useState(() => ({
    captions: searchParams.get("captions") !== "0",
    hook: true,
    progress: true,
    watermark: true,
  }));
  const [submitting, setSubmitting] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [error, setError] = useState("");
  const [ytCookies, setYtCookies] = useState<{ has: boolean; updatedAt: number | null }>({ has: false, updatedAt: null });
  const [savingCookies, setSavingCookies] = useState(false);
  const ytCookieInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api.status().then(setStatus).catch(() => undefined);
    api.settings
      .get()
      .then((s) => setYtCookies({ has: s.hasYtCookies, updatedAt: s.ytCookiesUpdatedAt }))
      .catch(() => undefined);
  }, []);

  const maxUploadMb = status?.limits.maxUploadMb ?? 400;
  const maxSourceMin = status?.limits.maxSourceMin ?? 45;
  const dur = DURATIONS.find((d) => d.id === durId) || DURATIONS[1];
  const styleInfo = STYLES.find((s) => s.id === style) || STYLES[0];
  const platformInfo = PLATFORMS.find((p) => p.id === platform) || PLATFORMS[0];

  const sourceReady = sourceTab === "url" ? /^https?:\/\/\S+$/i.test(url.trim()) : !!file;
  const isYtUrl = /youtube\.com|youtu\.be/i.test(url);

  async function saveYtCookies(f: File | null) {
    if (!f || savingCookies) return;
    setSavingCookies(true);
    try {
      const text = await f.text();
      const s = await api.settings.put({ ytCookiesText: text });
      setYtCookies({ has: s.hasYtCookies, updatedAt: s.ytCookiesUpdatedAt });
      setError("");
      toast("Cookies YouTube enregistrés : les liens YouTube sont téléchargés dans le cloud.", "success");
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : "Impossible d'enregistrer les cookies YouTube.";
      setError(msg);
      toast(msg, "error");
    } finally {
      setSavingCookies(false);
      if (ytCookieInput.current) ytCookieInput.current.value = "";
    }
  }

  async function clearYtCookies() {
    if (savingCookies) return;
    setSavingCookies(true);
    try {
      const s = await api.settings.put({ clearYtCookies: true });
      setYtCookies({ has: s.hasYtCookies, updatedAt: s.ytCookiesUpdatedAt });
      toast("Cookies YouTube supprimés.", "success");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Suppression des cookies YouTube impossible.", "error");
    } finally {
      setSavingCookies(false);
    }
  }

  function pickFile(f: File | null) {
    setError("");
    if (!f) return;
    const looksVideo = f.type.startsWith("video/") || VIDEO_EXT.test(f.name);
    if (!looksVideo) {
      setError("Ce fichier ne semble pas être une vidéo. Formats acceptés : MP4, MOV, MKV, WEBM…");
      return;
    }
    if (f.size > maxUploadMb * 1024 * 1024) {
      setError(`Fichier trop lourd (${formatBytes(f.size)}). Maximum : ${maxUploadMb} Mo.`);
      return;
    }
    if (f.size < 1024) {
      setError("Ce fichier est vide ou trop petit.");
      return;
    }
    setFile(f);
    if (!title.trim()) setTitle(f.name.replace(/\.[a-z0-9]{2,5}$/i, "").replace(/[_-]+/g, " ").slice(0, 80));
  }

  async function submit() {
    if (submitting) return;
    setError("");
    if (sourceTab === "url" && !sourceReady) {
      setError("Collez un lien vidéo valide (YouTube, TikTok, Instagram ou lien .mp4).");
      return;
    }
    if (sourceTab === "upload" && !file) {
      setError("Choisissez d'abord un fichier vidéo à importer.");
      return;
    }
    setSubmitting(true);
    setUploadPct(0);
    let createdId = "";
    try {
      const res = await api.projects.create({
        title: title.trim() || undefined,
        sourceType: sourceTab,
        sourceUrl: sourceTab === "url" ? url.trim() : undefined,
        fileName: file?.name,
        fileSize: file?.size,
        platform,
        style,
        language,
        clipCount,
        minDur: dur.min,
        maxDur: dur.max,
        engine,
        options,
      });
      const id = res.project.id;
      createdId = id;
      if (sourceTab === "upload" && file && res.upload) {
        await uploadFileChunks(id, file, res.upload.chunkSize, res.upload.chunks, setUploadPct);
        await api.projects.completeUpload(id);
        toast("Vidéo envoyée ! Le moteur de rendu prend le relais.", "success");
      } else {
        toast("Projet créé ! Le moteur de rendu prend le relais.", "success");
      }
      navigate(`/studio/projects/${id}`);
    } catch (e) {
      // Import interrompu : on supprime le projet orphelin pour ne pas bloquer la file.
      if (createdId) await api.projects.remove(createdId).catch(() => undefined);
      setError(e instanceof ApiError ? e.message : "Impossible de lancer le projet. Réessayez.");
      setSubmitting(false);
      setUploadPct(0);
    }
  }

  const summaryRows = useMemo(
    () => [
      { k: "Source", v: sourceTab === "url" ? (url.trim() ? "Lien vidéo" : "—") : file ? file.name : "—" },
      { k: "Plateforme", v: platformInfo.label },
      { k: "Style", v: styleInfo.name },
      { k: "Clips", v: `${clipCount} clips` },
      { k: "Durée", v: dur.label },
      { k: "Moteur", v: engineLabel(engine) },
      { k: "Langue", v: LANGUAGES.find((l) => l.id === language)?.label || language },
    ],
    [sourceTab, url, file, platformInfo.label, styleInfo.name, clipCount, dur.label, engine, language],
  );

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="kicker">Studio · Nouveau projet</span>
          <h1 className="page-title">Créer des clips</h1>
          <p className="page-sub">
            Un lien ou un fichier, quelques réglages, et le moteur de rendu transforme votre longue vidéo en clips courts
            prêts à publier.
          </p>
        </div>
      </div>

      <div className="create-grid">
        <div className="create-main">
          {/* 1. Source */}
          <section className="card card-pad">
            <div className="card-head">
              <span className="step-badge">1</span>
              <div>
                <h2>Votre vidéo source</h2>
                <p>Collez un lien ou importez un fichier. Maximum {maxSourceMin} min de vidéo.</p>
              </div>
            </div>

            <div className="source-tabs seg">
              <button
                type="button"
                className={`seg-btn ${sourceTab === "url" ? "active" : ""}`}
                onClick={() => setSourceTab("url")}
              >
                <Icon name="link" size={16} /> Lien vidéo
              </button>
              <button
                type="button"
                className={`seg-btn ${sourceTab === "upload" ? "active" : ""}`}
                onClick={() => setSourceTab("upload")}
              >
                <Icon name="upload" size={16} /> Importer un fichier
              </button>
            </div>

            {sourceTab === "url" ? (
              <>
                <div className="field">
                  <div className="input-icon">
                    <Icon name="globe" size={18} />
                    <input
                      type="url"
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      placeholder="https://www.youtube.com/watch?v=…  •  https://…/video.mp4"
                      spellCheck={false}
                      autoComplete="off"
                    />
                  </div>
                  <small className="field-hint">
                    Liens YouTube, TikTok, Instagram, X, Vimeo, Twitch… et liens directs .mp4. Le téléchargement et le
                    rendu se font dans le cloud : si un réseau protège son accès, importez le fichier vidéo ci-contre.
                  </small>
                </div>
                {isYtUrl && (
                  <div className={`alert ${ytCookies.has ? "alert-ok" : "alert-info"}`} style={{ flexDirection: "column", gap: 8 }}>
                    <input
                      ref={ytCookieInput}
                      type="file"
                      accept=".txt,text/plain"
                      className="sr-input"
                      onChange={(e) => void saveYtCookies(e.target.files?.[0] || null)}
                    />
                    {ytCookies.has ? (
                      <>
                        <b>
                          Cookies YouTube actifs
                          {ytCookies.updatedAt ? ` (mis à jour le ${new Date(ytCookies.updatedAt).toLocaleDateString("fr-FR")})` : ""}
                        </b>
                        <p>
                          Les liens YouTube sont téléchargés dans le cloud avec vos cookies. S'ils expirent (erreur YouTube),
                          rechargez un nouveau fichier cookies.txt.
                        </p>
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={savingCookies}
                            onClick={() => ytCookieInput.current?.click()}
                          >
                            {savingCookies ? "Enregistrement…" : "Mettre à jour"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            disabled={savingCookies}
                            onClick={() => void clearYtCookies()}
                          >
                            Supprimer
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <b>YouTube demande des cookies dans le cloud</b>
                        <p>
                          YouTube bloque les téléchargements depuis les serveurs cloud. Exportez vos cookies YouTube au format
                          Netscape (<code>cookies.txt</code>, extension « Get cookies.txt LOCALLY »), puis chargez le fichier
                          ici : il servira pour tous vos liens YouTube. Sinon, importez directement votre fichier MP4.
                        </p>
                        <div>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={savingCookies}
                            onClick={() => ytCookieInput.current?.click()}
                          >
                            {savingCookies ? "Enregistrement…" : "Charger cookies.txt"}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </>
            ) : (
              <>
                <input
                  ref={fileInput}
                  type="file"
                  accept="video/*,.mkv,.mov,.m4v,.webm"
                  className="sr-input"
                  onChange={(e) => pickFile(e.target.files?.[0] || null)}
                />
                <div
                  className={`dropzone ${dragOver ? "over" : ""} ${file ? "has-file" : ""}`}
                  onClick={() => fileInput.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOver(false);
                    pickFile(e.dataTransfer.files?.[0] || null);
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => e.key === "Enter" && fileInput.current?.click()}
                >
                  {file ? (
                    <>
                      <span className="dropzone-icon ok">
                        <Icon name="film" size={24} />
                      </span>
                      <div className="dropzone-file">
                        <b>{file.name}</b>
                        <span>
                          {formatBytes(file.size)} · {Math.ceil(file.size / ((status?.limits.chunkMb ?? 4) * 1048576))} morceaux à envoyer
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-ghost btn-xs"
                        onClick={(e) => {
                          e.stopPropagation();
                          setFile(null);
                          if (fileInput.current) fileInput.current.value = "";
                        }}
                      >
                        Changer
                      </button>
                    </>
                  ) : (
                    <>
                      <span className="dropzone-icon">
                        <Icon name="upload" size={24} />
                      </span>
                      <div className="dropzone-file">
                        <b>Glissez votre vidéo ici ou cliquez pour choisir</b>
                        <span>MP4, MOV, MKV, WEBM · jusqu'à {maxUploadMb} Mo</span>
                      </div>
                    </>
                  )}
                </div>
              </>
            )}
          </section>

          {/* 2. Réglages */}
          <section className="card card-pad">
            <div className="card-head">
              <span className="step-badge">2</span>
              <div>
                <h2>Format des clips</h2>
                <p>Choisissez où publier, combien de clips produire et leur durée.</p>
              </div>
            </div>

            <label className="field">
              <span>Nom du projet (optionnel)</span>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ex. : Interview de Julie — épisode 42"
                maxLength={110}
              />
            </label>

            <div className="field">
              <span>Plateforme cible</span>
              <div className="platform-grid">
                {PLATFORMS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`platform-card ${platform === p.id ? "active" : ""}`}
                    onClick={() => setPlatform(p.id)}
                  >
                    <span className={`platform-dot pd-${p.id}`} />
                    <b>{p.label}</b>
                    <small>{p.hint}</small>
                  </button>
                ))}
              </div>
            </div>

            <div className="two-col">
              <div className="field">
                <span>Nombre de clips</span>
                <div className="count-grid">
                  {COUNTS.map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={`count-btn ${clipCount === n ? "active" : ""}`}
                      onClick={() => setClipCount(n)}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>
              <div className="field">
                <span>Durée cible des clips</span>
                <div className="count-grid dur-grid">
                  {DURATIONS.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      className={`count-btn dur-btn ${durId === d.id ? "active" : ""}`}
                      onClick={() => setDurId(d.id)}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* 3. Style */}
          <section className="card card-pad">
            <div className="card-head">
              <span className="step-badge">3</span>
              <div>
                <h2>Style visuel</h2>
                <p>L'habillage appliqué à tous les clips du projet : couleurs, titres, sous-titres.</p>
              </div>
            </div>
            <div className="style-grid">
              {STYLES.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={`style-opt ${style === s.id ? "active" : ""}`}
                  onClick={() => setStyle(s.id)}
                  style={{ borderColor: style === s.id ? "var(--lime)" : undefined }}
                >
                  <span className="style-opt-preview" style={{ background: s.bg, color: s.ink }}>
                    <i className="sop-bar" style={{ background: s.accent }} />
                    <b style={{ color: s.ink }}>{s.preview.split(" ")[0]}</b>
                    <em style={{ background: s.accent, color: s.onAccent }}>
                      {s.preview.split(" ").slice(1).join(" ")}
                    </em>
                    <span className="sop-cap">sous-titres mot-à-mot</span>
                  </span>
                  <span className="style-opt-body">
                    <span className="style-opt-name">
                      <b>{s.name}</b>
                      {style === s.id && <Icon name="check" size={15} />}
                    </span>
                    <small>{s.description}</small>
                  </span>
                </button>
              ))}
            </div>
          </section>

          {/* 4. Options avancées */}
          <section className="card card-pad">
            <div className="card-head">
              <span className="step-badge">4</span>
              <div>
                <h2>Langue, moteur et habillage</h2>
                <p>Réglages fins pour ce projet.</p>
              </div>
            </div>

            <div className="two-col">
              <label className="field">
                <span>Langue des sous-titres</span>
                <select value={language} onChange={(e) => setLanguage(e.target.value)}>
                  {LANGUAGES.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.label}
                    </option>
                  ))}
                </select>
                <small className="field-hint">« Automatique » laisse Whisper détecter la langue parlée.</small>
              </label>
              <div className="field">
                <span>Moteur de rendu</span>
                <div className="engine-opts">
                  {ENGINES_META.map((e) => (
                    <button
                      key={e.id}
                      type="button"
                      className={`engine-opt ${engine === e.id ? "active" : ""}`}
                      onClick={() => setEngine(e.id)}
                    >
                      <b>{e.name}</b>
                      <small>{e.desc}</small>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="toggle-list">
              {(
                [
                  { key: "captions", label: "Sous-titres mot-à-mot", desc: "Grands sous-titres synchronisés avec surlignage du mot prononcé." },
                  { key: "hook", label: "Titre d'accroche", desc: "Le hook généré par l'IA s'affiche en haut du clip." },
                  { key: "progress", label: "Barre de progression", desc: "Fine barre animée en bas pour retenir le spectateur." },
                  { key: "watermark", label: "Signature CLIP & GO", desc: "Petit filigrane de marque en haut du clip." },
                ] as const
              ).map((o) => (
                <label key={o.key} className="toggle-row">
                  <div>
                    <b>{o.label}</b>
                    <small>{o.desc}</small>
                  </div>
                  <input
                    type="checkbox"
                    className="switch"
                    checked={options[o.key]}
                    onChange={(e) => setOptions((prev) => ({ ...prev, [o.key]: e.target.checked }))}
                  />
                </label>
              ))}
            </div>
          </section>
        </div>

        {/* Résumé */}
        <aside className="create-side">
          <div className="card card-pad summary-card">
            <span className="kicker">Récapitulatif</span>
            <h2 className="summary-title">Votre projet</h2>
            <div className="summary-style">
              <StyleSwatch styleId={style} size={46} />
              <div>
                <b>{styleInfo.name}</b>
                <span>{platformInfo.label} · 1080×1920</span>
              </div>
            </div>
            <dl className="summary-list">
              {summaryRows.map((r) => (
                <div key={r.k} className="summary-row">
                  <dt>{r.k}</dt>
                  <dd>{r.v}</dd>
                </div>
              ))}
            </dl>

            {error && (
              <div className="alert alert-err">
                <Icon name="alert" size={16} /> <span>{error}</span>
              </div>
            )}

            {submitting && uploadPct > 0 && uploadPct < 100 && (
              <div className="upload-progress">
                <div className="progress">
                  <i style={{ width: `${uploadPct}%` }} />
                </div>
                <span>Envoi de la vidéo… {uploadPct} %</span>
              </div>
            )}

            <button className="btn btn-primary btn-lg btn-block" onClick={submit} disabled={submitting || !sourceReady}>
              {submitting ? <Spinner size={18} /> : <Icon name="zap" size={18} />}
              {submitting ? (uploadPct > 0 ? `Envoi ${uploadPct} %` : "Création…") : "Lancer le clipping"}
            </button>
            <p className="summary-note">
              <Icon name="clock" size={14} /> Rendu 100 % cloud (GitHub Actions) : compter 2 à 4 min de démarrage, puis
              environ 2 à 3 min par clip en Remotion Motion 4K, 1 à 2 min avec HyperFrames ou FFmpeg.
            </p>
            <div className="summary-trust">
              <span><Icon name="shield" size={13} /> Rendu dans le cloud (GitHub Actions)</span>
              <span><Icon name="sparkles" size={13} /> Whisper + analyse</span>
              <span><Icon name="layers" size={13} /> Remotion 4K</span>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
