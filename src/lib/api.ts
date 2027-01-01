import type {
  AgentActivityItem,
  AgentChatInput,
  AgentChatResponse,
  AgentConversation,
  AgentConversationMessage,
  AgentFeedbackRating,
  AgentInsightSummary,
  AgentLaunchRecord,
  AgentMemoryProfile,
  AgentPlan,
  AgentPlanInput,
  AgentStreamEvent,
  AutomationConfigInput,
  AutomationNotification,
  AutomationRunResult,
  AutomationState,
  Campaign,
  CampaignBriefInput,
  CampaignDetail,
  CampaignFile,
  CampaignGenerateOptions,
  CampaignGeneration,
  Clip,
  ClipAssistResult,
  ClipEditInput,
  ClipMontageOptions,
  ClipWithProject,
  DriveImportAllResult,
  DriveScan,
  Project,
  ProjectAssembly,
  ProjectLive,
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

export async function request<T>(path: string, opts: RequestInit & { json?: unknown } = {}): Promise<T> {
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
  /** Studio live : faits réels de l'édition en cours (rushs, transcription, copy, montage). */
  live?: ProjectLive | null;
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
    assembly: (id: string) => request<{ assembly: ProjectAssembly }>(`/api/projects/${encodeURIComponent(id)}/assembly`),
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

  drive: {
    scan: (url: string, opts: { readBriefs?: boolean; fresh?: boolean } = {}) =>
      request<{ drive: DriveScan }>("/api/drive/scan", { method: "POST", json: { url, ...opts } }),
  },

  agent: {
    plan: (input: AgentPlanInput) => request<{ plan: AgentPlan }>("/api/agent/plan", { method: "POST", json: input }),
    chat: (input: AgentChatInput) => request<AgentChatResponse>("/api/agent/chat", { method: "POST", json: input }),
    conversations: {
      list: () => request<{ conversations: AgentConversation[] }>("/api/agent/conversations"),
      create: (body: { title?: string; projectId?: string; campaignId?: string } = {}) =>
        request<{ conversation: AgentConversation }>("/api/agent/conversations", { method: "POST", json: body }),
      get: (id: string) =>
        request<{ conversation: AgentConversation; messages: AgentConversationMessage[] }>(
          `/api/agent/conversations/${encodeURIComponent(id)}`,
        ),
      patch: (id: string, body: { title?: string; projectId?: string | null; campaignId?: string | null }) =>
        request<{ conversation: AgentConversation }>(`/api/agent/conversations/${encodeURIComponent(id)}`, {
          method: "PATCH",
          json: body,
        }),
      remove: (id: string) =>
        request<{ ok: boolean }>(`/api/agent/conversations/${encodeURIComponent(id)}`, { method: "DELETE" }),
    },
    memory: () => request<{ memory: AgentMemoryProfile }>("/api/agent/memory"),
    forget: () => request<{ ok: boolean; memory: AgentMemoryProfile }>("/api/agent/memory", { method: "DELETE" }),
    insights: () => request<{ insights: AgentInsightSummary }>("/api/agent/insights"),
    recordLaunch: (input: {
      projectId?: string | null;
      campaignId?: string | null;
      title: string;
      request?: string;
      style: string;
      platform: string;
      minDur?: number;
      maxDur?: number;
      brandName?: string;
      brandCategory?: string;
      sound?: string;
      conversationId?: string | null;
    }) => request<{ ok: boolean; launch: AgentLaunchRecord }>("/api/agent/launches", { method: "POST", json: input }),
    feedback: (input: {
      launchId?: string;
      projectId?: string;
      rating: AgentFeedbackRating;
      note?: string;
      views?: number | null;
      sound?: string;
    }) => request<{ ok: boolean; insights: AgentInsightSummary }>("/api/agent/feedback", { method: "POST", json: input }),
  },

  clips: {
    list: () => request<{ clips: ClipWithProject[] }>("/api/clips"),
    get: (id: string) => request<{ clip: Clip }>(`/api/clips/${encodeURIComponent(id)}`),
    patch: (id: string, patch: Partial<Pick<Clip, "title" | "hook" | "caption" | "description" | "hashtags">>) =>
      request<{ clip: Clip }>(`/api/clips/${encodeURIComponent(id)}`, { method: "PATCH", json: patch }),
    remove: (id: string) => request<{ ok: boolean }>(`/api/clips/${encodeURIComponent(id)}`, { method: "DELETE" }),
    assist: (id: string, message: string) =>
      request<ClipAssistResult>(`/api/clips/${encodeURIComponent(id)}/assist`, { method: "POST", json: { message } }),
    edit: (id: string, edits: ClipEditInput) =>
      request<{ ok: boolean; queued: boolean; reply: string; clip: Clip }>(`/api/clips/${encodeURIComponent(id)}/edit`, {
        method: "POST",
        json: edits,
      }),
    telegram: (id: string) =>
      request<{ ok: boolean; mode: "video" | "message"; warning?: string | null }>(
        `/api/clips/${encodeURIComponent(id)}/telegram`,
        { method: "POST", json: {} },
      ),
    options: (id: string) =>
      request<{ options: ClipMontageOptions }>(`/api/clips/${encodeURIComponent(id)}/options`),
  },

  automation: {
    get: () => request<AutomationState>("/api/automation"),
    update: (input: AutomationConfigInput) =>
      request<{ ok: boolean; state: AutomationState }>("/api/automation", { method: "PATCH", json: input }),
    setCampaign: (id: string, active: boolean) =>
      request<{ ok: boolean; state: AutomationState }>(`/api/automation/campaigns/${encodeURIComponent(id)}`, {
        method: "POST",
        json: { active },
      }),
    run: () =>
      request<{ ok: boolean; result: AutomationRunResult; state: AutomationState }>("/api/automation/run", {
        method: "POST",
        json: {},
      }),
    test: () =>
      request<{ ok: boolean; notification: AutomationNotification; state: AutomationState }>("/api/automation/test", {
        method: "POST",
        json: {},
      }),
  },

  campaigns: {
    list: () => request<{ campaigns: Campaign[] }>("/api/campaigns"),
    create: (input: CampaignBriefInput & { name: string }) =>
      request<{ campaign: Campaign }>("/api/campaigns", { method: "POST", json: input }),
    get: (id: string) => request<CampaignDetail>(`/api/campaigns/${encodeURIComponent(id)}`),
    clips: (id: string) =>
      request<{ clips: ClipWithProject[] }>(`/api/campaigns/${encodeURIComponent(id)}/clips`),
    update: (id: string, input: CampaignBriefInput) =>
      request<{ campaign: Campaign }>(`/api/campaigns/${encodeURIComponent(id)}`, { method: "PUT", json: input }),
    remove: (id: string) => request<{ ok: boolean }>(`/api/campaigns/${encodeURIComponent(id)}`, { method: "DELETE" }),
    setPaused: (id: string, paused: boolean) =>
      request<{ ok: boolean; campaign: Campaign }>(`/api/campaigns/${encodeURIComponent(id)}/pause`, {
        method: "POST",
        json: { paused },
      }),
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
    importAllDrive: (id: string, body: { url: string; fresh?: boolean }) =>
      request<DriveImportAllResult>(`/api/campaigns/${encodeURIComponent(id)}/drive/import-all`, { method: "POST", json: body }),
  },
};

/**
 * Conversation avec Clipio en temps réel : lit le flux NDJSON du serveur
 * (meta → delta* → done) et transmet chaque fragment de texte dès qu'il arrive.
 */
export interface AgentStreamHandlers {
  onMeta?: (event: Extract<AgentStreamEvent, { type: "meta" }>) => void;
  onDelta?: (text: string, full: string) => void;
  /** Étape de l'activité de l'agent : à créer ou à mettre à jour (même id). */
  onActivity?: (item: AgentActivityItem) => void;
  /** Mémoire enrichie par le modèle après coup (l'interface est déjà débloquée par `done`). */
  onMemory?: (memory: AgentMemoryProfile) => void;
  signal?: AbortSignal;
}

export async function streamAgentChat(
  input: AgentChatInput,
  handlers: AgentStreamHandlers = {},
): Promise<AgentChatResponse> {
  let res: Response;
  try {
    res = await fetch("/api/agent/chat/stream", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/x-ndjson" },
      body: JSON.stringify(input),
      credentials: "same-origin",
      signal: handlers.signal,
    });
  } catch (e) {
    if ((e as Error)?.name === "AbortError") throw e;
    throw new ApiError("Connexion au serveur impossible. Vérifiez votre réseau.", 0);
  }
  if (!res.ok) {
    if (res.status === 401 && window.location.pathname !== "/login") {
      window.location.assign("/login");
    }
    const raw = await res.text().catch(() => "");
    let data: unknown = null;
    try {
      data = raw ? JSON.parse(raw) : null;
    } catch {
      data = raw;
    }
    const obj = data && typeof data === "object" ? (data as { error?: unknown; detail?: unknown }) : null;
    const msg =
      (obj && typeof obj.error === "string" && obj.error) ||
      (obj && typeof obj.detail === "string" && obj.detail) ||
      `Erreur ${res.status}`;
    throw new ApiError(msg, res.status, data);
  }
  if (!res.body) throw new ApiError("Flux de réponse indisponible.", 500);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  return await new Promise<AgentChatResponse>((resolve, reject) => {
    let buffer = "";
    let full = "";
    let settled = false;
    let completed = false;
    let streamError = "";
    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      reject(new ApiError(message, 500));
    };
    const handleLine = (line: string) => {
      const text = line.trim();
      if (!text) return;
      let event: AgentStreamEvent;
      try {
        event = JSON.parse(text) as AgentStreamEvent;
      } catch {
        return;
      }
      if (event.type === "meta") {
        handlers.onMeta?.(event);
      } else if (event.type === "activity") {
        handlers.onActivity?.(event.item);
      } else if (event.type === "delta") {
        if (!event.text) return;
        full += event.text;
        handlers.onDelta?.(event.text, full);
      } else if (event.type === "done") {
        completed = true;
        const response = { ...event.response, reply: event.response.reply || full };
        if (!settled) {
          settled = true;
          // L'interface est débloquée dès `done` ; le flux continue en arrière-plan pour `memory`.
          resolve(response);
        }
      } else if (event.type === "memory") {
        handlers.onMemory?.(event.memory);
      } else if (event.type === "error") {
        streamError = event.error || "Erreur de l'agent.";
        if (!completed) fail(streamError);
      }
    };
    const pump = async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? "";
          for (const line of lines) handleLine(line);
        }
        buffer += decoder.decode();
        if (buffer.trim()) handleLine(buffer);
        if (!completed) fail(streamError || "La réponse de Clipio s'est interrompue.");
      } catch (e) {
        if (!completed) fail((e as Error)?.message || "La réponse de Clipio s'est interrompue.");
      } finally {
        try {
          reader.releaseLock();
        } catch {
          // Lecteur déjà libéré.
        }
      }
    };
    void pump();
  });
}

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
