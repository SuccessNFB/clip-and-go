"use client";

/**
 * Spectrum UI — MetalPromptBar (adapté CLIP & GO)
 *
 * An AI prompt bar whose send button wears a live liquid-metal ring painted by
 * `metal-fx` (Jakub Antalík, MIT, https://metal.jakubantalik.com). The chips
 * beside it are passed to MetalFx as reflection targets, so in dark mode they
 * pick up a soft mirrored glint of the ring — the composer from the metal-fx
 * showcase, wired for React state: auto-growing textarea, Enter to send,
 * Shift+Enter for newlines, and a disabled send state while empty.
 */

import * as React from "react";
import { MetalFx, type MetalFxPreset } from "metal-fx";
import { ArrowUp, Paperclip } from "lucide-react";

import { cn } from "../../lib/utils";
import { useSurfaceTheme, type SurfaceTheme } from "./metal-prompt-bar-utils/use-surface-theme";
import "./metal-prompt-bar.css";

export interface MetalPromptBarProps {
  /** Placeholder for the empty composer. Default "Build anything…" */
  placeholder?: string;
  /** Pills shown bottom-left; each one reflects the metal ring in dark mode. Default ["Agent", "Auto"] */
  chips?: string[];
  /** Pills rendues actives (aria-pressed, style plein). */
  activeChips?: string[];
  /** Metal palette for the send ring. Default "chromatic" */
  preset?: MetalFxPreset;
  /** "auto" follows a `.dark`/`.light` class on <html>, then the OS. Default "auto" */
  theme?: SurfaceTheme;
  /**
   * Fires with the trimmed text on Enter or the send button.
   * Return `false` to reject the text and keep it in the field; otherwise the field clears.
   */
  onSubmit?: (text: string) => boolean | void | Promise<boolean | void>;
  /** Fires on every keystroke with the current text (utile pour effacer une erreur) */
  onChange?: (text: string) => void;
  /** Fires when a chip is clicked */
  onChipClick?: (chip: string) => void;
  /** Fires when the paperclip button is clicked (optional) */
  onAttach?: () => void;
  /** Nombre de fichiers joints (affiché en pastille sur le trombone). */
  attachCount?: number;
  /** Texte d'aide à droite (défaut « Entrée pour envoyer »). */
  hint?: string;
  /** Mode contrôlé : valeur du champ (si fournie, le parent pilote le texte). */
  value?: string;
  /** Change de valeur pour donner le focus au champ (ex. clic sur une suggestion). */
  focusKey?: number;
  /** Désactive l'envoi (préparation en cours). */
  disabled?: boolean;
  /** Marks the field as invalid (aria-invalid) */
  invalid?: boolean;
  /** Id of the element that describes the error (aria-describedby) */
  describedBy?: string;
  /** Max textarea rows before it scrolls. Default 6 */
  maxRows?: number;
  className?: string;
}

export function MetalPromptBar({
  placeholder = "Build anything…",
  chips = ["Agent", "Auto"],
  activeChips = [],
  preset = "chromatic",
  theme = "auto",
  onSubmit,
  onChange,
  onChipClick,
  onAttach,
  attachCount = 0,
  hint,
  value,
  focusKey = 0,
  disabled = false,
  invalid = false,
  describedBy,
  maxRows = 6,
  className,
}: MetalPromptBarProps) {
  const resolved = useSurfaceTheme(theme);
  const [innerText, setInnerText] = React.useState("");
  const controlled = value !== undefined;
  const text = controlled ? value : innerText;
  const setText = React.useCallback(
    (next: string) => {
      if (controlled) onChange?.(next);
      else setInnerText(next);
    },
    [controlled, onChange],
  );
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  // Stable refs per chip so MetalFx can paint reflections onto them
  const chipRefs = React.useMemo(
    () => chips.map(() => React.createRef<HTMLButtonElement>()),
    [chips],
  );
  const [sending, setSending] = React.useState(false);
  const canSend = text.trim().length > 0 && !disabled && !sending;

  React.useEffect(() => {
    if (focusKey > 0 && textareaRef.current) {
      textareaRef.current.focus();
      resize(textareaRef.current);
    }
  }, [focusKey]);

  React.useEffect(() => {
    if (controlled && textareaRef.current) resize(textareaRef.current);
  }, [controlled, text]);

  const resize = (el: HTMLTextAreaElement) => {
    el.style.height = "0px";
    const line = parseFloat(getComputedStyle(el).lineHeight) || 24;
    el.style.height = `${Math.min(el.scrollHeight, line * maxRows)}px`;
  };

  // Ajuste la hauteur au placeholder (souvent sur plusieurs lignes sur mobile)
  // et après le chargement des polices ou un changement de largeur.
  React.useEffect(() => {
    const fit = () => {
      if (textareaRef.current) resize(textareaRef.current);
    };
    fit();
    const raf = requestAnimationFrame(fit);
    window.addEventListener("resize", fit);
    void document.fonts?.ready.then(fit);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", fit);
    };
  }, [placeholder, maxRows]);

  const submit = () => {
    if (!canSend) return;
    const finish = (accepted: boolean | void) => {
      if (accepted === false) {
        textareaRef.current?.focus();
        return;
      }
      setText("");
      const el = textareaRef.current;
      if (el) resize(el);
    };
    const result = onSubmit?.(text.trim());
    if (result && typeof (result as Promise<boolean | void>).then === "function") {
      setSending(true);
      void (result as Promise<boolean | void>).then(
        (accepted) => {
          setSending(false);
          finish(accepted);
        },
        () => setSending(false),
      );
      return;
    }
    finish(result as boolean | void);
  };

  return (
    <div className={cn("mpb", className)} data-theme={resolved}>
      <textarea
        ref={textareaRef}
        rows={1}
        value={text}
        placeholder={placeholder}
        aria-label="Zone de saisie"
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        disabled={disabled}
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          resize(event.target);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            submit();
          }
        }}
        className="mpb-textarea"
      />
      <div className="mpb-row">
        <button
          type="button"
          aria-label="Joindre des vidéos, photos ou briefs"
          title="Joindre des vidéos, photos ou briefs"
          className="mpb-icon-btn mpb-attach"
          onClick={() => onAttach?.()}
        >
          <Paperclip size={16} strokeWidth={2} />
          {attachCount > 0 && <span className="mpb-attach-count">{attachCount}</span>}
        </button>
        {chips.map((chip, index) => {
          const active = activeChips.includes(chip);
          return (
            <button
              key={chip}
              ref={chipRefs[index]}
              type="button"
              onClick={() => onChipClick?.(chip)}
              className={cn("mpb-chip", active && "is-active")}
              aria-pressed={active}
            >
              {chip}
            </button>
          );
        })}
        <span className="mpb-hint">{hint ?? "Entrée pour envoyer"}</span>
        <MetalFx
          variant="circle"
          preset={preset}
          theme={resolved}
          reflectionTargets={chipRefs}
          className={cn("mpb-metal", !canSend && "is-disabled")}
        >
          <button
            type="button"
            aria-label="Envoyer"
            disabled={!canSend}
            onClick={submit}
            className="mpb-send"
          >
            <ArrowUp size={16} strokeWidth={2} />
          </button>
        </MetalFx>
      </div>
    </div>
  );
}

export default MetalPromptBar;
