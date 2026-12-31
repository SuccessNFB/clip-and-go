import React, { useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, ApiError, uploadCampaignFile } from "../lib/api";
import { Icon, useToast } from "../lib/ui";
import { addBriefFilesToNotes, BRIEF_EXT_RE, isBriefTextExtractable } from "../lib/files";
import BriefFields, { DEFAULT_BRIEF_FORM, formToBriefInput, type BriefForm } from "../components/BriefFields";
import { ClipioCompanion } from "../components/ClipioCompanion";
import { FileText, Film, Image as ImageIcon, X } from "lucide-react";

type PendingKind = "video" | "photo" | "audio" | "brief" | "file";
interface PendingFile {
  key: string;
  file: File;
  kind: PendingKind;
}

const VIDEO_EXT = /\.(mp4|mov|m4v|webm|mkv|avi|mts|3gp)$/i;
const PHOTO_EXT = /\.(jpe?g|png|webp|gif|avif|heic|heif|bmp)$/i;
const AUDIO_EXT = /\.(mp3|wav|m4a|aac|ogg|flac)$/i;
function pendingKind(file: File): PendingKind {
  const type = file.type || "";
  if (type.startsWith("video/") || VIDEO_EXT.test(file.name)) return "video";
  if (type.startsWith("image/") || PHOTO_EXT.test(file.name)) return "photo";
  if (type.startsWith("audio/") || AUDIO_EXT.test(file.name)) return "audio";
  if (type.startsWith("text/") || BRIEF_EXT_RE.test(file.name)) return "brief";
  return "file";
}

function kindText(kind: PendingKind): string {
  return kind === "video" ? "Vidéo" : kind === "photo" ? "Photo" : kind === "audio" ? "Audio" : kind === "brief" ? "Brief" : "Fichier";
}

export default function NewCampaignPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const [form, setForm] = useState<BriefForm>(DEFAULT_BRIEF_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [progress, setProgress] = useState("");
  const [dragOver, setDragOver] = useState(false);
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

  function removePending(f: PendingFile) {
    setFiles((prev) => prev.filter((x) => x.key !== f.key));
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
      // Les briefs joints (.txt, .md, PDF, DOCX) enrichissent les consignes d'analyse du projet.
      let notes = form.notes.trim();
      const briefSources = files.filter((f) => f.kind === "brief").map((f) => ({ file: f.file }));
      if (briefSources.some((s) => isBriefTextExtractable(s.file.name))) setProgress("Lecture des briefs joints…");
      if (briefSources.length) {
        const res = await addBriefFilesToNotes(notes, briefSources, (label, err) =>
          toast(`Texte de ${label} non extrait : ${err.message}. Le fichier reste joint.`, "error"),
        );
        notes = res.notes;
      }
      setProgress("Création du projet…");
      const res = await api.campaigns.create({ ...formToBriefInput({ ...form, notes }), name: form.name.trim() });
      campaignId = res.campaign.id;

      let done = 0;
      for (const f of files) {
        // Vidéos, photos et audio dans raw/ (lus par le moteur) ; briefs et documents dans refs/.
        const folder = f.kind === "video" || f.kind === "photo" || f.kind === "audio" ? "raw" : "refs";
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
            Un nom, vos vidéos et votre brief. Clipio détecte la marque, choisit la musique clip par clip et monte les
            meilleurs moments.
          </p>
        </div>
        <ClipioCompanion
          label="Demander à Clipio"
          size="compact"
          side="bottom"
          align="end"
          title="Je t'aide à monter ton projet"
          description="Un nom, tes vidéos, tes briefs : je m'occupe du classement et du montage."
          tips={[
            "Donne un nom clair au projet.",
            "Dépose toutes tes vidéos et tes audios.",
            "Ajoute tes briefs en fichiers si tu en as.",
            "La médiathèque permet de retrouver et étoiler tes médias.",
          ]}
          actions={[
            { label: "Voir mes projets", hint: "Reprendre un projet existant", href: "/studio/campaigns" },
            { label: "Ouvrir le chat", hint: "Demander une idée de clips", href: "/studio/chat" },
          ]}
        />
      </div>

      <form onSubmit={submit} className="create-grid">
        <div className="create-main">
          <section className="card card-pad">
            <div className="card-head">
              <span className="step-badge">1</span>
              <div>
                <h2>Brief du projet</h2>
                <p>Deux champs seulement. Tout reste modifiable sur la page du projet.</p>
              </div>
            </div>
            <BriefFields form={form} onChange={onChange} />
          </section>

          <section className="card card-pad" style={{ marginTop: 16 }}>
            <div className="card-head">
              <span className="step-badge">2</span>
              <div>
                <h2>Vidéos, audios et briefs</h2>
                <p>
                  Ajoutez vos vidéos à clipper, vos B-rolls, vos CTA, vos musiques et vos briefs en fichiers. Vous
                  pourrez aussi en ajouter après la création, depuis la médiathèque.
                </p>
              </div>
            </div>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept="video/*,image/*,audio/*,.txt,.md,.markdown,.pdf,.doc,.docx,.rtf,.odt"
              style={{ display: "none" }}
              onChange={(e) => {
                addFiles(e.target.files);
                e.target.value = "";
              }}
            />
            <div
              className={`dropzone cf-drop ${dragOver ? "over" : ""}`}
              role="button"
              tabIndex={0}
              onClick={() => inputRef.current?.click()}
              onKeyDown={(e) => e.key === "Enter" && inputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                addFiles(e.dataTransfer.files);
              }}
            >
              <span className="dropzone-icon">
                <Icon name="upload" size={20} />
              </span>
              <div className="dropzone-file">
                <b>Déposer ou choisir des fichiers</b>
                <span>
                  Vidéos (plusieurs Go acceptés), audios, images, briefs (.txt, .md, .pdf, .docx avec texte lu
                  automatiquement), plusieurs fichiers à la fois.
                </span>
              </div>
            </div>
            {files.length > 0 && (
              <ul className="cf-files">
                {files.map((f) => (
                  <li key={f.key} className="cf-file">
                    <span className="cf-file-ico">
                      {f.kind === "video" ? (
                        <Film size={17} />
                      ) : f.kind === "photo" ? (
                        <ImageIcon size={17} />
                      ) : f.kind === "audio" ? (
                        <Icon name="music" size={17} />
                      ) : (
                        <FileText size={17} />
                      )}
                    </span>
                    <span className="cf-file-main">
                      <b title={f.file.name}>{f.file.name}</b>
                      <span>
                        {kindText(f.kind)} · {Math.max(1, Math.round(f.file.size / 1024))} Ko
                      </span>
                    </span>
                    <div className="cf-file-actions">
                      <button
                        type="button"
                        className="btn btn-danger-ghost btn-xs"
                        aria-label={`Retirer ${f.file.name}`}
                        title="Retirer le fichier"
                        onClick={() => removePending(f)}
                      >
                        <X size={14} />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <aside className="create-side">
          <div className="card card-pad cf-recap">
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
