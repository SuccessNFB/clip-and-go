// Détection du blocage anti-robot YouTube dans les erreurs yt-dlp.
// Un blocage anti-robot dépend de la sandbox (IP, empreinte navigateur) :
// le runner demande alors une sandbox fraîche au lieu d'échouer.

const YOUTUBE_HOST_RE = /(?:^|\.)(?:youtube\.com|youtu\.be|youtube-nocookie\.com)$/i;

export const YOUTUBE_ANTIBOT_MESSAGE =
  "YouTube n'a pas livré cette vidéo depuis le moteur cloud (anti-robot). Importez le fichier MP4 de la vidéo pour créer les clips.";
export const YOUTUBE_ANTIBOT_FINAL_MESSAGE =
  "YouTube a bloqué le téléchargement (anti-robot) sur plusieurs sandboxes fraîches. Importez le fichier MP4 de la vidéo pour créer les clips.";
export const YOUTUBE_ANTIBOT_RETRY_FAILED_MESSAGE =
  "YouTube a bloqué le téléchargement (anti-robot) et la relance sur une sandbox fraîche n'a pas pu démarrer. Réessayez dans quelques minutes ou importez le fichier MP4.";
// GitHub Actions : les IP des runners cloud sont bloquées par YouTube, une relance ne change rien.
export const YOUTUBE_ANTIBOT_GH_MESSAGE =
  "YouTube bloque le téléchargement depuis les serveurs cloud (anti-robot). Importez le fichier MP4 de la vidéo dans la médiathèque du projet, ou ajoutez le secret GitHub YT_COOKIES pour que Clipio télécharge les liens YouTube automatiquement.";
export const YOUTUBE_ANTIBOT_GH_COOKIES_MESSAGE =
  "YouTube a refusé le téléchargement même avec vos cookies (anti-robot) : ils ont peut-être expiré. Mettez à jour le secret GitHub YT_COOKIES, ou importez le fichier MP4 de la vidéo dans la médiathèque du projet.";

export function isYouTubeUrl(url) {
  try {
    const u = new URL(String(url || ""));
    return /^https?:$/i.test(u.protocol) && YOUTUBE_HOST_RE.test(u.hostname);
  } catch {
    return false;
  }
}

// Messages yt-dlp observés : « Sign in to confirm you’re not a bot » (apostrophe droite ou typographique),
// « Sign in to confirm you're not a bot », « This helps protect our community »…
const ANTIBOT_PATTERNS = [
  /sign\s+in\s+to\s+confirm[^\n]{0,80}\bbot\b/i,
  /\bnot\s+a\s+bot\b/i,
  /\banti[-\s]?bot\b/i,
  /\bbot\s+(?:check|challenge|detection)\b/i,
];

export function isYouTubeAntiBotError(url, text) {
  if (!isYouTubeUrl(url)) return false;
  const raw = String(text || "");
  if (!raw) return false;
  return ANTIBOT_PATTERNS.some((re) => re.test(raw));
}
