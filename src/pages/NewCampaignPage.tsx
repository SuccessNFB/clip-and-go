import React, { useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, ApiError, uploadCampaignFile } from "../lib/api";
import { Icon, useToast } from "../lib/ui";
import BriefFields, { DEFAULT_BRIEF_FORM, formToBriefInput, type BriefForm } from "../components/BriefFields";
import { FileText, Film, Image as ImageIcon, X } from "lucide-react";

type PendingKind = "video" | "photo" | "brief" | "file";
interface PendingFile {
  key: string;
  file: File;
  kind: PendingKind;
}

const VIDEO_EXT = /\.(mp4|mov|m4v|webm|mkv|avi|mts|3gp)$/i;
const PHOTO_EXT = /\.(jpe?g|png|webp|gif|avif|heic|heif|bmp)$/i;
const BRIEF_EXT = /\.(txt|md|markdown|pdf|doc|docx|rtf|odt)$/i;

function pendingKind(file: File): PendingKind {
  const type = file.type || "";
  if (type.startsWith("video/") || VIDEO_EXT.test(file.name)) return "video";
  if (type.startsWith("image/") || PHOTO_EXT.test(file.name)) return "photo";
  if (type.startsWith("text/") || BRIEF_EXT.test(file.name)) return "brief";
  return "file";
}

function kindText(kind: PendingKind): string {
  return kind === "video" ? "Vidéo" : kind === "photo" ? "Photo" : kind === "brief" ? "Brief" : "Fichier";
}

