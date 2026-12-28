// Libellés des réseaux Postiz, partagés entre la modale de publication et la page Publier.

const PROVIDER_LABELS: Record<string, string> = {
  tiktok: "TikTok",
  "tiktok-business": "TikTok Business",
  instagram: "Instagram",
  "instagram-standalone": "Instagram",
  facebook: "Facebook",
  youtube: "YouTube",
  x: "X (Twitter)",
  linkedin: "LinkedIn",
  "linkedin-page": "LinkedIn Page",
  threads: "Threads",
  pinterest: "Pinterest",
  bluesky: "Bluesky",
  telegram: "Telegram",
  reddit: "Reddit",
  mastodon: "Mastodon",
  discord: "Discord",
  slack: "Slack",
};

export function providerLabel(identifier?: string | null): string {
  if (!identifier) return "Réseau";
  return PROVIDER_LABELS[identifier] || identifier;
}

export function providerInitials(identifier?: string | null): string {
  return providerLabel(identifier).replace(/[^A-Za-zÀ-ÿ]/g, "").slice(0, 2).toUpperCase() || "SO";
}
