import type {
  AgentPlan,
  AgentPlanInput,
  Campaign,
  CampaignBriefInput,
  CampaignDetail,
  CampaignFile,
  CampaignGeneration,
  Clip,
  ClipWithProject,
  PostizIntegration,
  Project,
  ProjectOptions,
  ScheduledPost,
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
  sourceType: "url" | "upload";
  sourceUrl?: string;
  fileName?: string;
  fileSize?: number;
  platform: string;
  style: string;
  language: string;
  clipCount: number;
  minDur: number;
  maxDur: number;
  engine: string;
  options: ProjectOptions;
}

export interface DispatchResult {
  ok: boolean;
  detail?: string;
  mode?: "cloud";
}

export interface CreateProjectResponse {
  project: Project;
  upload: { chunkSize: number; chunks: number; chunkUrl: string } | null;
  dispatch?: DispatchResult;
}

export interface ProjectDetail {
  project: Project;
  clips: Clip[];
  upload: { chunkSize: number; chunks: number; chunkUrl: string } | null;
}

export interface SettingsResponse {
  postizBase: string;
  hasPostizKey: boolean;
  channels: PostizIntegration[];
  lastPostizTest: number | null;
  hasYtCookies: boolean;
  ytCookiesUpdatedAt: number | null;
}

export type { Campaign, CampaignDetail, CampaignFile };

export const api = {
  me: () => request<{ authed: boolean; appName: string }>("/api/auth/me"),
  login: (password: string) => request<{ ok: boolean }>("/api/auth/login", { method: "POST", json: { password } }),
  logout: () => request<{ ok: boolean }>("/api/auth/logout", { method: "POST", json: {} }),
  publicStatus: () =>
    request<{ appName: string; runnerOnline: boolean; stats: { projects: number; clips: number } }>("/api/public/status"),
  status: () => request<StatusInfo>("/api/status"),
  dispatch: () => request<DispatchResult>("/api/dispatch", { method: "POST", json: {} }),

  projects: {
    list: () => request<{ projects: Project[] }>("/api/projects"),
    create: (input: CreateProjectInput) => request<CreateProjectResponse>("/api/projects", { method: "POST", json: input }),
    get: (id: string) => request<ProjectDetail>(`/api/projects/${encodeURIComponent(id)}`),
    remove: (id: string) => request<{ ok: boolean }>(`/api/projects/${encodeURIComponent(id)}`, { method: "DELETE" }),
    retry: (id: string) =>
      request<{ ok: boolean; dispatch?: DispatchResult }>(`/api/projects/${encodeURIComponent(id)}/retry`, {
        method: "POST",
        json: {},
      }),
    completeUpload: (id: string) =>
      request<{ ok: boolean; project: Project; dispatch?: DispatchResult }>(
        `/api/projects/${encodeURIComponent(id)}/upload/complete`,
        { method: "POST", json: {} },
      ),
    recopy: (id: string, body: { clipId?: string; seed?: number } = {}) =>
      request<{ ok: boolean; clips: Clip[]; updated: number }>(`/api/projects/${encodeURIComponent(id)}/recopy`, {
        method: "POST",
        json: body,
      }),
  },

  agent: {
    plan: (input: AgentPlanInput) => request<{ plan: AgentPlan }>("/api/agent/plan", { method: "POST", json: input }),
  },

  clips: {
    list: () => request<{ clips: ClipWithProject[] }>("/api/clips"),
    patch: (id: string, patch: Partial<Pick<Clip, "title" | "hook" | "caption" | "description" | "hashtags">>) =>
      request<{ clip: Clip }>(`/api/clips/${encodeURIComponent(id)}`, { method: "PATCH", json: patch }),
    remove: (id: string) => request<{ ok: boolean }>(`/api/clips/${encodeURIComponent(id)}`, { method: "DELETE" }),
  },

  settings: {
    get: () => request<SettingsResponse>("/api/settings"),
    put: (body: {
      postizBase?: string;
      postizKey?: string;
      clearPostizKey?: boolean;
      ytCookiesText?: string;
      clearYtCookies?: boolean;
    }) => request<SettingsResponse>("/api/settings", { method: "PUT", json: body }),
  },

  postiz: {
    test: (body: { postizBase?: string; postizKey?: string }) =>
      request<{ ok: boolean; base: string; channels: PostizIntegration[] }>("/api/postiz/test", { method: "POST", json: body }),
    schedule: (body: { clipId: string; integrationId: string; content: string; scheduledAt?: string | null }) =>
      request<{ ok: boolean; id: string }>("/api/postiz/schedule", { method: "POST", json: body }),
  },

  posts: {
    list: () => request<{ posts: ScheduledPost[] }>("/api/posts"),
  },

  campaigns: {
    list: () => request<{ campaigns: Campaign[] }>("/api/campaigns"),
    create: (input: CampaignBriefInput & { name: string }) =>
      request<{ campaign: Campaign }>("/api/campaigns", { method: "POST", json: input }),
    get: (id: string) => request<CampaignDetail>(`/api/campaigns/${encodeURIComponent(id)}`),
    update: (id: string, input: CampaignBriefInput) =>
      request<{ campaign: Campaign }>(`/api/campaigns/${encodeURIComponent(id)}`, { method: "PUT", json: input }),
    remove: (id: string) => request<{ ok: boolean }>(`/api/campaigns/${encodeURIComponent(id)}`, { method: "DELETE" }),
    generate: (id: string) =>
      request<{ ok: boolean; generation: CampaignGeneration; campaign: Campaign; dispatch?: DispatchResult }>(
        `/api/campaigns/${encodeURIComponent(id)}/generate`,
        { method: "POST", json: {} },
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

export async function uploadFileChunks(
  projectId: string,
  file: File,
  chunkSize: number,
  chunks: number,
  onProgress: (pct: number) => void,
): Promise<void> {
  for (let i = 0; i < chunks; i++) {
    const start = i * chunkSize;
    const end = Math.min(file.size, start + chunkSize);
    const blob = file.slice(start, end);
    let tries = 0;
    for (;;) {
      try {
        await request<{ ok: boolean }>(`/api/projects/${encodeURIComponent(projectId)}/upload/${i}`, {
          method: "PUT",
          body: blob,
          headers: { "content-type": "application/octet-stream" },
        });
        break;
      } catch (e) {
        tries++;
        if (tries >= 3 || (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 408)) throw e;
        await new Promise((r) => setTimeout(r, 1200 * tries));
      }
    }
    onProgress(Math.round(((i + 1) / chunks) * 100));
  }
}
