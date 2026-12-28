import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { ClipStatus, PlatformId, StyleId } from "../shared/types";

// ---------------------------------------------------------------------------
// Icônes (SVG inline, style trait fin)
// ---------------------------------------------------------------------------

const ICONS: Record<string, string> = {
  sparkles: "M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Zm6.5 10.5.9 2.4 2.4.9-2.4.9-.9 2.4-.9-2.4-2.4-.9 2.4-.9.9-2.4Z",
  folder: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z",
  film: "M3 5h18v14H3V5Zm0 4h18M3 15h18M8 5v14m8-14v14",
  calendar: "M4 5h16v15H4V5Zm0 5h16M8 3v4m8-4v4",
  plug: "M9 3v6m6-6v6M6 9h12v3a6 6 0 0 1-12 0V9Zm6 9v3",
  logout: "M15 4h4v16h-4M10 8l-4 4 4 4m-4-4h10",
  upload: "M12 16V4m0 0L7 9m5-5 5 5M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2",
  link: "M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1.5 1.5M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1.5-1.5",
  play: "M7 4.5v15l13-7.5-13-7.5Z",
  download: "M12 4v12m0 0 5-5m-5 5-5-5M4 20h16",
  copy: "M9 9h11v11H9V9Zm-5 6V4h11",
  check: "M4 12.5 9.5 18 20 6.5",
  trash: "M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13M10 11v6m4-6v6",
  edit: "M4 20h4l10.5-10.5a2.12 2.12 0 0 0-3-3L5 17v3Zm10-13 3 3",
  plus: "M12 5v14M5 12h14",
  arrow: "M5 12h14m0 0-6-6m6 6-6 6",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-13v5l3 2",
  globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm-9-9h18M12 3c2.5 2.6 3.8 5.6 3.8 9S14.5 18.4 12 21c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3Z",
  layers: "M12 3 3 8l9 5 9-5-9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5",
  x: "M6 6l12 12M18 6 6 18",
  refresh: "M20 11a8 8 0 0 0-14.9-3M4 4v4h4m-4 5a8 8 0 0 0 14.9 3M20 20v-4h-4",
  external: "M14 4h6v6m0-6L10 14M10 5H5v14h14v-5",
  alert: "M12 4 2.5 20h19L12 4Zm0 6v5m0 3v.5",
  zap: "M13 2 4 14h6l-1 8 9-12h-6l1-8Z",
  image: "M4 5h16v14H4V5Zm3 9 3.5-3.5 3 3L16 11l4 4M9 9.5a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z",
  chevron: "M9 6l6 6-6 6",
  menu: "M4 7h16M4 12h16M4 17h16",
  bolt: "M11 3 5 12h5l-1 9 8-11h-5l-1-7Z",
  shield: "M12 3 5 6v5c0 4.5 3 8.4 7 10 4-1.6 7-5.5 7-10V6l-7-3Z",
  wallet: "M4 7h16v12H4V7Zm0 0V5h13v2m-4 5h6",
  users: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-6 9c0-3.2 2.7-5.5 6-5.5s6 2.3 6 5.5M16 4.6a3.5 3.5 0 0 1 0 6.8m2.5 2.4c1.8.7 3 2.4 3 4.6",
  rocket: "M12 15 9 12c1-4.2 4-7.5 9-8 .5 5-2.8 8-7 9Zm-3-3-3.5 1L4 15.5l3-.5M14 13l-1 3.5L14.5 20l.5-3M15.5 8.5h.01",
};

