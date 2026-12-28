// Client Postiz (API publique v1) — compatible Postiz Cloud et self-hosted.
// Doc : https://docs.postiz.com/public-api — cloud: https://api.postiz.com/public/v1
// self-hosted: https://<domaine>/api/public/v1

import type { PostizIntegration } from "../shared/types";
import { safeJsonParse } from "./util";

export interface PostizConfig {
  base: string;
  key: string;
}

export function resolvePostizBase(input: string): string {
  let raw = String(input || "").trim();
  if (!raw) raw = "https://api.postiz.com";
  if (/\s/.test(raw)) throw new Error("Adresse Postiz invalide : pas d'espace dans l'URL.");
  const scheme = raw.match(/^([a-z][a-z0-9+.-]*):\/\//i);
  if (scheme && !/^https?$/i.test(scheme[1])) {
    throw new Error("Adresse Postiz invalide : utilisez une adresse https:// (ou http:// en local).");
  }
  if (!scheme) raw = `https://${raw}`;
  raw = raw.replace(/\/+$/, "");
  if (/\/public\/v1$/i.test(raw)) {
    let already: URL;
    try {
      already = new URL(raw);
    } catch {
      throw new Error("Adresse Postiz invalide.");
    }
    if (!already.hostname) throw new Error("Adresse Postiz invalide.");
    return raw;
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Adresse Postiz invalide.");
  }
  if (!url.hostname || !url.hostname.includes(".") && url.hostname !== "localhost") {
    throw new Error("Adresse Postiz invalide : indiquez le domaine de votre instance (ex. https://postiz.mondomaine.com).");
  }
  if (url.hostname === "api.postiz.com") return `${url.origin}/public/v1`;
  return `${raw}/api/public/v1`;
}

async function postizFetch(
  cfg: PostizConfig,
  path: string,
  init: RequestInit = {},
): Promise<unknown> {
  const url = `${cfg.base.replace(/\/+$/, "")}${path}`;
  const headers = new Headers(init.headers || {});
  headers.set("Authorization", cfg.key);
  if (!(init.body instanceof FormData) && init.body && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers });
  } catch (e) {
    throw new Error(
      `Impossible de joindre Postiz (${cfg.base}). Vérifiez l'URL de votre instance. ${(e as Error).message}`,
    );
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const msg = extractPostizError(data) || `Erreur Postiz (${res.status})`;
    throw new Error(`Postiz ${res.status} : ${msg}`);
  }
  return data;
}

function extractPostizError(data: unknown): string {
  if (!data) return "";
  if (typeof data === "string") return data.slice(0, 300);
  const d = data as Record<string, unknown>;
  if (typeof d.message === "string") return d.message;
  if (typeof d.msg === "string") return d.msg;
  if (typeof d.error === "string") return d.error;
  if (Array.isArray(d.message)) return d.message.join(", ");
  if (d.error && typeof d.error === "object") {
    const e = d.error as Record<string, unknown>;
    if (typeof e.message === "string") return e.message;
  }
  return JSON.stringify(data).slice(0, 300);
}

export async function listIntegrations(cfg: PostizConfig): Promise<PostizIntegration[]> {
  const data = await postizFetch(cfg, "/integrations", { method: "GET" });
  const list = Array.isArray(data) ? data : ((data as { integrations?: unknown })?.integrations ?? []);
  if (!Array.isArray(list)) return [];
  return list
    .filter((i): i is Record<string, unknown> => !!i && typeof i === "object")
    .map((i) => ({
      id: String(i.id ?? ""),
      name: String(i.name ?? i.identifier ?? "Chaîne"),
      identifier: String(i.identifier ?? ""),
      picture: typeof i.picture === "string" ? i.picture : undefined,
      disabled: Boolean(i.disabled),
      customer:
        i.customer && typeof i.customer === "object"
          ? {
              id: String((i.customer as Record<string, unknown>).id ?? ""),
              name: String((i.customer as Record<string, unknown>).name ?? ""),
            }
          : undefined,
    }))
    .filter((i) => i.id);
}

