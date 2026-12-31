// Conversations persistantes avec Clipio : chaque échange est enregistré (messages, état du
// plan, proposition, marque, veille) pour reprendre la discussion à tout moment, sur n'importe
// quel appareil. Tables créées à la demande (comme learning/memory/live), sans migration.

import type { Bindings } from "./env";
import type {
  AgentActivityItem,
  AgentChatChoice,
  AgentConversationState,
  AgentProposal,
  AgentTrendBrief,
  BrandKit,
} from "../shared/types";
import { nowMs, safeJsonParse, str } from "./util";

const ensured = new WeakSet<object>();

async function ensureTables(env: Bindings): Promise<void> {
  const key = env.DB as unknown as object;
  if (ensured.has(key)) return;
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS agent_conversations (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      project_id TEXT,
      campaign_id TEXT,
      state_json TEXT,
      created_at DOUBLE PRECISION NOT NULL,
      updated_at DOUBLE PRECISION NOT NULL
    )`,
  ).run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS agent_messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      role TEXT NOT NULL,
      text TEXT NOT NULL,
      data_json TEXT,
      created_at DOUBLE PRECISION NOT NULL
    )`,
  ).run();
  await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_agent_messages_conv ON agent_messages (conversation_id, created_at)").run();
  ensured.add(key);
}

export interface ConversationMessageData {
  proposal?: AgentProposal;
  brand?: BrandKit;
  trends?: AgentTrendBrief;
  choices?: AgentChatChoice[];
  brain?: "live" | "local";
  activity?: AgentActivityItem[];
}

export interface AgentConversationRow {
  id: string;
  title: string;
  projectId: string | null;
  campaignId: string | null;
  state: AgentConversationState | null;
  createdAt: number;
  updatedAt: number;
  messageCount?: number;
  lastMessage?: string;
}

export interface AgentConversationMessage {
  id: string;
  conversationId: string;
  role: "user" | "assistant";
  text: string;
  data?: ConversationMessageData | null;
  createdAt: number;
}

