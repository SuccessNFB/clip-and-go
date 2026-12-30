import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  Brain,
  Check,
  ChevronDown,
  CircleAlert,
  Loader2,
  Palette,
  Search,
  Sparkles,
  Wrench,
} from "lucide-react";
import type {
  AgentActivityContentType,
  AgentActivityItem,
  AgentActivityKind,
  AgentActivityStatus,
} from "../shared/types";
import "./agent-activity.css";

export type {
  AgentActivityContentType,
  AgentActivityItem,
  AgentActivityKind,
  AgentActivityStatus,
};

/**
 * AgentActivity — panneau d'activité de l'agent (inspiré du composant beui.dev, réécrit
 * sans Tailwind ni motion : animations CSS et lucide-react, déjà présents dans le projet).
 *
 * - Pendant le travail (`status="working"`) : libellé live avec effet shimmer, liste des
 *   étapes qui défilent automatiquement, masque de fondu en bas.
 * - Une fois terminé : bouton résumé repliable (« A analysé 6 étapes · 4 s ») ; la liste
 *   se déplie au clic, avec hauteur max et défilement.
 */
export interface AgentActivityProps {
  items: AgentActivityItem[];
  contentType?: AgentActivityContentType;
  status?: "working" | "complete";
  duration?: number;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  collapseOnComplete?: boolean;
  activeLabel?: string;
  summary?: ReactNode;
  maxHeight?: number;
  className?: string;
}

export function formatDuration(duration: number): string {
  const seconds = Math.max(0, Math.round(duration));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return remainder === 0 ? `${minutes}m` : `${minutes}m ${remainder}s`;
}