export async function uploadMedia(
  cfg: PostizConfig,
  videoUrl: string,
  filename: string,
): Promise<{ id: string; path: string }> {
  const mediaRes = await fetch(videoUrl);
  if (!mediaRes.ok) {
    throw new Error(`Impossible de récupérer le clip à envoyer (${mediaRes.status})`);
  }
  const blob = await mediaRes.blob();
  const form = new FormData();
  form.append("file", new File([blob], filename, { type: "video/mp4" }));
  form.append("adjust", "false");
  const data = (await postizFetch(cfg, "/upload", { method: "POST", body: form })) as Record<
    string,
    unknown
  >;
  const id = typeof data?.id === "string" ? data.id : "";
  const path = typeof data?.path === "string" ? data.path : "";
  if (!id || !path) {
    throw new Error("Postiz n'a pas renvoyé de média valide après l'upload");
  }
  return { id, path };
}

export interface ProviderSettingsInput {
  provider: string;
  title: string;
  hashtags: string[];
}

export function providerSettings({ provider, title, hashtags }: ProviderSettingsInput): Record<string, unknown> {
  const p = provider.toLowerCase();
  const cleanTitle = String(title || "Clip").replace(/\s+/g, " ").trim();
  const tags = hashtags.map((t) => t.replace(/^#/, "").trim()).filter(Boolean);
  switch (p) {
    case "tiktok":
    case "tiktok-business":
      return {
        __type: p,
        title: cleanTitle.slice(0, 90),
        privacy_level: "PUBLIC_TO_EVERYONE",
        duet: true,
        stitch: true,
        comment: true,
        autoAddMusic: "no",
        brand_content_toggle: false,
        brand_organic_toggle: false,
        video_made_with_ai: false,
        content_posting_method: "DIRECT_POST",
      };
    case "youtube": {
      // YouTube limite l'ensemble des tags à 500 caractères.
      const ytTags: { value: string; label: string }[] = [];
      let len = 0;
      for (const t of tags) {
        const add = t.length + (/\s/.test(t) ? 2 : 0);
        if (len + add > 480) break;
        len += add;
        ytTags.push({ value: t, label: t });
      }
      return {
        __type: "youtube",
        title: cleanTitle.slice(0, 100),
        type: "public",
        selfDeclaredMadeForKids: "no",
        tags: ytTags,
        made_with_ai: false,
      };
    }
    case "instagram":
    case "instagram-standalone":
      return {
        __type: p,
        post_type: "post",
        collaborators: [],
        made_with_ai: false,
        paid_partnership: false,
      };
    case "x":
      return { __type: "x", who_can_reply_post: "everyone" };
    case "linkedin":
    case "linkedin-page":
      return { __type: p, post_as_images_carousel: false };
    case "facebook":
      return { __type: "facebook", post_type: "post", made_with_ai: false, title: cleanTitle.slice(0, 120) };
    case "threads":
      return { __type: "threads", made_with_ai: false };
    case "bluesky":
    case "telegram":
    case "mastodon":
    case "nostr":
    case "vk":
      return { __type: p };
    default:
      return { __type: provider };
  }
}

export async function createPostizPost(
  cfg: PostizConfig,
  args: {
    integrationId: string;
    provider: string;
    content: string;
    media: { id: string; path: string };
    title: string;
    hashtags: string[];
    scheduledAt?: string | null;
  },
): Promise<unknown> {
  const when = args.scheduledAt ? new Date(args.scheduledAt) : new Date();
  if (Number.isNaN(when.getTime())) throw new Error("Date de publication invalide");
  const body = {
    type: args.scheduledAt ? "schedule" : "now",
    date: when.toISOString(),
    shortLink: false,
    tags: [],
    posts: [
      {
        integration: { id: args.integrationId },
        value: [
          {
            content: args.content,
            image: [{ id: args.media.id, path: args.media.path }],
          },
        ],
        settings: providerSettings({
          provider: args.provider,
          title: args.title,
          hashtags: args.hashtags,
        }),
      },
    ],
  };
  return postizFetch(cfg, "/posts", { method: "POST", body: JSON.stringify(body) });
}

export function parsePostizIds(res: unknown): string {
  try {
    if (Array.isArray(res)) {
      const ids = res
        .map((r) => (r && typeof r === "object" ? (r as Record<string, unknown>).postId ?? (r as Record<string, unknown>).id : null))
        .filter(Boolean);
      if (ids.length) return JSON.stringify(ids);
    }
    if (res && typeof res === "object") {
      const r = res as Record<string, unknown>;
      if (r.postId || r.id) return JSON.stringify([r.postId ?? r.id]);
      if (Array.isArray(r.posts)) return JSON.stringify(r.posts.map((p: Record<string, unknown>) => p.postId ?? p.id).filter(Boolean));
    }
  } catch {
    // ignore
  }
  return safeJsonParse<string>("[]", "[]");
}
