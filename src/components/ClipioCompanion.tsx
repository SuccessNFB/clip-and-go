import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, Check, Copy, X } from "lucide-react";
import { ClipioMascot, type ClipioMood, type MascotGaze } from "./ClipioMascot";
import "./clipio-mascot.css";

/**
 * ClipioCompanion — le compagnon de clipping, adaptation du AskAI fourni sans
 * Radix ni Tailwind : bouton déclencheur (libellé + mascotte, ou blob seul),
 * infobulle, popover animé avec conseils, actions et bouton « Copier le prompt ».
 * La mascotte s'éveille et regarde vers le popover quand il est ouvert.
 */
export type ClipioSide = "top" | "bottom" | "left" | "right";
export type ClipioAlign = "start" | "center" | "end";

export interface ClipioAction {
  label: string;
  hint?: string;
  onClick?: () => void;
  href?: string;
  icon?: ReactNode;
}

export interface ClipioCompanionProps {
  title?: string;
  description?: string;
  /** Conseils ou étapes affichés en liste. */
  tips?: string[];
  /** Boutons d'action : le popover se ferme après un clic. */
  actions?: ClipioAction[];
  label?: string;
  /** Texte de l'infobulle au survol. Par défaut : le libellé si `blobOnly`. */
  tooltip?: string;
  /** Prompt à copier (bouton « Copier le prompt »). */
  prompt?: string;
  /** N'affiche que le blob dans un bouton rond, sans libellé. */
  blobOnly?: boolean;
  size?: "default" | "compact";
  side?: ClipioSide;
  align?: ClipioAlign;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  mood?: ClipioMood;
  /** Parle par défaut quand le popover est ouvert. */
  talking?: boolean;
}

function gazeToward(side: ClipioSide): MascotGaze {
  if (side === "top") return "up";
  if (side === "bottom") return "down";
  return side;
}

/** L'infobulle se place à l'opposé du popover pour ne jamais le gêner. */
function tooltipSideFor(side: ClipioSide): ClipioSide {
  if (side === "top") return "bottom";
  if (side === "bottom") return "top";
  if (side === "left") return "right";
  return "left";
}

function ActionItem({
  action,
  onDone,
}: {
  action: ClipioAction;
  onDone: () => void;
}) {
  const content = (
    <>
      <span className="clipio-ask-action-icon" aria-hidden="true">
        {action.icon ?? <ArrowUpRight size={15} strokeWidth={2.2} />}
      </span>
      <span className="clipio-ask-action-body">
        <span className="clipio-ask-action-label">{action.label}</span>
        {action.hint ? <span className="clipio-ask-action-hint">{action.hint}</span> : null}
      </span>
    </>
  );

  if (action.href) {
    const external = /^https?:\/\//i.test(action.href);
    return (
      <a
        className="clipio-ask-action"
        href={action.href}
        target={external ? "_blank" : undefined}
        rel={external ? "noopener noreferrer" : undefined}
        onClick={() => {
          action.onClick?.();
          onDone();
        }}
      >
        {content}
      </a>
    );
  }

  return (
    <button
      type="button"
      className="clipio-ask-action"
      onClick={() => {
        action.onClick?.();
        onDone();
      }}
    >
      {content}
    </button>
  );
}

export interface ClipioPopoverPlacement {
  rect: { left: number; top: number; right: number; bottom: number; width: number; height: number };
  width: number;
  height: number;
  side: "top" | "bottom" | "left" | "right";
  align: "start" | "center" | "end";
  vw: number;
  vh: number;
}

/** Position fixe du popover Clipio : suit le bouton, reste dans la fenêtre, bascule si besoin. */
export function placeClipioPopover({ rect, width, height, side, align, vw, vh }: ClipioPopoverPlacement) {
  const margin = 12;
  const gap = 16;
  const w = Math.min(width, Math.max(0, vw - margin * 2));
  const h = Math.min(height, Math.max(0, vh - margin * 2));
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
  const maxLeft = Math.max(margin, vw - w - margin);
  const maxTop = Math.max(margin, vh - h - margin);
  if (side === "top" || side === "bottom") {
    const left = align === "start" ? rect.left : align === "center" ? rect.left + rect.width / 2 - w / 2 : rect.right - w;
    let top = side === "bottom" ? rect.bottom + gap : rect.top - gap - h;
    if (side === "bottom" && top > maxTop) {
      const above = rect.top - gap - h;
      top = above >= margin ? above : maxTop;
    } else if (side === "top" && top < margin) {
      const below = rect.bottom + gap;
      top = below <= maxTop ? below : maxTop;
    }
    return { left: clamp(left, margin, maxLeft), top: clamp(top, margin, maxTop) };
  }
  const top = align === "start" ? rect.top : align === "center" ? rect.top + rect.height / 2 - h / 2 : rect.bottom - h;
  let left = side === "right" ? rect.right + gap : rect.left - gap - w;
  if (side === "right" && left > maxLeft) left = rect.left - gap - w;
  if (side === "left" && left < margin) left = rect.right + gap;
  return { left: clamp(left, margin, maxLeft), top: clamp(top, margin, maxTop) };
}

