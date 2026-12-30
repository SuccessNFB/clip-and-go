import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Hash, Loader2, Palette, RefreshCw, Scissors, Send, Type } from "lucide-react";
import type { Clip, StyleId } from "../shared/types";
import { STYLES } from "../shared/types";
import { api, ApiError } from "../lib/api";
import { ClipioMascot } from "./ClipioMascot";
import "./clipio-panel.css";

interface Msg {
  id: number;
  role: "user" | "assistant";
  text: string;
  kind?: "ok" | "err" | "info";
}

const GREETING =
  "Salut, je suis Clipio 👋 Dis-moi ce que tu veux changer sur ce clip : titre, accroche, légende, hashtags, description, style ou copy. Je m'occupe du reste.";

const QUICK: { label: string; icon: React.ReactNode; send?: string; picker?: boolean }[] = [
  { label: "Titre plus court", icon: <Type size={13} />, send: "Titre plus court" },
  { label: "Accroche plus courte", icon: <Scissors size={13} />, send: "Accroche plus courte" },
  { label: "Ajoute des hashtags", icon: <Hash size={13} />, send: "Ajoute des hashtags" },
  { label: "Refais le copy", icon: <RefreshCw size={13} />, send: "Refais le copy" },
  { label: "Changer de style", icon: <Palette size={13} />, picker: true },
];

function errText(e: unknown): string {
  return e instanceof ApiError ? e.message : (e as Error)?.message || "Je n'ai pas réussi à faire ça. Réessaie.";
}

/**
 * Panneau Clipio d'un clip : chat mascotte + actions réelles (modification des champs,
 * réécriture du copy, relance d'un montage dans un autre style).
 */