export function Icon({ name, size = 18, className = "" }: { name: string; size?: number; className?: string }) {
  const d = ICONS[name] || ICONS.sparkles;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Marque
// ---------------------------------------------------------------------------

export function Logo({ compact = false, light = false }: { compact?: boolean; light?: boolean }) {
  return (
    <span className={`logo ${light ? "logo-light" : ""}`}>
      <span className="logo-mark" aria-hidden="true">
        <svg viewBox="0 0 32 32" width="30" height="30">
          <rect x="2" y="2" width="28" height="28" rx="8" fill="#d4ff3f" />
          <path d="M12 10.5 21.5 16 12 21.5v-11Z" fill="#07080b" />
        </svg>
      </span>
      {!compact && (
        <span className="logo-word">
          <span className="logo-name">
            CLIP<span className="amp">&amp;</span>GO
          </span>
          <span className="logo-by">by SuccessNFB</span>
        </span>
      )}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------

type ToastKind = "success" | "error" | "info";
interface ToastItem {
  id: number;
  message: string;
  kind: ToastKind;
}
const ToastCtx = createContext<(message: string, kind?: ToastKind) => void>(() => {});
export function useToast() {
  return useContext(ToastCtx);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback((message: string, kind: ToastKind = "info") => {
    const id = Date.now() + Math.random();
    setItems((prev) => [...prev.slice(-3), { id, message, kind }]);
    window.setTimeout(() => setItems((prev) => prev.filter((t) => t.id !== id)), 5200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`}>
            <span className="toast-dot" />
            <span>{t.message}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// ---------------------------------------------------------------------------
// Modale
// ---------------------------------------------------------------------------

export function Modal({
  open,
  onClose,
  children,
  wide = false,
}: {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? "modal-wide" : ""}`} role="dialog" aria-modal="true">
        <button className="modal-close" onClick={onClose} aria-label="Fermer">
          <Icon name="x" size={20} />
        </button>
        {children}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Petits composants
// ---------------------------------------------------------------------------

export const STATUS_LABELS: Record<ClipStatus, string> = {
  uploading: "Envoi en cours",
  queued: "En file d'attente",
  claimed: "Moteur connecté",
  downloading: "Téléchargement",
  transcribing: "Transcription",
  analyzing: "Analyse IA",
  rendering: "Rendu vidéo",
  done: "Clips prêts",
  error: "Erreur",
};

export function StatusPill({ status, label }: { status: ClipStatus; label?: string }) {
  const active = ["queued", "claimed", "downloading", "transcribing", "analyzing", "rendering", "uploading"].includes(status);
  const cls = status === "done" ? "ok" : status === "error" ? "err" : active ? "run" : "muted";
  return (
    <span className={`pill pill-${cls}`}>
      <span className={`pill-dot ${active ? "pulse" : ""}`} />
      {label || STATUS_LABELS[status] || status}
    </span>
  );
}

export function ScoreBadge({ score, small = false }: { score: number; small?: boolean }) {
  const cls = score >= 85 ? "hot" : score >= 70 ? "good" : "mid";
  return (
    <span className={`score-badge score-${cls} ${small ? "score-sm" : ""}`} title="Potentiel viral estimé par l'IA">
      <Icon name="bolt" size={small ? 12 : 15} />
      <b>{score}</b>
      {!small && <span>/100</span>}
    </span>
  );
}

export function PlatformTag({ platform }: { platform?: PlatformId | string }) {
  const label = platform === "reels" ? "Reels" : platform === "shorts" ? "Shorts" : platform === "tiktok" ? "TikTok" : "Clip";
  const cls = platform === "reels" ? "reels" : platform === "shorts" ? "shorts" : "tiktok";
  return <span className={`platform-tag pt-${cls}`}>{label}</span>;
}

export function StyleSwatch({ styleId, size = 44 }: { styleId: StyleId; size?: number }) {
  const map: Record<string, { bg: string; a: string; t: string }> = {
    neon: { bg: "#0b0c10", a: "#d4ff3f", t: "#ffffff" },
    clean: { bg: "#f4ead8", a: "#ff5a36", t: "#15130f" },
    emerald: { bg: "#071612", a: "#34e3a0", t: "#ffffff" },
    street: { bg: "#140c06", a: "#ff8a1f", t: "#fff6ea" },
  };
  const s = map[styleId] || map.neon;
  return (
    <span
      className="style-swatch"
      style={{ width: size, height: size, background: s.bg, borderColor: s.a }}
      aria-hidden="true"
    >
      <span style={{ background: s.a }} />
      <b style={{ color: s.t }}>Aa</b>
    </span>
  );
}

export function Spinner({ size = 18 }: { size?: number }) {
  return <span className="spinner" style={{ width: size, height: size }} aria-label="Chargement" />;
}

export function timeAgo(ts: number): string {
  const diff = Math.max(0, Date.now() - ts);
  const min = Math.floor(diff / 60000);
  if (min < 1) return "à l'instant";
  if (min < 60) return `il y a ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `il y a ${h} h`;
  const d = Math.floor(h / 24);
  if (d < 30) return `il y a ${d} j`;
  return new Date(ts).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
}

export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  return m > 0 ? `${m}:${String(s % 60).padStart(2, "0")}` : `${s} s`;
}

export function formatDate(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("fr-FR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function formatBytes(bytes?: number | null): string {
  if (!bytes) return "—";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} Ko`;
  return `${(bytes / 1048576).toFixed(1)} Mo`;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}