export default function NewCampaignPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const [form, setForm] = useState<BriefForm>(DEFAULT_BRIEF_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [progress, setProgress] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const onChange = (patch: Partial<BriefForm>) => setForm((f) => ({ ...f, ...patch }));

  function addFiles(list: FileList | null) {
    if (!list) return;
    const next: PendingFile[] = [];
    for (const file of Array.from(list)) {
      if (file.size === 0) continue;
      next.push({ key: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, file, kind: pendingKind(file) });
    }
    setFiles((prev) => [...prev, ...next]);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError("");
    if (form.name.trim().length < 2) {
      setError("Donnez un nom à votre projet (2 caractères minimum).");
      return;
    }
    setSubmitting(true);
    let campaignId = "";
    try {
      // Les briefs texte joints enrichissent le brief libre du projet.
      let notes = form.notes.trim();
      for (const f of files) {
        if (f.kind === "brief" && /\.(txt|md|markdown)$/i.test(f.file.name)) {
          try {
            const text = (await f.file.text()).trim();
            if (text) notes = `${notes ? `${notes}\n\n` : ""}Brief joint (${f.file.name}) :\n${text.slice(0, 3500)}`.trim();
          } catch {
            // fichier illisible : ignoré
          }
        }
      }
      setProgress("Création du projet…");
      const res = await api.campaigns.create({ ...formToBriefInput({ ...form, notes }), name: form.name.trim() });
      campaignId = res.campaign.id;

      let done = 0;
      for (const f of files) {
        const folder = f.kind === "video" ? "raw" : "refs";
        setProgress(`Envoi de ${f.file.name} (${done + 1}/${files.length})…`);
        await uploadCampaignFile(campaignId, folder, f.file, () => undefined);
        done++;
      }

      toast(
        files.length
          ? `Projet créé avec ${files.length} fichier${files.length > 1 ? "s" : ""}`
          : "Projet créé avec son brief",
        "success",
      );
      navigate(`/studio/campaigns/${campaignId}`);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Création impossible. Réessayez.";
      if (campaignId) {
        // Le projet existe déjà : on y va, l'utilisateur peut réessayer l'envoi des fichiers sur place.
        toast(`Projet créé, mais l'envoi des fichiers a échoué : ${message}`, "error");
        navigate(`/studio/campaigns/${campaignId}`);
        return;
      }
      setError(message);
      setSubmitting(false);
      setProgress("");
    }
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <Link to="/studio/campaigns" className="kicker kicker-link">
            ← Projets
          </Link>
          <h1 className="page-title">Nouveau projet</h1>
          <p className="page-sub">
            Donnez un nom et un style à votre projet, puis ajoutez vos vidéos, vos photos et vos briefs. Clipio lit le
            brief et crée les clips depuis l'Accueil ou cette page.
          </p>
        </div>
      </div>

      <form onSubmit={submit} className="create-grid">
        <div className="create-main">
          <section className="card card-pad">
            <div className="card-head">
              <span className="step-badge">1</span>
              <div>
                <h2>Brief du projet</h2>
                <p>Tous ces champs restent modifiables sur la page du projet.</p>
              </div>
            </div>
            <BriefFields form={form} onChange={onChange} />
          </section>

          <section className="card card-pad" style={{ marginTop: 16 }}>
            <div className="card-head">
              <span className="step-badge">2</span>
              <div>
                <h2>Vidéos, photos et briefs</h2>
                <p>
                  Ajoutez autant de vidéos que nécessaire (dossier <code>raw/</code>), vos photos et logos ainsi que vos
                  briefs (dossier <code>refs/</code>). Vous pourrez aussi en ajouter après la création.
                </p>
              </div>
            </div>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept="video/*,image/*,.txt,.md,.pdf,.doc,.docx"
              style={{ display: "none" }}
              onChange={(e) => {
                addFiles(e.target.files);
                e.target.value = "";
              }}
            />
            <div className="cf-upload" role="button" tabIndex={0} onClick={() => inputRef.current?.click()} onKeyDown={(e) => e.key === "Enter" && inputRef.current?.click()}>
              <Icon name="upload" size={18} />
              <span>
                <b>Déposer ou choisir des fichiers</b>
                <small>Vidéos, photos, briefs (.txt, .md, .pdf) — plusieurs fichiers à la fois.</small>
              </span>
            </div>
            {files.length > 0 && (
              <ul className="cf-file-list" style={{ marginTop: 12 }}>
                {files.map((f) => (
                  <li key={f.key} className="cf-file">
                    <span className="cf-file-icon">
                      {f.kind === "video" ? <Film size={16} /> : f.kind === "photo" ? <ImageIcon size={16} /> : <FileText size={16} />}
                    </span>
                    <span className="cf-file-main">
                      <b>{f.file.name}</b>
                      <span>
                        {kindText(f.kind)} · {Math.max(1, Math.round(f.file.size / 1024))} Ko
                      </span>
                    </span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      aria-label={`Retirer ${f.file.name}`}
                      onClick={() => setFiles((prev) => prev.filter((x) => x.key !== f.key))}
                    >
                      <X size={14} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <aside className="create-side">
          <div className="card card-pad cf-recap">
            <h3>Ce qui sera créé</h3>
            <ul className="cf-tree">
              <li>
                <code>brief.json</code> — nom, brief, style, musique
              </li>
              <li>
                <code>raw/</code> — vidéos et musique du projet
              </li>
              <li>
                <code>refs/</code> — photos, logos et briefs joints
              </li>
              <li>
                <code>clips 4K</code> — générés en un clic (montage, habillage, motion captions, design)
              </li>
            </ul>
            <div className="cf-badges">
              <span className="cf-badge off">
                <Icon name="bolt" size={13} /> {form.music.trim() ? "Musique du projet" : "Sans musique · son tendance TikTok"}
              </span>
              {files.length > 0 && (
                <span className="cf-badge">
                  <Icon name="film" size={13} /> {files.length} fichier{files.length > 1 ? "s" : ""} joint{files.length > 1 ? "s" : ""}
                </span>
              )}
            </div>
            {error && (
              <p className="form-error">
                <Icon name="alert" size={15} /> {error}
              </p>
            )}
            {progress && <p className="field-hint">{progress}</p>}
            <button type="submit" className="btn btn-primary btn-block" disabled={submitting}>
              {submitting ? progress || "Création du projet…" : files.length ? "Créer le projet et envoyer les fichiers" : "Créer le projet"}
            </button>
            <Link to="/studio/campaigns" className="btn btn-ghost btn-block">
              Annuler
            </Link>
          </div>
        </aside>
      </form>
    </div>
  );
}
