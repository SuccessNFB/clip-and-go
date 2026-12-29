import type {
  AgentChatInput,
  AgentChatResponse,
  AgentPlan,
  AgentPlanInput,
  Campaign,
  CampaignBriefInput,
  CampaignDetail,
  CampaignFile,
  CampaignGenerateOptions,
  CampaignGeneration,
  Clip,
  ClipWithProject,
  Project,
  ProjectOptions,
  StatusInfo,
} from "../shared/types";

export class ApiError extends Error {
  status: number;
  data: unknown;
  constructor(message: string, status: number, data?: unknown) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

async function request<T>(path: string, opts: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(opts.headers || {});
  let body: BodyInit | undefined = opts.body ?? undefined;
  if (opts.json !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(opts.json);
  }
  let res: Response;
  try {
    res = await fetch(path, { ...opts, headers, body, credentials: "same-origin" });
  } catch {
    throw new ApiError("Connexion au serveur impossible. Vérifiez votre réseau.", 0);
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    // Session expirée ou cookie absent : retour à l'écran de connexion.
    if (res.status === 401 && !path.startsWith("/api/auth/login") && window.location.pathname !== "/login") {
      window.location.assign("/login");
    }
    const obj = data && typeof data === "object" ? (data as { error?: unknown; detail?: unknown }) : null;
    const msg =
      (obj && typeof obj.error === "string" && obj.error) ||
      (obj && typeof obj.detail === "string" && obj.detail) ||
      `Erreur ${res.status}`;
    throw new ApiError(msg, res.status, data);
  }
  return data as T;
}

export interface CreateProjectInput {
  title?: string;
  sourceType: "url";
  sourceUrl?: string;
  platform: string;
  style: string;
  language: string;
  clipCount: number;
  minDur: number;
  maxDur: number;
  engine: string;
  options: ProjectOptions;
}

export interface CreateProjectResponse {
  project: Project;
}

export interface ProjectDetail {
  project: Project;
  clips: Clip[];
}

export type { Campaign, CampaignDetail, CampaignFile };

export const api = {
  me: () => request<{ authed: boolean; appName: string }>("/api/auth/me"),
  login: (password: string) => request<{ ok: boolean }>("/api/auth/login", { method: "POST", json: { password } }),
  logout: () => request<{ ok: boolean }>("/api/auth/logout", { method: "POST", json: {} }),
  status: () => request<StatusInfo>("/api/status"),

  projects: {
    list: () => request<{ projects: Project[] }>("/api/projects"),
    create: (input: CreateProjectInput) => request<CreateProjectResponse>("/api/projects", { method: "POST", json: input }),
    get: (id: string) => request<ProjectDetail>(`/api/projects/${encodeURIComponent(id)}`),
    retry: (id: string) =>
      request<{ ok: boolean }>(`/api/projects/${encodeURIComponent(id)}/retry`, {
        method: "POST",
        json: {},
      }),
    recopy: (id: string, body: { clipId?: string; seed?: number } = {}) =>
      request<{ ok: boolean; clips: Clip[]; updated: number }>(`/api/projects/${encodeURIComponent(id)}/recopy`, {
        method: "POST",
        json: body,
      }),
    restyle: (id: string, body: { style: string }) =>
      request<{ ok: boolean; project: Project }>(`/api/projects/${encodeURIComponent(id)}/restyle`, {
        method: "POST",
        json: body,
      }),
  },

  agent: {
    plan: (input: AgentPlanInput) => request<{ plan: AgentPlan }>("/api/agent/plan", { method: "POST", json: input }),
    chat: (input: AgentChatInput) => request<AgentChatResponse>("/api/agent/chat", { method: "POST", json: input }),
  },

  clips: {
    list: () => request<{ clips: ClipWithProject[] }>("/api/clips"),
    patch: (id: string, patch: Partial<Pick<Clip, "title" | "hook" | "caption" | "description" | "hashtags">>) =>
      request<{ clip: Clip }>(`/api/clips/${encodeURIComponent(id)}`, { method: "PATCH", json: patch }),
    remove: (id: string) => request<{ ok: boolean }>(`/api/clips/${encodeURIComponent(id)}`, { method: "DELETE" }),
  },

  campaigns: {
    list: () => request<{ campaigns: Campaign[] }>("/api/campaigns"),
    create: (input: CampaignBriefInput & { name: string }) =>
      request<{ campaign: Campaign }>("/api/campaigns", { method: "POST", json: input }),
    get: (id: string) => request<CampaignDetail>(`/api/campaigns/${encodeURIComponent(id)}`),
    update: (id: string, input: CampaignBriefInput) =>
      request<{ campaign: Campaign }>(`/api/campaigns/${encodeURIComponent(id)}`, { method: "PUT", json: input }),
    remove: (id: string) => request<{ ok: boolean }>(`/api/campaigns/${encodeURIComponent(id)}`, { method: "DELETE" }),
    generate: (id: string, options: CampaignGenerateOptions = {}) =>
      request<{ ok: boolean; generation: CampaignGeneration; campaign: Campaign; dispatch?: { ok: boolean; detail?: string } }>(
        `/api/campaigns/${encodeURIComponent(id)}/generate`,
        { method: "POST", json: options },
      ),
    addFile: (id: string, body: { folder: string; name: string; size: number }) =>
      request<{ file: CampaignFile; upload: { chunkSize: number; chunks: number; chunkUrl: string } }>(
        `/api/campaigns/${encodeURIComponent(id)}/files`,
        { method: "POST", json: body },
      ),
    removeFile: (id: string, fileId: string) =>
      request<{ ok: boolean }>(`/api/campaigns/${encodeURIComponent(id)}/files/${encodeURIComponent(fileId)}`, {
        method: "DELETE",
      }),
  },
};

/** Envoie un fichier (image, vidéo, audio) dans le dossier raw/, refs/ ou proofs/ d'une campagne. */
export async function uploadCampaignFile(
  campaignId: string,
  folder: string,
  file: File,
  onProgress: (pct: number) => void,
): Promise<CampaignFile> {
  const created = await api.campaigns.addFile(campaignId, { folder, name: file.name, size: file.size });
  const { file: meta, upload } = created;
  const dropPending = () =>
    request<{ ok: boolean }>(
      `/api/campaigns/${encodeURIComponent(campaignId)}/files/${encodeURIComponent(meta.id)}`,
      { method: "DELETE" },
    ).catch(() => undefined);
  for (let i = 0; i < upload.chunks; i++) {
    const start = i * upload.chunkSize;
    const blob = file.slice(start, Math.min(file.size, start + upload.chunkSize));
    let tries = 0;
    for (;;) {
      try {
        await request<{ ok: boolean }>(
          `/api/campaigns/${encodeURIComponent(campaignId)}/files/${encodeURIComponent(meta.id)}/chunks/${i}`,
          { method: "PUT", body: blob, headers: { "content-type": "application/octet-stream" } },
        );
        break;
      } catch (e) {
        tries++;
        if (tries >= 3 || (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 408)) {
          await dropPending();
          throw e;
        }
        await new Promise((r) => setTimeout(r, 1200 * tries));
      }
    }
    onProgress(Math.round(((i + 1) / upload.chunks) * 92));
  }
  try {
    const done = await request<{ file: CampaignFile }>(
      `/api/campaigns/${encodeURIComponent(campaignId)}/files/${encodeURIComponent(meta.id)}/complete`,
      { method: "POST", json: {} },
    );
    onProgress(100);
    return done.file;
  } catch (e) {
    await dropPending();
    throw e;
  }
}
