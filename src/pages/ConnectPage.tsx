import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { Icon, timeAgo } from "../lib/ui";
import type { StatusInfo } from "../shared/types";

interface Provider {
  id: string;
  name: string;
  init: string;
  color: string;
  badge: string;
  needsApp: boolean;
  summary: string;
  redirect?: string;
  extraRedirect?: string;
  env?: string[];
  steps: string[];
  note?: string;
  docs: string;
}

const POSTIZ = "{POSTIZ_URL}";

const PROVIDERS: Provider[] = [
  {
    id: "tiktok",
    name: "TikTok",
    init: "TT",
    color: "#25f4ee",
    badge: "App développeur",
    needsApp: true,
    summary: "Le réseau n°1 pour les clips courts. Nécessite une app validée par TikTok.",
    redirect: `${POSTIZ}/integrations/social/tiktok`,
    env: ["TIKTOK_CLIENT_ID", "TIKTOK_CLIENT_SECRET"],
    steps: [
      "Créez une app sur developers.tiktok.com → Manage apps → Connect an app.",
      "Ajoutez les produits « Login Kit » et « Content Posting API », puis activez « Direct Post ».",
      "Ajoutez l'URL de redirection ci-dessous (HTTPS obligatoire) dans Login Kit et Content Posting API.",
      "Ajoutez les scopes : user.info.basic, user.info.profile, video.create, video.publish, video.upload.",
      "Renseignez une URL de politique de confidentialité et des conditions d'utilisation publiques (obligatoire).",
      "Copiez la Client key et le Client secret dans TIKTOK_CLIENT_ID et TIKTOK_CLIENT_SECRET, puis redémarrez Postiz.",
    ],
    note: "Tant que l'app n'est pas auditée par TikTok, les vidéos envoyées via l'API peuvent rester en brouillon/privé (SELF_ONLY). Demandez l'audit dans le portail développeur pour publier publiquement.",
    docs: "https://docs.postiz.com/self-host/providers/tiktok",
  },
  {
    id: "instagram",
    name: "Instagram (Reels) via Meta",
    init: "IG",
    color: "#e1306c",
    badge: "App développeur Meta",
    needsApp: true,
    summary: "Reels et posts sur un compte Instagram professionnel relié à une Page Facebook.",
    redirect: `${POSTIZ}/integrations/social/instagram`,
    extraRedirect: `${POSTIZ}/integrations/social/facebook`,
    env: ["FACEBOOK_APP_ID", "FACEBOOK_APP_SECRET"],
    steps: [
      "Créez une app de type « Business » sur developers.facebook.com.",
      "Ajoutez les produits « Instagram Graph API » et « Facebook Login for Business ».",
      "Dans Facebook Login for Business → Settings, ajoutez les deux URI de redirection ci-dessous.",
      "Demandez les permissions : instagram_basic, instagram_content_publish, pages_show_list, pages_read_engagement, business_management, instagram_manage_comments, instagram_manage_insights.",
      "Utilisez un compte Instagram professionnel (créateur ou entreprise) relié à une Page Facebook.",
      "Copiez l'App ID et l'App Secret dans FACEBOOK_APP_ID et FACEBOOK_APP_SECRET, puis redémarrez Postiz.",
    ],
    note: "En mode développement, seuls les comptes ayant un rôle (admin/testeur) dans l'app Meta peuvent se connecter. Passez l'app en mode Live pour ouvrir à tous.",
    docs: "https://docs.postiz.com/self-host/providers/instagram",
  },
  {
    id: "instagram-standalone",
    name: "Instagram (Standalone)",
    init: "IG",
    color: "#c13584",
    badge: "App développeur Meta",
    needsApp: true,
    summary: "Connexion Instagram sans Page Facebook, via l'API Instagram dédiée.",
    redirect: `${POSTIZ}/integrations/social/instagram-standalone`,
    env: ["INSTAGRAM_APP_ID", "INSTAGRAM_APP_SECRET"],
    steps: [
      "Créez une app sur developers.facebook.com et ajoutez le produit Instagram.",
      "Ajoutez l'URI de redirection ci-dessous dans les réglages OAuth de l'app.",
      "Copiez l'App ID et l'App Secret dans INSTAGRAM_APP_ID et INSTAGRAM_APP_SECRET, puis redémarrez Postiz.",
    ],
    docs: "https://docs.postiz.com/self-host/providers/instagram",
  },
  {
    id: "facebook",
    name: "Facebook (Pages)",
    init: "FB",
    color: "#1877f2",
    badge: "App développeur Meta",
    needsApp: true,
    summary: "Publiez sur vos Pages Facebook. Partage l'app Meta avec Instagram.",
    redirect: `${POSTIZ}/integrations/social/facebook`,
    env: ["FACEBOOK_APP_ID", "FACEBOOK_APP_SECRET"],
    steps: [
      "Réutilisez votre app Meta (celle d'Instagram) ou créez-en une nouvelle.",
      "Ajoutez « Facebook Login for Business » et l'URI de redirection ci-dessous.",
      "Permissions : pages_show_list, pages_read_engagement, pages_manage_posts.",
      "Copiez l'App ID et l'App Secret dans FACEBOOK_APP_ID et FACEBOOK_APP_SECRET, puis redémarrez Postiz.",
    ],
    docs: "https://docs.postiz.com/self-host/providers/facebook",
  },
  {
    id: "youtube",
    name: "YouTube (Shorts)",
    init: "YT",
    color: "#ff0000",
    badge: "App développeur Google",
    needsApp: true,
    summary: "Envoyez vos clips verticaux en Shorts ou en vidéos classiques.",
    redirect: `${POSTIZ}/integrations/social/youtube`,
    env: ["YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET"],
    steps: [
      "Dans console.cloud.google.com, créez un projet et activez « YouTube Data API v3 ».",
      "Configurez l'écran de consentement OAuth (type Externe) et ajoutez-vous comme utilisateur test.",
      "Créez un ID client OAuth de type « Application Web ».",
      "Ajoutez l'URI de redirection autorisée ci-dessous.",
      "Copiez le Client ID et le Client Secret dans YOUTUBE_CLIENT_ID et YOUTUBE_CLIENT_SECRET, puis redémarrez Postiz.",
    ],
    note: "Les vidéos envoyées par une app Google non vérifiée sont verrouillées en « privé » jusqu'à la vérification de l'écran de consentement.",
    docs: "https://docs.postiz.com/self-host/providers/youtube",
  },
  {
    id: "x",
    name: "X (Twitter)",
    init: "X",
    color: "#e7e9ea",
    badge: "App développeur",
    needsApp: true,
    summary: "Posts vidéo et texte sur X. L'API X est payante à l'usage.",
    redirect: `${POSTIZ}/integrations/social/x`,
    env: ["X_CLIENT_ID", "X_CLIENT_SECRET", "X_API_KEY", "X_API_SECRET"],
    steps: [
      "Créez un projet et une app sur developer.x.com.",
      "Dans User authentication settings, activez OAuth 2.0, type « Web App ».",
      "Ajoutez l'URL de redirection ci-dessous et choisissez la permission « Read and write ».",
      "Copiez le Client ID et le Client Secret dans X_CLIENT_ID et X_CLIENT_SECRET (et les clés API dans X_API_KEY / X_API_SECRET si Postiz les demande).",
      "Redémarrez Postiz.",
    ],
    docs: "https://docs.postiz.com/self-host/providers/x-twitter",
  },
  {
    id: "linkedin",
    name: "LinkedIn (profil & Page)",
    init: "IN",
    color: "#0a66c2",
    badge: "App développeur",
    needsApp: true,
    summary: "Vidéos et posts sur votre profil ou votre Page entreprise.",
    redirect: `${POSTIZ}/integrations/social/linkedin`,
    extraRedirect: `${POSTIZ}/integrations/social/linkedin-page`,
    env: ["LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET"],
    steps: [
      "Créez une app sur developer.linkedin.com (associée à une Page LinkedIn pour publier en tant que Page).",
      "Ajoutez les produits « Share on LinkedIn » et « Sign In with LinkedIn using OpenID Connect ».",
      "Dans l'onglet Auth, ajoutez les URI de redirection ci-dessous (profil et Page).",
      "Copiez le Client ID et le Client Secret dans LINKEDIN_CLIENT_ID et LINKEDIN_CLIENT_SECRET, puis redémarrez Postiz.",
    ],
    docs: "https://docs.postiz.com/self-host/providers/linkedin",
  },
  {
    id: "threads",
    name: "Threads",
    init: "TH",
    color: "#e7e9ea",
    badge: "App développeur Meta",
    needsApp: true,
    summary: "Posts texte, image et vidéo sur Threads.",
    redirect: `${POSTIZ}/integrations/social/threads`,
    env: ["THREADS_APP_ID", "THREADS_APP_SECRET"],
    steps: [
      "Sur developers.facebook.com, créez une app avec le produit « Threads API » (ou ajoutez-le à votre app Meta).",
      "Ajoutez l'URI de redirection ci-dessous.",
      "Demandez les permissions threads_basic et threads_content_publish.",
      "Copiez l'App ID et l'App Secret dans THREADS_APP_ID et THREADS_APP_SECRET, puis redémarrez Postiz.",
    ],
    docs: "https://docs.postiz.com/self-host/providers/threads",
  },
  {
    id: "pinterest",
    name: "Pinterest",
    init: "PI",
    color: "#e60023",
    badge: "App développeur",
    needsApp: true,
    summary: "Épinglez vos clips verticaux sur vos tableaux Pinterest.",
    redirect: `${POSTIZ}/integrations/social/pinterest`,
    env: ["PINTEREST_CLIENT_ID", "PINTEREST_CLIENT_SECRET"],
    steps: [
      "Créez une app sur developers.pinterest.com (compte entreprise requis).",
      "Ajoutez l'URI de redirection ci-dessous dans les réglages de l'app.",
      "Copiez l'App ID et l'App Secret dans PINTEREST_CLIENT_ID et PINTEREST_CLIENT_SECRET, puis redémarrez Postiz.",
    ],
    docs: "https://docs.postiz.com/self-host/providers/pinterest",
  },
  {
    id: "telegram",
    name: "Telegram",
    init: "TG",
    color: "#2aabee",
    badge: "Bot (aucune revue)",
    needsApp: true,
    summary: "Publiez vos clips dans un canal Telegram via un bot. Le plus rapide à brancher.",
    env: ["TELEGRAM_TOKEN", "TELEGRAM_BOT_NAME"],
    steps: [
      "Ouvrez @BotFather dans Telegram → /newbot → choisissez un nom et un identifiant.",
      "Copiez le jeton dans TELEGRAM_TOKEN et l'identifiant du bot dans TELEGRAM_BOT_NAME.",
      "Redémarrez Postiz, puis ajoutez le bot comme administrateur de votre canal et connectez Telegram dans Postiz.",
    ],
    docs: "https://docs.postiz.com/self-host/providers/telegram",
  },
  {
    id: "mastodon",
    name: "Mastodon",
    init: "MA",
    color: "#6364ff",
    badge: "App par instance",
    needsApp: true,
    summary: "Publiez sur votre instance Mastodon (Fediverse).",
    redirect: `${POSTIZ}/integrations/social/mastodon`,
    env: ["MASTODON_URL", "MASTODON_CLIENT_ID", "MASTODON_CLIENT_SECRET"],
    steps: [
      "Sur votre instance Mastodon : Préférences → Développement → Nouvelle application.",
      "Ajoutez l'URI de redirection ci-dessous et les scopes write:statuses, write:media, read:accounts.",
      "Copiez l'URL de l'instance et les identifiants dans MASTODON_URL, MASTODON_CLIENT_ID et MASTODON_CLIENT_SECRET, puis redémarrez Postiz.",
    ],
    docs: "https://docs.postiz.com/self-host/providers/mastodon",
  },
  {
    id: "bluesky",
    name: "Bluesky",
    init: "BS",
    color: "#1185fe",
    badge: "Sans app développeur",
    needsApp: false,
    summary: "Aucune app à créer : un identifiant et un mot de passe d'application suffisent.",
    steps: [
      "Dans Bluesky : Paramètres → Mots de passe d'application → Ajouter un mot de passe d'application.",
      "Dans Postiz : Ajouter une chaîne → Bluesky → saisissez votre identifiant (ex. nom.bsky.social) et le mot de passe d'application.",
    ],
    docs: "https://docs.postiz.com/general/platforms/overview",
  },
];

