import React, { useEffect, useMemo, useRef, useState } from "react";
import type { CampaignBrief, CampaignFile } from "../shared/types";
import {
  MEDIA_CATEGORIES,
  categorizeCampaignFiles,
  categorizeFile,
  driveDownloadUrl,
  driveFileId,
  driveThumbnailUrl,
  driveViewUrl,
  isDocLike,
  isImageLike,
  mediaCategoryLabel,
  type MediaCategoryId,
} from "../shared/mediaLibrary";
import { classifyImageText, ocrExcerpt, shouldInspectImageName } from "../shared/imageInspect";
import { recognizeImageText } from "../lib/ocr";
import { Icon, Spinner, formatBytes } from "../lib/ui";

const PAGE_SIZE = 24;

function fileKindLabel(file: CampaignFile): string {
  if (isImageLike(file.name) || file.kind === "image") return "Image";
  if (file.kind === "video") return "Vidéo";
  if (file.kind === "audio") return "Audio";
  if (file.kind === "file") return isDocLike(file.name) ? "Document" : "Fichier";
  return "Fichier";
}

export interface MediaLibraryProps {
  files: CampaignFile[];
  brief?: CampaignBrief | null;
  busy?: string | null;
  genActive: boolean;
  logoName: string;
  fileUrl: (file: CampaignFile) => string;
  onRemove: (file: CampaignFile) => void | Promise<void>;
  onDefineLogo: (file: CampaignFile) => void | Promise<void>;
  onClearLogo: () => void | Promise<void>;
  onReadBriefs: () => void | Promise<void>;
  onSetCategory: (file: CampaignFile, category: MediaCategoryId | null) => void | Promise<void>;
  favorites?: string[];
  onToggleFavorite?: (file: CampaignFile) => void | Promise<void>;
}