export default function ClipioPanel({
  clip,
  onUpdated,
  className,
}: {
  clip: Clip;
  onUpdated: (clip: Clip) => void;
  className?: string;
}) {
  const navigate = useNavigate();
  const [messages, setMessages] = useState<Msg[]>([{ id: 0, role: "assistant", text: GREETING }]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [restyling, setRestyling] = useState<StyleId | null>(null);
  const idRef = useRef(1);
  const listRef = useRef<HTMLDivElement | null>(null);
  const lastClipId = useRef(clip.id);

  // Nouveau clip affiché → nouvelle conversation.
  useEffect(() => {
    if (lastClipId.current === clip.id) return;
    lastClipId.current = clip.id;
    idRef.current = 1;
    setMessages([{ id: 0, role: "assistant", text: GREETING }]);
    setInput("");
    setBusy(false);
    setPickerOpen(false);
    setRestyling(null);
  }, [clip.id]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, busy, pickerOpen]);

  function push(role: Msg["role"], text: string, kind?: Msg["kind"]) {
    const id = idRef.current++;
    setMessages((cur) => [...cur.slice(-24), { id, role, text, kind }]);
  }

  async function send(raw: string) {
    const message = raw.trim();
    if (!message || busy) return;
    push("user", message);
    setInput("");
    setPickerOpen(false);
    setBusy(true);
    try {
      const res = await api.clips.assist(clip.id, message);
      push("assistant", res.reply, res.changed ? "ok" : "info");
      if (res.clip) onUpdated({ ...clip, ...res.clip });
      const action = res.action;
      if (action?.type === "restyle") {
        const style = action.style;
        const meta = STYLES.find((s) => s.id === style);
        setRestyling(style);
        const r = await api.projects.restyle(clip.projectId, { style });
        push("assistant", `Nouveau montage lancé en style ${meta?.name || style}. J'ouvre la session…`, "ok");
        navigate(`/studio/session/${r.project.id}`);
        return;
      }
      if (action?.type === "recopy") {
        const r = await api.projects.recopy(clip.projectId, { clipId: clip.id, seed: Math.floor(Date.now() / 1000) });
        const fresh = r.clips.find((c) => c.id === clip.id) || r.clips[0];
        if (fresh) {
          onUpdated({ ...clip, ...fresh });
          push("assistant", "C'est fait : nouveau titre, nouvelle accroche, nouvelle légende et nouveaux hashtags.", "ok");
        }
      }
    } catch (e) {
      push("assistant", errText(e), "err");
    } finally {
      setBusy(false);
      setRestyling(null);
    }
  }

  async function restyle(style: StyleId) {
    if (busy) return;
    const meta = STYLES.find((s) => s.id === style);
    push("user", `Passe ce clip en style ${meta?.name || style}`);
    setPickerOpen(false);
    setBusy(true);
    setRestyling(style);
    try {
      const r = await api.projects.restyle(clip.projectId, { style });
      push("assistant", `Je relance un montage 4K en style ${meta?.name || style}. La nouvelle session s'ouvre dans un instant.`, "ok");
      navigate(`/studio/session/${r.project.id}`);
    } catch (e) {
      push("assistant", errText(e), "err");
      setBusy(false);
      setRestyling(null);
    }
  }

  return (
    <section className={`cp${className ? ` ${className}` : ""}`} aria-label="Clipio, assistant du clip">
      <header className="cp-head">
        <span className="cp-mascot" aria-hidden="true">
          <ClipioMascot size="compact" awake={!busy} talking={busy} mood={busy ? "working" : "happy"} />
        </span>
        <div className="cp-head-text">
          <b>Clipio</b>
          <small>Demande ce que tu veux changer sur ce clip, en langage naturel</small>
        </div>
        <span className="cp-live">
          <i /> Dispo
        </span>
      </header>

      <div className="cp-chat" ref={listRef} aria-live="polite">
        {messages.map((m) => (
          <div key={m.id} className={`cp-msg cp-${m.role}${m.kind ? ` cp-kind-${m.kind}` : ""}`}>
            {m.role === "assistant" && (
              <span className="cp-av" aria-hidden="true">
                <ClipioMascot size="compact" mood={m.kind === "ok" ? "done" : "idle"} />
              </span>
            )}
            <div className="cp-bubble">{m.text}</div>
          </div>
        ))}
        {busy && (
          <div className="cp-msg cp-assistant">
            <span className="cp-av" aria-hidden="true">
              <ClipioMascot size="compact" mood="working" talking />
            </span>
            <div className="cp-bubble cp-typing" aria-label="Clipio réfléchit">
              <i />
              <i />
              <i />
            </div>
          </div>
        )}
      </div>

      <div className="cp-chips">
        {QUICK.map((q) =>
          q.picker ? (
            <button
              key={q.label}
              type="button"
              className={`cp-chip${pickerOpen ? " on" : ""}`}
              onClick={() => setPickerOpen((v) => !v)}
              disabled={busy}
              aria-expanded={pickerOpen}
            >
              {q.icon} {q.label}
            </button>
          ) : (
            <button key={q.label} type="button" className="cp-chip" onClick={() => void send(q.send || q.label)} disabled={busy}>
              {q.icon} {q.label}
            </button>
          ),
        )}
      </div>

      {pickerOpen && (
        <div className="cp-styles">
          <div className="cp-styles-head">
            <b>Choisis le nouveau style</b>
            <span>Clipio relance un montage 4K avec ce style.</span>
          </div>
          <div className="cp-styles-grid">
            {STYLES.map((s) => (
              <button
                key={s.id}
                type="button"
                className="cp-style"
                onClick={() => void restyle(s.id)}
                disabled={busy}
                aria-label={`Relancer en style ${s.name}`}
              >
                <span className="cp-style-prev" style={{ background: s.bg, color: s.ink }}>
                  <i style={{ background: s.accent }} />
                  {s.preview}
                </span>
                <span className="cp-style-name">{s.name}</span>
                {restyling === s.id && (
                  <span className="cp-style-loading">
                    <Loader2 size={11} className="spin" /> Relance…
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      <form
        className="cp-form"
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ex. : titre plus court, ajoute des hashtags, passe en style clean…"
          maxLength={600}
          disabled={busy}
          aria-label="Message à Clipio"
        />
        <button type="submit" disabled={busy || !input.trim()} aria-label="Envoyer à Clipio">
          {busy ? <Loader2 size={15} className="spin" /> : <Send size={15} />}
        </button>
      </form>
    </section>
  );
}