const OTHER_PLATFORMS = ["Reddit", "Discord", "Slack", "Twitch", "Kick", "Nostr", "Lemmy", "Medium", "Dev.to", "VK", "Dribbble", "Farcaster"];

export default function ConnectPage() {
  const [status, setStatus] = useState<StatusInfo | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .status()
      .then(setStatus)
      .catch(() => setError("Impossible de charger l'état des connexions."));
  }, []);

  const postizOk = !!status?.postiz.configured;
  const channelCount = status?.postiz.channels.length ?? 0;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="kicker">Studio · Connexions</span>
          <h1 className="page-title">Quoi brancher, pour chaque réseau</h1>
          <p className="page-sub">
            Ce qui est déjà branché dans CLIP &amp; GO, et la marche à suivre pour publier sur TikTok, Instagram, YouTube,
            X, LinkedIn et les autres grâce à Postiz.
          </p>
        </div>
        <Link to="/studio/publish" className="btn btn-primary">
          <Icon name="plug" size={17} /> Ouvrir Publier
        </Link>
      </div>

      {error && (
        <div className="alert alert-err">
          <Icon name="alert" size={16} /> {error}
        </div>
      )}

      {/* Vue d'ensemble */}
      <div className="conn-status-grid">
        <div className="conn-card">
          <span className="conn-icon ci-lime"><Icon name="sparkles" size={20} /></span>
          <span className="conn-label">Workers AI</span>
          <b className="conn-value">Actif</b>
          <p>Whisper large-v3-turbo (transcription) + LLM (analyse virale). Rien à brancher.</p>
        </div>
        <div className="conn-card">
          <span className="conn-icon ci-violet"><Icon name="layers" size={20} /></span>
          <span className="conn-label">Moteur de rendu</span>
          <b className={`conn-value ${status?.runner.online ? "ok" : ""}`}>
            {status
              ? status.runner.online
                ? status.runner.mode === "local"
                  ? "Prêt (Mac)"
                  : "En ligne"
                : status.runner.localEnabled
                  ? "Arrêté (Mac)"
                  : "En veille"
              : "…"}
          </b>
          <p>
            {status?.runner.localEnabled
              ? "Moteur local sur votre Mac, sans GitHub Actions."
              : `GitHub Actions · ${status?.github.repo || "SuccessNFB/clip-and-go"}.`}
            {status?.runner.lastSeen ? ` Dernier signe ${timeAgo(status.runner.lastSeen)}.` : " Démarre à la demande."}
          </p>
        </div>
        <div className="conn-card">
          <span className="conn-icon ci-coral"><Icon name="globe" size={20} /></span>
          <span className="conn-label">Stockage des clips</span>
          <b className="conn-value ok">GitHub Releases</b>
          <p>Les MP4 et couvertures sont publiés dans les releases du dépôt. Lecture et téléchargement directs.</p>
        </div>
        <div className="conn-card">
          <span className="conn-icon ci-blue"><Icon name="plug" size={20} /></span>
          <span className="conn-label">Postiz</span>
          <b className={`conn-value ${postizOk ? "ok" : ""}`}>{postizOk ? "Connecté" : "À connecter"}</b>
          <p>
            {postizOk ? (
              <>{channelCount} chaîne(s) prête(s). <Link to="/studio/publish" className="inline-link">Gérer</Link></>
            ) : (
              <><Link to="/studio/publish" className="inline-link">Ajoutez votre clé API</Link> pour activer la publication.</>
            )}
          </p>
        </div>
      </div>

      {/* Checklist */}
      <section className="card card-pad">
        <div className="card-head">
          <span className="step-badge"><Icon name="check" size={16} /></span>
          <div>
            <h2>Votre checklist de branchement</h2>
            <p>Trois étapes, dont deux déjà faites pour vous.</p>
          </div>
        </div>
        <ul className="checklist">
          <li className="done">
            <span className="chk"><Icon name="check" size={14} /></span>
            <div>
              <b>Studio CLIP &amp; GO — prêt</b>
              <p>Worker Cloudflare, base D1, stockage KV, Workers AI et dépôt GitHub du moteur de rendu sont branchés.</p>
            </div>
            <span className="pill pill-ok"><span className="pill-dot" /> Actif</span>
          </li>
          <li className={postizOk ? "done" : ""}>
            <span className="chk">{postizOk ? <Icon name="check" size={14} /> : <span>2</span>}</span>
            <div>
              <b>Postiz — {postizOk ? "connecté" : "à connecter"}</b>
              <p>
                {postizOk
                  ? `Clé API enregistrée sur ${status?.postiz.base}. ${channelCount} chaîne(s) disponible(s).`
                  : "Créez un compte Postiz Cloud (recommandé pour démarrer) ou hébergez Postiz vous-même, puis collez la clé API dans l'onglet Publier."}
              </p>
            </div>
            <Link to="/studio/publish" className="btn btn-soft btn-xs">
              {postizOk ? "Gérer" : "Connecter"} <Icon name="arrow" size={13} />
            </Link>
          </li>
          <li className={channelCount > 0 ? "done" : ""}>
            <span className="chk">{channelCount > 0 ? <Icon name="check" size={14} /> : <span>3</span>}</span>
            <div>
              <b>Vos réseaux sociaux — dans Postiz</b>
              <p>
                {channelCount > 0
                  ? `${channelCount} chaîne(s) connectée(s) : ${status?.postiz.channels.map((c) => c.name || c.identifier).slice(0, 4).join(", ")}${channelCount > 4 ? "…" : ""}.`
                  : "Ajoutez vos comptes TikTok, Instagram, YouTube… dans l'onglet « Connexions » de Postiz. En Cloud, tout se fait en un clic ; en self-hosted, suivez le tableau ci-dessous."}
              </p>
            </div>
            <span className={`pill ${channelCount > 0 ? "pill-ok" : "pill-muted"}`}>
              <span className="pill-dot" /> {channelCount > 0 ? `${channelCount} chaîne(s)` : "En attente"}
            </span>
          </li>
        </ul>
      </section>

      {/* Postiz : 2 options */}
      <section className="conn-section">
        <div className="section-head-sm">
          <h2><span className="num">A</span> Postiz : deux façons de le brancher</h2>
          <p>CLIP &amp; GO parle à Postiz par son API publique. Vous choisissez qui héberge Postiz.</p>
        </div>
        <div className="postiz-options">
          <article className="card card-pad option-card recommended">
            <span className="option-flag">Le plus simple</span>
            <h3><Icon name="zap" size={18} /> Postiz Cloud</h3>
            <p>
              Postiz s'occupe des apps développeur, des serveurs et des mises à jour. Vous connectez vos réseaux en
              quelques clics.
            </p>
            <ol className="steps-mini">
              <li>Créez votre compte sur <a href="https://platform.postiz.com" target="_blank" rel="noreferrer">platform.postiz.com</a>.</li>
              <li>Dans Postiz, ouvrez l'onglet des intégrations et connectez TikTok, Instagram, YouTube, etc. (autorisations en un clic).</li>
              <li>Allez dans <b>Settings → Developers → Public API</b> et copiez votre clé API (offre Standard ou supérieure requise pour l'API Cloud).</li>
              <li>Dans CLIP &amp; GO : onglet <Link to="/studio/publish" className="inline-link">Publier</Link>, adresse <code>https://api.postiz.com</code>, collez la clé, cliquez sur « Tester et enregistrer ».</li>
            </ol>
            <div className="option-foot">
              <code>https://api.postiz.com/public/v1</code>
            </div>
          </article>
          <article className="card card-pad option-card">
            <h3><Icon name="shield" size={18} /> Postiz self-hosted (open-source)</h3>
            <p>
              Votre propre instance Postiz (Docker, VPS, Railway, Render…). Vous créez vous-même une app développeur par
              réseau, puis vous la branchez dans Postiz.
            </p>
            <ol className="steps-mini">
              <li>Déployez <a href="https://github.com/gitroomhq/postiz-app" target="_blank" rel="noreferrer">gitroomhq/postiz-app</a> avec le <code>docker-compose.yaml</code> officiel (Postgres + Redis + Postiz).</li>
              <li>Réglez <code>FRONTEND_URL</code> (URL publique de votre Postiz) et <code>NEXT_PUBLIC_BACKEND_URL</code>.</li>
              <li>Pour chaque réseau : créez l'app développeur et ajoutez les variables listées ci-dessous, redémarrez Postiz.</li>
              <li>Dans Postiz : réglages → API → copiez la clé. Dans CLIP &amp; GO : adresse <code>https://votre-postiz.exemple.com</code> + la clé.</li>
            </ol>
            <div className="option-foot">
              <code>https://votre-postiz.exemple.com/api/public/v1</code>
            </div>
          </article>
        </div>
        <div className="alert alert-info">
          <Icon name="link" size={16} />
          <div>
            <b>Format de l'URL de redirection OAuth</b>
            <p>
              Postiz utilise toujours <code>{"{POSTIZ_URL}"}/integrations/social/{"{provider}"}</code>, où{" "}
              <code>{"{POSTIZ_URL}"}</code> est l'adresse publique de votre instance Postiz (<code>FRONTEND_URL</code>).
              Exemple : <code>https://social.mondomaine.com/integrations/social/tiktok</code>.
            </p>
          </div>
        </div>
      </section>

      {/* Par réseau */}
      <section className="conn-section">
        <div className="section-head-sm">
          <h2><span className="num">B</span> Quoi brancher pour chaque réseau (Postiz self-hosted)</h2>
          <p>
            {PROVIDERS.length} réseaux détaillés. Cliquez sur un réseau pour voir les étapes, les variables
            d'environnement et l'URL de redirection exacte. En Postiz Cloud, cette étape est automatique.
          </p>
        </div>
        <div className="providers-list">
          {PROVIDERS.map((p) => (
            <details key={p.id} className="card provider-card">
              <summary>
                <span className="provider-avatar" style={{ background: p.color, color: p.id === "x" || p.id === "threads" ? "#0b0c10" : "#08090c" }}>
                  {p.init}
                </span>
                <span className="provider-title">
                  <b>{p.name}</b>
                  <small>{p.summary}</small>
                </span>
                <span className={`mini-badge ${p.needsApp ? "mb-app" : "mb-free"}`}>{p.badge}</span>
                <span className="provider-chev"><Icon name="chevron" size={18} /></span>
              </summary>
              <div className="provider-body">
                <ol className="steps-mini">
                  {p.steps.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ol>
                <div className="provider-kv">
                  {p.redirect && (
                    <div>
                      <span>URL de redirection</span>
                      <code>{p.redirect}</code>
                    </div>
                  )}
                  {p.extraRedirect && (
                    <div>
                      <span>URL de redirection (Page)</span>
                      <code>{p.extraRedirect}</code>
                    </div>
                  )}
                  {p.env && (
                    <div>
                      <span>Variables d'environnement Postiz</span>
                      <div className="env-chips">
                        {p.env.map((e) => (
                          <code key={e}>{e}</code>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
                {p.note && (
                  <div className="provider-note">
                    <Icon name="alert" size={15} /> <span>{p.note}</span>
                  </div>
                )}
                <a href={p.docs} target="_blank" rel="noreferrer" className="tool-link">
                  Documentation officielle Postiz <Icon name="external" size={14} />
                </a>
              </div>
            </details>
          ))}
        </div>
        <p className="providers-other">
          <b>Autres réseaux Postiz :</b> {OTHER_PLATFORMS.join(" · ")}. La plupart demandent aussi une app développeur —
          voir <a href="https://docs.postiz.com/self-host/providers/overview" target="_blank" rel="noreferrer">la liste complète des fournisseurs Postiz</a>.
        </p>
      </section>

      {/* Sans Postiz + Cloudflare */}
      <div className="conn-two-col">
        <section className="card card-pad">
          <div className="card-head">
            <span className="step-badge"><Icon name="download" size={16} /></span>
            <div>
              <h2>Sans Postiz, tout de suite</h2>
              <p>Vous n'êtes pas obligé de brancher Postiz pour commencer.</p>
            </div>
          </div>
          <p className="conn-text">
            Chaque clip rendu est lisible et téléchargeable en MP4 depuis la bibliothèque. Le studio prépare aussi le
            titre, la légende et les hashtags : copiez-les, puis publiez manuellement sur TikTok, Reels et Shorts. Postiz
            sert uniquement à automatiser et programmer ces publications.
          </p>
          <Link to="/studio/library" className="btn btn-soft btn-sm">
            <Icon name="film" size={15} /> Ouvrir la bibliothèque
          </Link>
        </section>

        <section className="card card-pad">
          <div className="card-head">
            <span className="step-badge"><Icon name="bolt" size={16} /></span>
            <div>
              <h2>Rien à payer, aucune offre payante</h2>
              <p>Le studio fonctionne avec les offres gratuites (Cloudflare Free et moteur local sur votre Mac).</p>
            </div>
          </div>
          <p className="conn-text">
            Le rendu vidéo tourne sur votre Mac via le moteur local, sans GitHub Actions : chaque génération démarre
            automatiquement en quelques secondes. Si le moteur local est désactivé, GitHub Actions prend le relais
            gratuitement sur le dépôt public. Les clips sont stockés dans les releases GitHub du dépôt. Aucun abonnement
            Cloudflare n'est nécessaire.
          </p>
          <Link to="/studio" className="btn btn-primary btn-sm">
            <Icon name="plus" size={15} /> Commencer un projet
          </Link>
        </section>
      </div>

      <section className="card card-pad conn-tech">
        <h2>Rappel technique — secrets et variables</h2>
        <div className="tech-grid">
          <div>
            <h3>Cloudflare Worker (secrets)</h3>
            <ul className="kv-list">
              <li><code>STUDIO_PASSWORD</code><span>Code d'accès au studio</span></li>
              <li><code>SESSION_SECRET</code><span>Signature des cookies de session</span></li>
              <li><code>RUNNER_SECRET</code><span>Jeton du moteur cloud (secours GitHub Actions)</span></li>
              <li><code>LOCAL_RUNNER_SECRET</code><span>Jeton dédié au moteur local sur votre Mac</span></li>
              <li><code>GITHUB_DISPATCH_TOKEN</code><span>Secours : réveille le workflow GitHub Actions</span></li>
            </ul>
          </div>
          <div>
            <h3>Dépôt GitHub (secours Actions)</h3>
            <ul className="kv-list">
              <li><code>RUNNER_SECRET</code><span>Secret Actions identique à celui du Worker</span></li>
              <li><code>APP_URL</code><span>Variable Actions : adresse du Worker</span></li>
            </ul>
          </div>
          <div>
            <h3>Postiz (si self-hosted)</h3>
            <ul className="kv-list">
              <li><code>FRONTEND_URL</code><span>Adresse publique de Postiz</span></li>
              <li><code>NEXT_PUBLIC_BACKEND_URL</code><span>Adresse de l'API Postiz</span></li>
              <li><code>TIKTOK_CLIENT_ID / SECRET</code><span>et les variables de chaque réseau (voir ci-dessus)</span></li>
            </ul>
          </div>
        </div>
        {status && (
          <p className="conn-text small">
            État actuel : moteur {status.runner.online ? "en ligne" : "en veille"} · Postiz{" "}
            {postizOk ? `connecté (${channelCount} chaîne(s))` : "non connecté"} · {status.stats.projects} projet(s),{" "}
            {status.stats.clips} clip(s), {status.stats.posts} publication(s).
            {status.runner.lastSeen ? ` Dernier ping du moteur : ${timeAgo(status.runner.lastSeen)}.` : ""}
          </p>
        )}
      </section>
    </div>
  );
}