function newId(prefix: string): string {
  const rnd = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rnd}`;
}

function cleanTitle(raw: unknown): string {
  const t = str(raw).replace(/\s+/g, " ").trim();
  return t ? t.slice(0, 90) : "Nouvelle conversation";
}

function titleFromMessage(message: string): string {
  const firstLine = String(message || "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!firstLine) return "Nouvelle conversation";
  return firstLine.length > 58 ? `${firstLine.slice(0, 57).trimEnd()}…` : firstLine;
}

function mapConversation(row: Record<string, unknown>): AgentConversationRow {
  return {
    id: String(row.id ?? ""),
    title: cleanTitle(row.title),
    projectId: row.project_id ? String(row.project_id) : null,
    campaignId: row.campaign_id ? String(row.campaign_id) : null,
    state: safeJsonParse<AgentConversationState | null>(row.state_json as string | null, null),
    createdAt: Number(row.created_at ?? 0),
    updatedAt: Number(row.updated_at ?? 0),
    ...(row.message_count != null ? { messageCount: Number(row.message_count) } : {}),
    ...(row.last_message != null ? { lastMessage: str(row.last_message).slice(0, 140) } : {}),
  };
}

function mapMessage(row: Record<string, unknown>): AgentConversationMessage {
  const data = safeJsonParse<ConversationMessageData | null>((row.data_json as string | null) ?? null, null);
  return {
    id: String(row.id ?? ""),
    conversationId: String(row.conversation_id ?? ""),
    role: row.role === "assistant" ? "assistant" : "user",
    text: String(row.text ?? ""),
    data: data && typeof data === "object" ? data : null,
    createdAt: Number(row.created_at ?? 0),
  };
}

export async function listConversations(env: Bindings, limit = 40): Promise<AgentConversationRow[]> {
  try {
    await ensureTables(env);
    const { results } = await env.DB.prepare(
      `SELECT c.id, c.title, c.project_id, c.campaign_id, c.created_at, c.updated_at,
        (SELECT COUNT(*) FROM agent_messages m WHERE m.conversation_id = c.id) AS message_count,
        (SELECT m.text FROM agent_messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message
       FROM agent_conversations c
       WHERE EXISTS (SELECT 1 FROM agent_messages m WHERE m.conversation_id = c.id)
       ORDER BY c.updated_at DESC
       LIMIT ?`,
    )
      .bind(Math.max(1, Math.min(100, limit)))
      .all<Record<string, unknown>>();
    return (results || []).map(mapConversation);
  } catch {
    return [];
  }
}

export async function getConversation(
  env: Bindings,
  id: string,
  opts: { maxMessages?: number } = {},
): Promise<{ conversation: AgentConversationRow; messages: AgentConversationMessage[] } | null> {
  try {
    await ensureTables(env);
    const row = await env.DB.prepare(
      `SELECT c.id, c.title, c.project_id, c.campaign_id, c.state_json, c.created_at, c.updated_at,
        (SELECT COUNT(*) FROM agent_messages m WHERE m.conversation_id = c.id) AS message_count
       FROM agent_conversations c WHERE c.id = ?`,
    )
      .bind(id)
      .first<Record<string, unknown>>();
    if (!row) return null;
    const { results } = await env.DB.prepare(
      "SELECT id, conversation_id, role, text, data_json, created_at FROM agent_messages WHERE conversation_id = ? ORDER BY created_at ASC LIMIT ?",
    )
      .bind(id, Math.max(1, Math.min(400, opts.maxMessages ?? 200)))
      .all<Record<string, unknown>>();
    return { conversation: mapConversation(row), messages: (results || []).map(mapMessage) };
  } catch {
    return null;
  }
}

export async function createConversation(
  env: Bindings,
  input: { title?: string; projectId?: string | null; campaignId?: string | null; state?: AgentConversationState | null } = {},
): Promise<AgentConversationRow> {
  await ensureTables(env);
  const now = nowMs();
  const conv: AgentConversationRow = {
    id: newId("conv"),
    title: cleanTitle(input.title),
    projectId: input.projectId ? String(input.projectId) : null,
    campaignId: input.campaignId ? String(input.campaignId) : null,
    state: input.state ?? null,
    createdAt: now,
    updatedAt: now,
  };
  await env.DB.prepare(
    "INSERT INTO agent_conversations (id, title, project_id, campaign_id, state_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(conv.id, conv.title, conv.projectId, conv.campaignId, conv.state ? JSON.stringify(conv.state) : null, now, now)
    .run();
  return conv;
}

export async function updateConversation(
  env: Bindings,
  id: string,
  patch: {
    title?: string;
    projectId?: string | null;
    campaignId?: string | null;
    state?: AgentConversationState | null;
    touch?: boolean;
  },
): Promise<AgentConversationRow | null> {
  await ensureTables(env);
  const cur = await getConversation(env, id, { maxMessages: 1 });
  if (!cur) return null;
  const conv = cur.conversation;
  const now = nowMs();
  const title = patch.title !== undefined ? cleanTitle(patch.title) : conv.title;
  const projectId = patch.projectId !== undefined ? patch.projectId : conv.projectId;
  const campaignId = patch.campaignId !== undefined ? patch.campaignId : conv.campaignId;
  const state = patch.state !== undefined ? patch.state : conv.state;
  const updatedAt = patch.touch === false ? conv.updatedAt : now;
  await env.DB.prepare(
    "UPDATE agent_conversations SET title=?, project_id=?, campaign_id=?, state_json=?, updated_at=? WHERE id=?",
  )
    .bind(title, projectId, campaignId, state ? JSON.stringify(state) : null, updatedAt, id)
    .run();
  return { ...conv, title, projectId, campaignId, state, updatedAt };
}

export async function deleteConversation(env: Bindings, id: string): Promise<boolean> {
  await ensureTables(env);
  const cur = await getConversation(env, id, { maxMessages: 1 });
  if (!cur) return false;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM agent_messages WHERE conversation_id = ?").bind(id),
    env.DB.prepare("DELETE FROM agent_conversations WHERE id = ?").bind(id),
  ]);
  return true;
}

export async function appendMessage(
  env: Bindings,
  conversationId: string,
  msg: { role: "user" | "assistant"; text: string; data?: ConversationMessageData | null },
): Promise<AgentConversationMessage> {
  await ensureTables(env);
  const now = nowMs();
  const id = newId("msg");
  const text = String(msg.text ?? "").slice(0, 12000);
  const data = msg.data && Object.keys(msg.data).length ? msg.data : null;
  // data borné et toujours valide : on retire les gros champs annexes (Drive, veille) si besoin.
  let json: string | null = null;
  if (data) {
    let raw = JSON.stringify(data);
    if (raw.length > 60000 && data.proposal) {
      raw = JSON.stringify({ ...data, proposal: { ...data.proposal, drive: undefined }, trends: undefined });
    }
    if (raw.length <= 60000) json = raw;
  }
  await env.DB.prepare(
    "INSERT INTO agent_messages (id, conversation_id, role, text, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  )
    .bind(id, conversationId, msg.role, text, json, now)
    .run();
  await env.DB.prepare("UPDATE agent_conversations SET updated_at=? WHERE id=?").bind(now, conversationId).run();
  return { id, conversationId, role: msg.role, text, data, createdAt: now };
}

/**
 * Enregistre un tour complet (message utilisateur + réponse Clipio) dans une conversation.
 * Si `conversationId` est vide, une conversation est créée avec un titre tiré du message.
 * Retourne la conversation mise à jour (ou null si la persistance échoue : le chat reste utilisable).
 */
export async function saveConversationTurn(
  env: Bindings,
  args: {
    conversationId?: string | null;
    userText: string;
    replyText: string;
    state: AgentConversationState | null;
    userData?: ConversationMessageData | null;
    assistantData?: ConversationMessageData | null;
    projectId?: string | null;
    campaignId?: string | null;
    title?: string;
    newConversation?: boolean;
  },
): Promise<AgentConversationRow | null> {
  try {
    await ensureTables(env);
    let conv: AgentConversationRow | null = null;
    if (args.conversationId) conv = (await getConversation(env, args.conversationId, { maxMessages: 1 }))?.conversation || null;
    if (!conv) {
      conv = await createConversation(env, {
        title: args.title || titleFromMessage(args.userText),
        projectId: args.projectId ?? null,
        campaignId: args.campaignId ?? null,
        state: args.state,
      });
    }
    // Titre : remplacé par le premier message si la conversation s'appelait encore « Nouvelle conversation ».
    const needTitle = !args.title && conv.title === "Nouvelle conversation" && args.userText.trim();
    await appendMessage(env, conv.id, { role: "user", text: args.userText, data: args.userData ?? null });
    await appendMessage(env, conv.id, { role: "assistant", text: args.replyText, data: args.assistantData ?? null });
    const updated = await updateConversation(env, conv.id, {
      ...(needTitle ? { title: titleFromMessage(args.userText) } : {}),
      state: args.state,
      ...(args.projectId !== undefined ? { projectId: args.projectId } : {}),
      ...(args.campaignId !== undefined ? { campaignId: args.campaignId } : {}),
    });
    return updated;
  } catch {
    return null;
  }
}