function useControllableOpen({
  open,
  defaultOpen,
  onOpenChange,
}: {
  open?: boolean;
  defaultOpen: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const controlled = open !== undefined;
  const currentOpen = open ?? internalOpen;
  const setOpen = useCallback(
    (next: boolean) => {
      if (!controlled) setInternalOpen(next);
      onOpenChange?.(next);
    },
    [controlled, onOpenChange],
  );
  return [currentOpen, setOpen] as const;
}

function getContentType(items: AgentActivityItem[], fallback?: AgentActivityContentType): AgentActivityContentType {
  if (!items.length) return fallback ?? "mixed";
  const first = items[0]?.type;
  return first && items.every((item) => item.type === first) ? first : "mixed";
}

function getActiveLabel(items: AgentActivityItem[]): string {
  const active = [...items].reverse().find((it) => it.status === "active");
  if (active) return active.label;
  const last = items[items.length - 1];
  if (last && last.status !== "complete") return last.label;
  return "Clipio réfléchit…";
}

function getSummary(items: AgentActivityItem[], duration: number, type: AgentActivityContentType): ReactNode {
  const done = items.filter((it) => it.status === "complete" || it.status === "error").length;
  if (type === "search") {
    return `A lancé ${done || items.length} recherche${(done || items.length) > 1 ? "s" : ""} · ${formatDuration(duration)}`;
  }
  if (type === "tool") return `${done || items.length} outil${(done || items.length) > 1 ? "s" : ""} utilisé${(done || items.length) > 1 ? "s" : ""} · ${formatDuration(duration)}`;
  if (type === "text") return `A travaillé pendant ${formatDuration(duration)}`;
  return `A analysé ${done || items.length} étape${(done || items.length) > 1 ? "s" : ""} · ${formatDuration(duration)}`;
}

function RowIcon({ item }: { item: AgentActivityItem }) {
  if (item.status === "active") return <Loader2 size={13} className="agact-spin" aria-hidden="true" />;
  if (item.status === "error") return <CircleAlert size={13} aria-hidden="true" />;
  if (item.status === "complete") {
    if (item.type === "search") return <Search size={13} aria-hidden="true" />;
    if (item.type === "tool" && /marque|palette/i.test(item.label)) return <Palette size={13} aria-hidden="true" />;
    if (item.type === "trace") return <Brain size={13} aria-hidden="true" />;
    if (item.type === "text") return <Sparkles size={13} aria-hidden="true" />;
    return <Check size={13} aria-hidden="true" />;
  }
  if (item.type === "search") return <Search size={13} aria-hidden="true" />;
  if (item.type === "tool") return <Wrench size={13} aria-hidden="true" />;
  return <span className="agact-dot" aria-hidden="true" />;
}

export function AgentActivity({
  items,
  contentType: fallbackContentType,
  status = "working",
  duration = 0,
  open,
  defaultOpen = false,
  onOpenChange,
  collapseOnComplete = true,
  activeLabel,
  summary,
  maxHeight = 208,
  className,
}: AgentActivityProps) {
  const baseId = useId();
  const triggerId = `${baseId}-trigger`;
  const contentId = `${baseId}-content`;
  const contentRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const previousStatus = useRef(status);
  const [contentHeight, setContentHeight] = useState(0);
  const [currentOpen, setOpen] = useControllableOpen({ open, defaultOpen, onOpenChange });

  const working = status === "working";
  const expanded = working || currentOpen;
  const contentType = getContentType(items, fallbackContentType);
  const cappedHeight = Math.min(contentHeight, Math.max(0, maxHeight));
  const viewportHeight = working
    ? Math.min(Math.max(cappedHeight, items.length ? 34 : 0), Math.max(0, maxHeight))
    : cappedHeight;
  const capped = contentHeight > maxHeight;
  const streamOffset = working ? Math.max(0, contentHeight - viewportHeight) : 0;

  useLayoutEffect(() => {
    const node = contentRef.current;
    if (!node) return;
    const measure = () => setContentHeight(node.offsetHeight);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (previousStatus.current === "working" && status === "complete") {
      setOpen(!collapseOnComplete);
      viewportRef.current?.scrollTo({ top: 0 });
    }
    previousStatus.current = status;
  }, [collapseOnComplete, setOpen, status]);

  useEffect(() => {
    if (!working) return;
    const viewport = viewportRef.current;
    if (viewport) viewport.scrollTop = viewport.scrollHeight;
  }, [working, items, contentHeight]);

  const toggle = () => {
    if (working) return;
    const next = !currentOpen;
    setOpen(next);
    if (next) requestAnimationFrame(() => viewportRef.current?.scrollTo({ top: 0 }));
  };

  const liveLabel = activeLabel ?? getActiveLabel(items);
  const completedSummary = summary ?? getSummary(items, duration, contentType);
  const doneCount = items.filter((it) => it.status === "complete" || it.status === "error").length;
  const maskImage = capped
    ? working
      ? "linear-gradient(to bottom, transparent, black 12px)"
      : "linear-gradient(to bottom, transparent, black 12px, black calc(100% - 12px), transparent)"
    : undefined;

  return (
    <div
      className={className ? `agact ${className}` : "agact"}
      data-state={working ? "working" : expanded ? "open" : "closed"}
      data-content={contentType}
      aria-busy={working}
    >
      {working ? (
        <div id={triggerId} role="status" className="agact-status">
          <span className="agact-orbit" aria-hidden="true">
            <Sparkles size={12} />
          </span>
          <span className="agact-shimmer">{liveLabel}</span>
          <span className="agact-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          {items.length > 0 && (
            <span className="agact-progress" aria-label={`${doneCount} étapes sur ${items.length}`}>
              {doneCount}/{items.length}
            </span>
          )}
        </div>
      ) : (
        <button
          id={triggerId}
          type="button"
          className="agact-trigger"
          aria-expanded={expanded}
          aria-controls={contentId}
          onClick={toggle}
        >
          <span className="agact-trigger-icon" aria-hidden="true">
            <Check size={12} />
          </span>
          <span className="agact-trigger-text">{completedSummary}</span>
          <ChevronDown size={14} className="agact-chevron" aria-hidden="true" />
        </button>
      )}

      <div
        id={contentId}
        role="region"
        aria-labelledby={triggerId}
        className="agact-disclosure"
        data-open={expanded ? "true" : "false"}
        style={{ height: expanded ? viewportHeight : 0 }}
      >
        <div
          ref={viewportRef}
          className={`agact-viewport${capped && expanded && !working ? " is-scrollable" : ""}`}
          style={{ height: viewportHeight, maskImage, WebkitMaskImage: maskImage }}
        >
          <div
            ref={contentRef}
            role="list"
            className="agact-list"
            style={{ transform: streamOffset ? `translateY(-${streamOffset}px)` : undefined }}
          >
            {items.map((item) => (
              <div
                key={item.id}
                role="listitem"
                className="agact-row"
                data-type={item.type}
                data-status={item.status}
              >
                <span className="agact-row-icon" aria-hidden="true">
                  <RowIcon item={item} />
                </span>
                <span className="agact-row-body">
                  <span className="agact-row-label">{item.label}</span>
                  {item.detail && item.detail !== item.label && (
                    <span className="agact-row-detail">{item.detail}</span>
                  )}
                </span>
                {item.meta && <span className="agact-row-meta">{item.meta}</span>}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export default AgentActivity;