export function ClipioCompanion({
  title = "Clipio, votre copilote de clipping",
  description = "Importez vos vidéos, je transcris, je repère les meilleurs moments et je monte vos clips verticaux.",
  tips,
  actions,
  label = "Clipio",
  tooltip,
  prompt,
  blobOnly = false,
  size = "default",
  side = "top",
  align = "start",
  defaultOpen = false,
  open,
  onOpenChange,
  className,
  mood = "idle",
  talking,
}: ClipioCompanionProps) {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const [rendered, setRendered] = useState(defaultOpen);
  const [closing, setClosing] = useState(false);
  const [isMobileSheet, setIsMobileSheet] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(max-width: 640px)").matches,
  );
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [fallbackPrompt, setFallbackPrompt] = useState(false);
  // Position du popover desktop (portail dans document.body) : il n'est jamais rogné par un
  // ancêtre `overflow: hidden` (héros de projet, en-têtes…) ni passé sous le contenu suivant.
  const [coords, setCoords] = useState<{ left: number; top: number } | null>(null);
  const dialogId = useId();
  const resetTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tooltipTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  const isOpen = open ?? internalOpen;

  // Laisse le popover / la feuille se fermer en 150 ms (même chemin) avant de le retirer du DOM.
  useEffect(() => {
    if (isOpen) {
      setRendered(true);
      setClosing(false);
      return;
    }
    if (!rendered) return;
    setClosing(true);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = setTimeout(() => {
      setRendered(false);
      setClosing(false);
    }, reduce ? 0 : 150);
    return () => clearTimeout(timer);
  }, [isOpen, rendered]);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 640px)");
    const update = () => setIsMobileSheet(mq.matches);
    update();
    mq.addEventListener?.("change", update);
    return () => mq.removeEventListener?.("change", update);
  }, []);

  // Sur mobile, la feuille du bas bloque le défilement jusqu'à la fin de l'animation de sortie.
  useEffect(() => {
    if (!rendered || !isMobileSheet) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [rendered, isMobileSheet]);

  const changeOpen = useCallback(
    (next: boolean) => {
      setInternalOpen(next);
      onOpenChange?.(next);
      if (next) {
        if (tooltipTimer.current) clearTimeout(tooltipTimer.current);
        setTooltipOpen(false);
      } else {
        setFallbackPrompt(false);
      }
    },
    [onOpenChange],
  );

  // Ferme et rend le focus au bouton déclencheur (bouton Fermer, voile, Échap, actions).
  const closeAndRestore = useCallback(() => {
    changeOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  }, [changeOpen]);

  useEffect(
    () => () => {
      if (resetTimeout.current) clearTimeout(resetTimeout.current);
      if (tooltipTimer.current) clearTimeout(tooltipTimer.current);
    },
    [],
  );

  // À l'ouverture, le focus entre dans le dialogue (bouton Fermer).
  useEffect(() => {
    if (!isOpen || !rendered) return;
    const raf = requestAnimationFrame(() => closeButtonRef.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(raf);
  }, [isOpen, rendered]);

  // Popover desktop : position fixe recalculée depuis le bouton (ouverture, scroll, resize,
  // changement de taille du contenu). Le contenu reste dans la fenêtre, au-dessus de tout.
  useLayoutEffect(() => {
    if (!rendered || isMobileSheet) {
      setCoords(null);
      return;
    }
    const dialog = dialogRef.current;
    const update = () => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const next = placeClipioPopover({
        rect: trigger.getBoundingClientRect(),
        width: dialog?.offsetWidth || 340,
        height: dialog?.offsetHeight || 300,
        side,
        align,
        vw: window.innerWidth,
        vh: window.innerHeight,
      });
      setCoords((prev) => (prev && prev.left === next.left && prev.top === next.top ? prev : next));
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    const observer = dialog && typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    if (observer && dialog) observer.observe(dialog);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
      observer?.disconnect();
    };
  }, [rendered, isMobileSheet, side, align]);

  // Fermeture au clic extérieur, avec Échap, et piège de focus sur la feuille mobile.
  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const root = rootRef.current;
      const dialog = dialogRef.current;
      const target = event.target as Node;
      // Le popover desktop vit dans un portail (hors de rootRef) : on teste aussi le dialogue.
      const inside = Boolean((root && root.contains(target)) || (dialog && dialog.contains(target)));
      if (!inside) changeOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeAndRestore();
        return;
      }
      if (event.key !== "Tab" || !isMobileSheet) return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusables = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], textarea:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !dialog.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen, changeOpen, closeAndRestore, isMobileSheet]);

  const tooltipText = tooltip ?? (blobOnly ? label : undefined);

  function showTooltip() {
    if (isOpen || !tooltipText) return;
    if (tooltipTimer.current) clearTimeout(tooltipTimer.current);
    tooltipTimer.current = setTimeout(() => setTooltipOpen(true), 220);
  }

  function hideTooltip() {
    if (tooltipTimer.current) clearTimeout(tooltipTimer.current);
    setTooltipOpen(false);
  }

  async function copyPrompt() {
    if (!prompt) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Presse-papiers indisponible");
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      setFallbackPrompt(false);
      if (resetTimeout.current) clearTimeout(resetTimeout.current);
      resetTimeout.current = setTimeout(() => setCopied(false), 2500);
    } catch {
      setFallbackPrompt(true);
    }
  }

  const activeMood: ClipioMood = copied ? "done" : mood;
  const isTalking = talking ?? isOpen;

  return (
    <div className={className ? `clipio-ask ${className}` : "clipio-ask"} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="clipio-ask-trigger"
        data-size={size}
        data-blob={blobOnly ? "true" : "false"}
        aria-label={blobOnly ? tooltipText || label : label}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls={isOpen ? dialogId : undefined}
        onClick={() => changeOpen(!isOpen)}
        onMouseEnter={showTooltip}
        onMouseLeave={hideTooltip}
        onFocus={showTooltip}
        onBlur={hideTooltip}
      >
        {!blobOnly ? <span className="clipio-ask-label">{label}</span> : null}
        <span className="clipio-ask-mascot">
          <ClipioMascot
            awake={isOpen || copied}
            gaze={gazeToward(side)}
            size={size}
            mood={activeMood}
            talking={isTalking}
          />
        </span>
      </button>

      {tooltipText && !isOpen && tooltipOpen ? (
        <span className="clipio-ask-tooltip" role="tooltip" data-side={tooltipSideFor(side)}>
          {tooltipText}
        </span>
      ) : null}

      {rendered && typeof document !== "undefined"
        ? createPortal(
            <>
              <div
                className={`clipio-ask-backdrop${closing ? " is-closing" : ""}`}
                aria-hidden="true"
                onClick={closeAndRestore}
              />
              <div
                ref={dialogRef}
                id={dialogId}
                className={`clipio-ask-popover is-portal${closing ? " is-closing" : ""}`}
                data-side={side}
                data-align={align}
                role="dialog"
                aria-modal={isMobileSheet ? "true" : undefined}
                aria-label={title}
                style={
                  isMobileSheet
                    ? undefined
                    : {
                        position: "fixed",
                        left: coords ? coords.left : -9999,
                        top: coords ? coords.top : -9999,
                        right: "auto",
                        bottom: "auto",
                        transform: "none",
                        zIndex: 1300,
                      }
                }
              >
            <div className="clipio-ask-card">
              <button
                ref={closeButtonRef}
                type="button"
                className="clipio-ask-close"
                aria-label="Fermer"
                onClick={closeAndRestore}
              >
                <X aria-hidden="true" />
              </button>
              <h2 className="clipio-ask-title">{title}</h2>
              {description ? <p className="clipio-ask-desc">{description}</p> : null}

              {tips && tips.length > 0 ? (
                <ul className="clipio-ask-tips">
                  {tips.map((tip, index) => (
                    <li className="clipio-ask-tip" key={`${index}-${tip.slice(0, 32)}`}>
                      <span className="clipio-ask-tip-dot" aria-hidden="true" />
                      <span>{tip}</span>
                    </li>
                  ))}
                </ul>
              ) : null}

              {actions && actions.length > 0 ? (
                <div className="clipio-ask-actions">
                  {actions.map((action, index) => (
                    <ActionItem
                      key={`${index}-${action.label}`}
                      action={action}
                      onDone={closeAndRestore}
                    />
                  ))}
                </div>
              ) : null}

              {prompt ? (
                <button
                  type="button"
                  className="clipio-ask-copy"
                  onClick={() => void copyPrompt()}
                >
                  {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                  <span>{copied ? "Copié !" : "Copier le prompt"}</span>
                </button>
              ) : null}

              {fallbackPrompt ? (
                <textarea
                  className="clipio-ask-fallback"
                  aria-label="Sélectionnez et copiez ce prompt"
                  readOnly
                  value={prompt ?? ""}
                  rows={3}
                  onFocus={(event) => event.currentTarget.select()}
                  onClick={(event) => event.currentTarget.select()}
                />
              ) : null}
            </div>
          </div>
            </>,
            document.body,
          )
        : null}
    </div>
  );
}

export default ClipioCompanion;
