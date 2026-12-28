# Quoi brancher pour publier sur chaque réseau (Postiz)

CLIP & GO ne parle jamais directement aux API de TikTok, Meta ou Google. Il passe par **Postiz**
([gitroomhq/postiz-app](https://github.com/gitroomhq/postiz-app)), le facteur open-source qui gère les
autorisations OAuth, l'upload des médias et la programmation.

> Dans l'application, ce guide est aussi disponible dans l'onglet **Connexions** (avec l'état en direct des
> branchements) et la connexion se fait dans l'onglet **Publier**.

---

## 1. Comment CLIP & GO appelle Postiz

| Étape | Requête CLIP & GO → Postiz |
| --- | --- |
| Tester la clé / lister les chaînes | `GET {base}/integrations` avec l'en-tête `Authorization: <clé API>` (sans `Bearer`) |
| Envoyer le MP4 du clip | `POST {base}/upload` (multipart, champ `file`, `adjust=false`) → `{ id, path }` |
| Publier / programmer | `POST {base}/posts` avec `{ type: "now" \| "schedule", date, shortLink: false, tags: [], posts: [{ integration: { id }, value: [{ content, image: [{ id, path }] }], settings }] }` |

Adresses (`base`) :

- **Postiz Cloud** : `https://api.postiz.com/public/v1`
- **Postiz self-hosted** : `https://votre-postiz.exemple.com/api/public/v1` (dans CLIP & GO, saisissez simplement
  `https://votre-postiz.exemple.com` : `/api/public/v1` est ajouté automatiquement).

Les réglages `settings` sont choisis automatiquement selon l'identifiant du réseau (`tiktok`, `youtube`,
`instagram`, `instagram-standalone`, `x`, `linkedin`, `linkedin-page`, `facebook`, `threads`, `pinterest`,
`bluesky`, `telegram`, `mastodon`, …). Exemples :

- **TikTok** : `privacy_level: PUBLIC_TO_EVERYONE`, `content_posting_method: DIRECT_POST`, `title`, `duet`, `stitch`,
  `comment`, `autoAddMusic: "no"`, `video_made_with_ai`.
- **YouTube** : `title`, `type: "public"`, `selfDeclaredMadeForKids: "no"`, `tags` (500 caractères max au total),
  `made_with_ai`.
- **Instagram** : `post_type: "post"`, `collaborators: []`, `made_with_ai`, `paid_partnership`.
- **X** : `who_can_reply_post: "everyone"`. **LinkedIn** : `post_as_images_carousel: false`.
  **Facebook** : `post_type: "post"`, `title`. **Threads** : `made_with_ai: false`.

---

## 2. Deux options pour brancher Postiz

### Option A — Postiz Cloud (le plus simple pour démarrer)

Postiz a déjà enregistré les applications développeur de chaque réseau : aucune clé TikTok/Meta/Google à créer.

1. Créez votre compte sur **https://platform.postiz.com**.
2. Dans Postiz, ouvrez l'onglet des intégrations et connectez vos réseaux (TikTok, Instagram, YouTube, X…).
   L'autorisation se fait en un clic.
3. Dans Postiz : **Settings → Developers → Public API** → copiez votre clé API.
   (L'accès à l'API publique Cloud nécessite l'offre **Standard** ou supérieure.)
4. Dans CLIP & GO : onglet **Publier** → adresse `https://api.postiz.com` → collez la clé → **Tester et enregistrer**.

### Option B — Postiz self-hosted (open-source, chez vous)

1. Déployez [gitroomhq/postiz-app](https://github.com/gitroomhq/postiz-app) (Docker Compose officiel :
   Postgres + Redis + Postiz, ou un hébergeur type Railway / Render / VPS).
2. Réglez au minimum dans le `.env` :
   ```env
   FRONTEND_URL="https://postiz.votre-domaine.com"
   NEXT_PUBLIC_BACKEND_URL="https://postiz.votre-domaine.com"
   JWT_SECRET="une-longue-chaine-aleatoire"
   ```
   Ajoutez les variables de chaque réseau que vous voulez activer (section 4), puis redémarrez Postiz.
3. Dans Postiz, créez votre compte, ouvrez **Réglages → API**, copiez la clé.
4. Dans CLIP & GO : onglet **Publier** → adresse `https://postiz.votre-domaine.com` → collez la clé →
   **Tester et enregistrer**. Les chaînes connectées dans Postiz apparaissent alors dans le studio.

> **Format des URL de redirection OAuth** : Postiz utilise toujours
> `{POSTIZ_URL}/integrations/social/{provider}` où `{POSTIZ_URL}` = `FRONTEND_URL` de votre instance Postiz.
> Exemple : `https://postiz.votre-domaine.com/integrations/social/tiktok`.

---

## 3. Tableau récapitulatif (self-hosted)

| Réseau | Identifiant Postiz | Variables d'environnement Postiz | App développeur |
| --- | --- | --- | --- |
| TikTok | `tiktok` | `TIKTOK_CLIENT_ID`, `TIKTOK_CLIENT_SECRET` | Oui — developers.tiktok.com |
| TikTok Business | `tiktok-business` | idem TikTok | Oui |
| Instagram (via Meta) | `instagram` | `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET` | Oui — developers.facebook.com |
| Instagram (Standalone) | `instagram-standalone` | `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET` | Oui — developers.facebook.com |
| Facebook (Pages) | `facebook` | `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET` | Oui (même app Meta) |
| YouTube (Shorts) | `youtube` | `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET` | Oui — console.cloud.google.com |
| X (Twitter) | `x` | `X_CLIENT_ID`, `X_CLIENT_SECRET`, `X_API_KEY`, `X_API_SECRET` | Oui — developer.x.com |
| LinkedIn (profil) | `linkedin` | `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` | Oui — developer.linkedin.com |
| LinkedIn (Page) | `linkedin-page` | `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` | Oui (même app) |
| Threads | `threads` | `THREADS_APP_ID`, `THREADS_APP_SECRET` | Oui — developers.facebook.com |
| Pinterest | `pinterest` | `PINTEREST_CLIENT_ID`, `PINTEREST_CLIENT_SECRET` | Oui — developers.pinterest.com |
| Telegram | `telegram` | `TELEGRAM_TOKEN`, `TELEGRAM_BOT_NAME` | Bot BotFather (aucune revue) |
| Mastodon | `mastodon` | `MASTODON_URL`, `MASTODON_CLIENT_ID`, `MASTODON_CLIENT_SECRET` | Oui — sur votre instance |
| Bluesky | `bluesky` | aucune | Non — identifiant + mot de passe d'application dans Postiz |

Autres réseaux Postiz : Reddit, Discord, Slack, Twitch, Kick, Nostr, Lemmy, Medium, Dev.to, VK, Dribbble,
Farcaster… Voir la [liste complète des fournisseurs](https://docs.postiz.com/self-host/providers/overview) et les
[règles de publication par plateforme](https://docs.postiz.com/general/platforms/overview).

---

## 4. Détail réseau par réseau

### TikTok
- **URL de redirection** : `{POSTIZ_URL}/integrations/social/tiktok` (HTTPS obligatoire, domaine à vérifier).
- **Variables** : `TIKTOK_CLIENT_ID`, `TIKTOK_CLIENT_SECRET`.
- **Étapes** :
  1. developers.tiktok.com → **Manage apps → Connect an app**.
  2. Ajoutez **Login Kit** et **Content Posting API**, activez **Direct Post**.
  3. Renseignez l'URL de redirection dans Login Kit **et** Content Posting API.
  4. Scopes : `user.info.basic`, `user.info.profile`, `video.create`, `video.publish`, `video.upload`.
  5. Ajoutez une URL publique de politique de confidentialité et de conditions d'utilisation.
  6. Copiez la Client key (16 caractères) et le Client secret (32 caractères) dans `.env`, redémarrez Postiz.
- **À savoir** : sans audit TikTok de l'app, les publications API restent souvent en `SELF_ONLY` (privé) même si
  `privacy_level` demande `PUBLIC_TO_EVERYONE`. Demandez l'audit dans le portail développeur.
- **Doc** : https://docs.postiz.com/self-host/providers/tiktok

### Instagram (Reels) — via Meta
- **URL de redirection** : `{POSTIZ_URL}/integrations/social/instagram` et
  `{POSTIZ_URL}/integrations/social/facebook`.
- **Variables** : `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`.
- **Étapes** :
  1. developers.facebook.com → **Create app** → type **Business**.
  2. Ajoutez les produits **Instagram Graph API** et **Facebook Login for Business**.
  3. Facebook Login for Business → Settings → **Valid OAuth Redirect URIs** : ajoutez les deux URL ci-dessus.
  4. Permissions : `instagram_basic`, `instagram_content_publish`, `pages_show_list`, `pages_read_engagement`,
     `business_management`, `instagram_manage_comments`, `instagram_manage_insights`.
  5. Compte Instagram **professionnel** (créateur ou entreprise) relié à une Page Facebook.
  6. App ID + App Secret dans `.env`, redémarrez Postiz.
- **À savoir** : en mode développement, seuls les comptes ayant un rôle dans l'app Meta peuvent se connecter ;
  passez l'app en mode Live pour tous les utilisateurs.
- **Doc** : https://docs.postiz.com/self-host/providers/instagram

### Instagram (Standalone)
- **URL de redirection** : `{POSTIZ_URL}/integrations/social/instagram-standalone`.
- **Variables** : `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET`.
- **Étapes** : app sur developers.facebook.com avec le produit Instagram → ajoutez l'URL de redirection → copiez
  l'App ID et l'App Secret dans `.env` → redémarrez Postiz. Pratique si vous n'avez pas de Page Facebook.
- **Doc** : https://docs.postiz.com/self-host/providers/instagram

### Facebook (Pages)
- **URL de redirection** : `{POSTIZ_URL}/integrations/social/facebook`.
- **Variables** : `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET` (même app Meta qu'Instagram).
- **Étapes** : produit **Facebook Login for Business** → URL de redirection → permissions `pages_show_list`,
  `pages_read_engagement`, `pages_manage_posts` → `.env` → redémarrez Postiz.
- **Doc** : https://docs.postiz.com/self-host/providers/facebook

### YouTube (Shorts)
- **URL de redirection** : `{POSTIZ_URL}/integrations/social/youtube`.
- **Variables** : `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`.
- **Étapes** :
  1. console.cloud.google.com → créez un projet → activez **YouTube Data API v3**.
  2. Écran de consentement OAuth (type Externe) → ajoutez-vous comme utilisateur test.
  3. Identifiants → **ID client OAuth** → type **Application Web**.
  4. Ajoutez l'URL de redirection → copiez Client ID et Client Secret dans `.env` → redémarrez Postiz.
- **À savoir** : une app Google non vérifiée verrouille les vidéos envoyées en **privé** jusqu'à la vérification
  de l'écran de consentement.
- **Doc** : https://docs.postiz.com/self-host/providers/youtube

### X (Twitter)
- **URL de redirection** : `{POSTIZ_URL}/integrations/social/x`.
- **Variables** : `X_CLIENT_ID`, `X_CLIENT_SECRET`, `X_API_KEY`, `X_API_SECRET`.
- **Étapes** : developer.x.com → projet + app → *User authentication settings* : OAuth 2.0, type **Web App**,
  callback ci-dessus, permission **Read and write** → copiez les clés dans `.env` → redémarrez Postiz.
- **À savoir** : l'API X est payante à l'usage (offre gratuite très limitée pour la publication).
- **Doc** : https://docs.postiz.com/self-host/providers/x-twitter

### LinkedIn (profil et Page)
- **URL de redirection** : `{POSTIZ_URL}/integrations/social/linkedin` (profil) et
  `{POSTIZ_URL}/integrations/social/linkedin-page` (Page).
- **Variables** : `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`.
- **Étapes** :
  1. developer.linkedin.com → **Create app** (associez une Page pour publier en tant que Page).
  2. Produits : **Share on LinkedIn** et **Sign In with LinkedIn using OpenID Connect**.
  3. Onglet **Auth** → Authorized redirect URLs : ajoutez les URL ci-dessus.
  4. Copiez Client ID et Client Secret dans `.env` → redémarrez Postiz.
- **Doc** : https://docs.postiz.com/self-host/providers/linkedin

### Threads
- **URL de redirection** : `{POSTIZ_URL}/integrations/social/threads`.
- **Variables** : `THREADS_APP_ID`, `THREADS_APP_SECRET`.
- **Étapes** : developers.facebook.com → app avec le produit **Threads API** → URL de redirection → permissions
  `threads_basic`, `threads_content_publish` → `.env` → redémarrez Postiz.
- **Doc** : https://docs.postiz.com/self-host/providers/threads

### Pinterest
- **URL de redirection** : `{POSTIZ_URL}/integrations/social/pinterest`.
- **Variables** : `PINTEREST_CLIENT_ID`, `PINTEREST_CLIENT_SECRET`.
- **Étapes** : developers.pinterest.com → **Create app** (compte entreprise) → URL de redirection → `.env` →
  redémarrez Postiz.
- **Doc** : https://docs.postiz.com/self-host/providers/pinterest

### Telegram (le plus rapide à brancher)
- **Variables** : `TELEGRAM_TOKEN`, `TELEGRAM_BOT_NAME`.
- **Étapes** : @BotFather → `/newbot` → copiez le jeton et l'identifiant du bot dans `.env` → redémarrez Postiz →
  ajoutez le bot comme administrateur de votre canal → connectez Telegram dans Postiz.
- **Doc** : https://docs.postiz.com/self-host/providers/telegram

### Mastodon
- **URL de redirection** : `{POSTIZ_URL}/integrations/social/mastodon`.
- **Variables** : `MASTODON_URL`, `MASTODON_CLIENT_ID`, `MASTODON_CLIENT_SECRET`.
- **Étapes** : sur votre instance → Préférences → Développement → Nouvelle application → URL de redirection,
  scopes `write:statuses`, `write:media`, `read:accounts` → `.env` → redémarrez Postiz.
- **Doc** : https://docs.postiz.com/self-host/providers/mastodon

### Bluesky
- **Variables** : aucune.
- **Étapes** : Bluesky → Paramètres → **Mots de passe d'application** → créez-en un → dans Postiz,
  **Ajouter une chaîne → Bluesky** → identifiant (`nom.bsky.social`) + mot de passe d'application.

---

## 5. Sans Postiz

Vous pouvez utiliser CLIP & GO sans rien brancher : chaque clip rendu est téléchargeable en MP4 depuis la
bibliothèque, avec titre, légende et hashtags prêts à copier. La publication reste alors manuelle sur TikTok,
Reels et Shorts.

---

## 6. Dépannage Postiz

| Message | Cause / solution |
| --- | --- |
| `Postiz 401` / `Postiz 403` | Clé API invalide, ou offre Postiz Cloud sans accès API (Standard minimum). |
| `Postiz 404` | Mauvaise adresse : Cloud = `https://api.postiz.com`, self-hosted = `https://votre-domaine`. CLIP & GO ajoute `/public/v1` (Cloud) ou `/api/public/v1` (self-hosted). |
| « Aucune chaîne connectée » | Connectez au moins un réseau dans Postiz, puis cliquez sur **Actualiser** dans Publier. |
| « Chaîne désactivée » | Le jeton OAuth a expiré ou a été révoqué : reconnectez le réseau dans Postiz. |
| `Postiz 400` sur un réseau | Réglage du réseau refusé (ex. vidéo trop longue pour un Reel, format non accepté). Lisez le message renvoyé dans la file de publication. |
| Vidéo refusée par TikTok/YouTube | Compte non éligible ou app non auditée / non vérifiée (voir les notes ci-dessus). |