/** Médiathèque du projet : une catégorie par onglet, 24 fichiers affichés à la fois, aperçu au clic. */
export default function MediaLibrary({
  files,
  brief,
  busy,
  genActive,
  logoName,
  fileUrl,
  onRemove,
  onDefineLogo,
  onClearLogo,
  onReadBriefs,
  onSetCategory,
  favorites = [],
  onToggleFavorite,
}: MediaLibraryProps) {
  const { categories, counts, total } = useMemo(() => categorizeCampaignFiles(files, brief), [files, brief]);
  const favSet = useMemo(() => new Set((favorites || []).map(String)), [favorites]);
  const [active, setActive] = useState<MediaCategoryId>("talks");
  const [favOnly, setFavOnly] = useState(false);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [preview, setPreview] = useState<CampaignFile | null>(null);
  const [broken, setBroken] = useState<Record<string, boolean>>({});
  const [ocrNote, setOcrNote] = useState("");
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrTexts, setOcrTexts] = useState<Record<string, string>>({});
  const [previewOcrBusy, setPreviewOcrBusy] = useState(false);
  const inspectedRef = useRef<Set<string>>(new Set());
  const inspectingRef = useRef<Set<string>>(new Set());
  const ocrRunsRef = useRef(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const initialized = useRef(false);

  useEffect(() => {
    // Ouvre d'abord une catégorie non vide, une seule fois : les onglets vides restent consultables.
    if (initialized.current || total === 0) return;
    initialized.current = true;
    if (counts[active] === 0) {
      const first = MEDIA_CATEGORIES.find((c) => counts[c.id] > 0);
      if (first) setActive(first.id);
    }
  }, [counts, active, total]);

  useEffect(() => {
    setLimit(PAGE_SIZE);
  }, [active, query, favOnly]);

  useEffect(() => {
    if (!preview) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setPreview(null);
        return;
      }
      if (e.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusables = Array.from(
        dialog.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], select:not([disabled]), [tabindex]:not([tabindex="-1"])'),
      ).filter((el) => el.offsetParent !== null);
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const current = document.activeElement;
      if (e.shiftKey && (current === first || !dialog.contains(current))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (current === last || !dialog.contains(current))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
      previous?.focus?.({ preventScroll: true });
    };
  }, [preview]);

  const ocrUrlFor = (file: CampaignFile): string => {
    const raw =
      file.storage === "drive"
        ? `/api/campaigns/${encodeURIComponent(file.campaignId)}/files/${encodeURIComponent(file.id)}/ocr-image`
        : fileUrl(file);
    return typeof window === "undefined" ? raw : new URL(raw, window.location.origin).href;
  };

  async function readImageText(file: CampaignFile): Promise<string | null> {
    try {
      const text = await recognizeImageText(ocrUrlFor(file));
      setOcrTexts((prev) => ({ ...prev, [file.id]: text }));
      return text;
    } catch {
      return null;
    }
  }

  // Images aux noms génériques (uuid Drive) encore rangées dans Photos : l'OCR lit leur contenu
  // et celles qui sont des captures ou des notes écrites passent automatiquement dans Consignes.
  useEffect(() => {
    const todo = files
      .filter(
        (f) =>
          f.status === "ready" &&
          (f.kind === "image" || isImageLike(f.name)) &&
          f.folder === "refs" &&
          shouldInspectImageName({ name: f.name, kind: f.kind }) &&
          !inspectedRef.current.has(f.id) &&
          !inspectingRef.current.has(f.id) &&
          categorizeFile(f, brief) === "photos",
      )
      .slice(0, 12);
    if (!todo.length) {
      if (ocrRunsRef.current === 0) {
        setOcrBusy(false);
        setOcrNote("");
      }
      return;
    }
    let cancelled = false;
    ocrRunsRef.current += 1;
    void (async () => {
      setOcrBusy(true);
      for (let i = 0; i < todo.length; i++) {
        if (cancelled) break;
        const f = todo[i];
        inspectingRef.current.add(f.id);
        try {
          setOcrNote(`Lecture OCR ${i + 1}/${todo.length} : ${f.name.slice(0, 14)}…`);
          const text = await readImageText(f);
          // Un échec OCR (null) n'est pas marqué : l'image sera retentée au prochain chargement.
          if (text !== null) {
            inspectedRef.current.add(f.id);
            if (text && classifyImageText(text) === "consignes") {
              await onSetCategory(f, "consignes");
            }
          }
        } finally {
          inspectingRef.current.delete(f.id);
        }
      }
      ocrRunsRef.current = Math.max(0, ocrRunsRef.current - 1);
      if (!cancelled && ocrRunsRef.current === 0) {
        setOcrNote("");
        setOcrBusy(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files, brief]);

  const defaultDef = MEDIA_CATEGORIES.find((c) => c.id === active) || MEDIA_CATEGORIES[0];
  const def = favOnly
    ? {
        ...defaultDef,
        id: "favorites" as const,
        label: "Favoris",
        hint: "Vos médias étoilés, toutes catégories confondues. Cliquez sur l'étoile pour retirer un favori.",
        icon: "star",
        empty: "Aucun favori pour l'instant. Cliquez sur l'étoile d'un média pour le retrouver ici.",
      }
    : defaultDef;
  const favFiles = files.filter((f) => favSet.has(f.name));
  const list = favOnly ? favFiles : categories[defaultDef.id] || [];
  const q = query.trim().toLowerCase();
  const filtered = q ? list.filter((f) => f.name.toLowerCase().includes(q)) : list;
  const visible = filtered.slice(0, limit);
  const hasDocs = categories.consignes.some((f) => isDocLike(f.name));

  function thumbFor(file: CampaignFile): string {
    if (broken[file.id]) return "";
    const isVisual = isImageLike(file.name) || file.kind === "image" || file.kind === "video";
    if (!isVisual) return "";
    const drive = driveThumbnailUrl(file, 480);
    if (drive) return drive;
    if (isImageLike(file.name) || file.kind === "image") return fileUrl(file);
    return "";
  }

  const previewThumb = preview ? thumbFor(preview) : "";
  const previewIsVisual = preview ? isImageLike(preview.name) || preview.kind === "image" || preview.kind === "video" : false;
  const previewLogo = preview ? preview.name === logoName : false;
  const previewManual = preview ? brief?.fileCategories?.[preview.name] || "" : "";
  const previewAuto = preview
    ? categorizeFile(preview, { ...(brief || {}), fileCategories: undefined } as CampaignBrief)
    : "other";
  const previewIsImage = preview ? preview.kind === "image" || isImageLike(preview.name) : false;
  const previewOcrText = preview ? ocrTexts[preview.id] || "" : "";
  const previewOcrSaysConsignes = Boolean(previewOcrText && classifyImageText(previewOcrText) === "consignes");

  return (
    <section className="ax-media" aria-label="Médiathèque du projet">
      <div className="ax-media-head">
        <div>
          <h2 className="ax-section-title">
            <span className="ax-section-ico">
              <Icon name="folderOpen" size={19} />
            </span>
            Médiathèque
          </h2>
          <p className="ax-section-sub">
            {total} fichier{total > 1 ? "s" : ""} rangé{total > 1 ? "s" : ""} par catégorie. Le classement utilise le rôle
            Drive, le type, le nom et le texte lu par OCR sur les images aux noms génériques : une capture ou une note
            écrite rejoint « Consignes ». Chaque fichier s'ouvre et se télécharge.
          </p>
        </div>
        <span className="ax-count-chip">{total} fichier{total > 1 ? "s" : ""}</span>
      </div>

      <div className="ax-media-tabs" role="group" aria-label="Catégories de fichiers">
        {MEDIA_CATEGORIES.map((c) => (
          <button
            key={c.id}
            type="button"
            className={`ax-media-tab ${active === c.id ? "is-active" : ""}`}
            aria-pressed={!favOnly && active === c.id}
            onClick={() => {
              setFavOnly(false);
              setActive(c.id);
            }}
          >
            <Icon name={c.icon} size={15} />
            <span>{c.label}</span>
            <b>{counts[c.id]}</b>
          </button>
        ))}
        <button
          type="button"
          className={`ax-media-tab ax-media-tab-fav ${favOnly ? "is-active" : ""}`}
          aria-pressed={favOnly}
          onClick={() => setFavOnly(true)}
        >
          <Icon name="star" size={15} />
          <span>Favoris</span>
          <b>{favFiles.length}</b>
        </button>
      </div>

      <div className="ax-media-bar">
        <p className="ax-media-hint">
          <Icon name={def.icon} size={15} /> <span>{def.hint}</span>
        </p>
        <div className="ax-media-tools">
          <div className="ax-search ax-search-sm">
            <Icon name="search" size={15} />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Chercher dans « ${def.label} »`}
              aria-label={`Chercher dans ${def.label}`}
            />
          </div>
          {ocrNote ? (
            <span className="ax-ocr-note" role="status">
              <Spinner size={13} /> {ocrNote}
            </span>
          ) : null}
          {!favOnly && def.id === "consignes" && hasDocs ? (
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => void onReadBriefs()}
              disabled={genActive || Boolean(busy)}
              title="Lire le texte des briefs déjà déposés pour l'analyse"
            >
              {busy === "briefs" ? <Spinner size={13} /> : <Icon name="note" size={14} />} Lire les briefs
            </button>
          ) : null}
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="ax-media-empty">
          <Icon name={def.icon} size={26} />
          <p>{q ? "Aucun fichier ne correspond à cette recherche." : def.empty}</p>
        </div>
      ) : (
        <ul className="ax-media-grid">
          {visible.map((f) => {
            const thumb = thumbFor(f);
            const isLogo = f.name === logoName;
            const isFav = favSet.has(f.name);
            return (
              <li key={f.id} className="ax-media-card">
                {onToggleFavorite ? (
                  <button
                    type="button"
                    className={`ax-media-fav ${isFav ? "is-on" : ""}`}
                    aria-pressed={isFav}
                    aria-label={isFav ? `Retirer ${f.name} des favoris` : `Ajouter ${f.name} aux favoris`}
                    title={isFav ? "Retirer des favoris" : "Ajouter aux favoris"}
                    onClick={() => void onToggleFavorite(f)}
                  >
                    <Icon name="star" size={17} />
                  </button>
                ) : null}
                <button
                  type="button"
                  className="ax-media-open"
                  onClick={() => setPreview(f)}
                  aria-label={`Aperçu de ${f.name}`}
                >
                  <span className={`ax-media-thumb ax-media-thumb-${f.kind}`}>
                    {thumb ? (
                      <img
                        src={thumb}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        onError={() => setBroken((prev) => ({ ...prev, [f.id]: true }))}
                      />
                    ) : (
                      <Icon
                        name={
                          f.kind === "video"
                            ? "film"
                            : f.kind === "audio"
                              ? "music"
                              : isImageLike(f.name) || f.kind === "image"
                                ? "image"
                                : isDocLike(f.name)
                                  ? "note"
                                  : "file"
                        }
                        size={26}
                      />
                    )}
                    <span className="ax-media-kind">{fileKindLabel(f)}</span>
                    {f.kind === "video" || f.kind === "audio" ? (
                      <span className="ax-media-play" aria-hidden="true">
                        <Icon name={f.kind === "video" ? "play" : "volume"} size={14} />
                      </span>
                    ) : null}
                    {isLogo ? <span className="ax-media-logo">Logo</span> : null}
                  </span>
                  <span className="ax-media-name" title={f.name}>
                    {f.name}
                  </span>
                  <span className="ax-media-meta">
                    {formatBytes(f.size)} · {f.storage === "drive" ? "Drive" : "Studio privé"}
                    {ocrTexts[f.id] && classifyImageText(ocrTexts[f.id]) === "consignes" ? " · texte de consigne lu" : ""}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {filtered.length > visible.length ? (
        <div className="ax-media-more">
          <button type="button" className="btn btn-soft" onClick={() => setLimit((n) => n + PAGE_SIZE)}>
            <Icon name="grid" size={15} /> Afficher {Math.min(PAGE_SIZE, filtered.length - visible.length)} fichiers de plus
          </button>
          <span>
            {visible.length} sur {filtered.length} affiché{visible.length > 1 ? "s" : ""}. Les fichiers restants restent
            accessibles par la recherche ou le bouton.
          </span>
        </div>
      ) : null}

      {preview ? (
        <div className="ax-modal-layer">
          <button
            type="button"
            className="ax-modal-backdrop"
            aria-label="Fermer l'aperçu"
            onClick={() => setPreview(null)}
          />
          <div
            ref={dialogRef}
            className="ax-media-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ax-media-modal-title"
          >
            <button
              ref={closeRef}
              type="button"
              className="ax-modal-close"
              aria-label="Fermer l'aperçu"
              onClick={() => setPreview(null)}
            >
              <Icon name="x" size={18} />
            </button>

            <div className={`ax-media-preview ${preview.kind === "audio" ? "is-audio" : previewIsVisual ? "" : "is-doc"}`}>
              {preview.kind === "audio" ? (
                <div className="ax-media-audio">
                  {preview.storage === "drive" && driveFileId(preview) ? (
                    <iframe
                      className="ax-media-drive-frame"
                      title={`Lecteur Drive : ${preview.name}`}
                      src={`https://drive.google.com/file/d/${encodeURIComponent(driveFileId(preview))}/preview`}
                      allow="autoplay"
                      loading="lazy"
                    />
                  ) : (
                    <>
                      <span className="ax-media-preview-ico">
                        <Icon name="music" size={38} />
                      </span>
                      <audio controls preload="metadata" src={fileUrl(preview)}>
                        Votre navigateur ne peut pas lire cet audio.
                      </audio>
                    </>
                  )}
                  <small>
                    {preview.storage === "drive"
                      ? "Lecteur Google Drive intégré. Utilisez « Ouvrir le fichier » si le lecteur ne charge pas."
                      : "Lecture directe depuis le studio."}
                  </small>
                </div>
              ) : previewIsVisual && previewThumb ? (
                <img src={previewThumb} alt={preview.name} />
              ) : previewIsVisual && preview.storage !== "drive" && preview.kind === "video" ? (
                <video controls src={fileUrl(preview)} />
              ) : (
                <span className="ax-media-preview-ico">
                  <Icon
                    name={
                      isImageLike(preview.name) || preview.kind === "image"
                        ? "image"
                        : isDocLike(preview.name)
                          ? "note"
                          : "file"
                    }
                    size={44}
                  />
                </span>
              )}
            </div>

            <div className="ax-media-modal-body">
              <h3 id="ax-media-modal-title" className="ax-media-modal-name">
                {preview.name}
              </h3>
              <p className="ax-media-modal-meta">
                {fileKindLabel(preview)} · {formatBytes(preview.size)} ·{" "}
                {preview.storage === "drive" ? "Google Drive (lien sans copie)" : "Stockage privé du studio"} ·{" "}
                {previewManual ? mediaCategoryLabel(previewManual) : `Automatique : ${mediaCategoryLabel(previewAuto)}`}
              </p>

              {previewIsVisual && preview.storage === "drive" ? (
                <p className="ax-media-note">
                  L'aperçu est la vignette du fichier. Le fichier d'origine (photo HEIC, vidéo 4K) s'ouvre dans Drive ou
                  se télécharge avec les boutons ci-dessous.
                </p>
              ) : null}

              {previewIsImage ? (
                <div className="ax-media-ocr">
                  <div className="ax-media-ocr-head">
                    <b>Texte de l'image (OCR)</b>
                    <button
                      type="button"
                      className="btn btn-soft btn-sm"
                      onClick={async () => {
                        if (!preview || previewOcrBusy) return;
                        setPreviewOcrBusy(true);
                        const text = await readImageText(preview);
                        setPreviewOcrBusy(false);
                        if (text && classifyImageText(text) === "consignes" && previewAuto !== "consignes") {
                          void onSetCategory(preview, "consignes");
                        }
                      }}
                      disabled={previewOcrBusy || ocrBusy}
                    >
                      {previewOcrBusy ? <Spinner size={13} /> : <Icon name="note" size={14} />}{" "}
                      {previewOcrText ? "Relire l'image" : "Lire le texte"}
                    </button>
                  </div>
                  {previewOcrText ? (
                    <>
                      <p className="ax-media-ocr-text">{ocrExcerpt(previewOcrText, 460)}</p>
                      <small>
                        {previewOcrSaysConsignes
                          ? "Contenu de consigne ou de note détecté : l'image est classée dans Consignes."
                          : "Pas assez de texte utile pour une consigne : l'image reste une photo."}
                      </small>
                    </>
                  ) : (
                    <small>
                      Lecture locale dans le navigateur (français + anglais). Aucune image n'est envoyée à un service externe.
                    </small>
                  )}
                </div>
              ) : null}

              <div className="ax-media-actions">
                {onToggleFavorite ? (
                  <button
                    type="button"
                    className={`btn ${favSet.has(preview.name) ? "btn-primary" : "btn-soft"}`}
                    aria-pressed={favSet.has(preview.name)}
                    onClick={() => void onToggleFavorite(preview)}
                  >
                    <Icon name="star" size={15} /> {favSet.has(preview.name) ? "Favori · retirer" : "Ajouter aux favoris"}
                  </button>
                ) : null}
                <a className="btn btn-primary" href={fileUrl(preview)} target="_blank" rel="noreferrer">
                  <Icon name="external" size={15} /> Ouvrir le fichier
                </a>
                {preview.storage === "drive" && driveViewUrl(preview) ? (
                  <a className="btn btn-soft" href={driveViewUrl(preview)} target="_blank" rel="noreferrer">
                    <Icon name="play" size={14} /> Voir dans Drive
                  </a>
                ) : null}
                <a
                  className="btn btn-soft"
                  href={preview.storage === "drive" ? driveDownloadUrl(preview) : fileUrl(preview)}
                  download={preview.storage === "drive" ? undefined : preview.name}
                  target="_blank"
                  rel="noreferrer"
                >
                  <Icon name="download" size={15} /> Télécharger
                </a>
                {(preview.kind === "image" || isImageLike(preview.name)) && preview.folder === "raw" ? (
                  previewLogo ? (
                    <button
                      type="button"
                      className="btn btn-soft"
                      onClick={() => void onClearLogo()}
                      disabled={genActive || busy === "logo-clear"}
                    >
                      <Icon name="check" size={15} /> Logo actuel · retirer
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-soft"
                      onClick={() => void onDefineLogo(preview)}
                      disabled={genActive || Boolean(busy)}
                    >
                      <Icon name="badge" size={15} /> {busy === `logo-${preview.id}` ? "Enregistrement…" : "Définir comme logo"}
                    </button>
                  )
                ) : null}
                <button
                  type="button"
                  className="btn btn-danger-ghost"
                  onClick={() => {
                    void onRemove(preview);
                    setPreview(null);
                  }}
                  disabled={busy === preview.id || genActive}
                >
                  {busy === preview.id ? <Spinner size={13} /> : <Icon name="trash" size={15} />} Supprimer
                </button>
              </div>

              <label className="ax-media-move">
                <span>Classer dans</span>
                <select
                  className="ax-select"
                  value={previewManual}
                  onChange={(e) => {
                    const value = e.target.value;
                    void onSetCategory(preview, value ? (value as MediaCategoryId) : null);
                  }}
                  disabled={Boolean(busy)}
                >
                  <option value="">Automatique ({mediaCategoryLabel(previewAuto)})</option>
                  {MEDIA_CATEGORIES.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
