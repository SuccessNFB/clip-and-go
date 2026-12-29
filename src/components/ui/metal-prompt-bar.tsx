"use client";

/**
 * Spectrum UI — MetalPromptBar
 *
 * An AI prompt bar whose send button wears a live liquid-metal ring painted by
 * `metal-fx` (Jakub Antalík, MIT, https://metal.jakubantalik.com). The chips
 * beside it are passed to MetalFx as reflection targets, so in dark mode they
 * pick up a soft mirrored glint of the ring — the composer from the metal-fx
 * showcase, wired for React state: auto-growing textarea, Enter to send,
 * Shift+Enter for newlines, and a disabled send state while empty.
 *
 * Dependencies: metal-fx, lucide-react
 *
 * @example
 * <MetalPromptBar onSubmit={(text) => ask(text)} />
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
  /** Metal palette for the send ring. Default "chromatic" */
  preset?: MetalFxPreset;
  /** "auto" follows a `.dark`/`.light` class on <html>, then the OS. Default "auto" */
  theme?: SurfaceTheme;
  /**
   * Fires with the trimmed text on Enter or the send button.
   * Return `false` to reject the text and keep it in the field; otherwise the field clears.
   */
  onSubmit?: (text: string) => boolean | void;
  /** Fires on every keystroke with the current text (utile pour effacer une erreur) */
  onChange?: (text: string) => void;
  /** Fires when a chip is clicked */
  onChipClick?: (chip: string) => void;
  /** Fires when the paperclip button is clicked (optional) */
  onAttach?: () => void;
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
  preset = "chromatic",
  theme = "auto",
  onSubmit,
  onChange,
  onChipClick,
  onAttach,
  invalid = false,
  describedBy,
  maxRows = 6,
  className,
}: MetalPromptBarProps) {
  const resolved = useSurfaceTheme(theme);
  const [text, setText] = React.useState("");
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  // Stable refs per chip so MetalFx can paint reflections onto them
  const chipRefs = React.useMemo(
    () => chips.map(() => React.createRef<HTMLButtonElement>()),
    [chips],
  );
  const canSend = text.trim().length > 0;

  const resize = (el: HTMLTextAreaElement) => {
    el.style.height = "0px";
    const line = parseFloat(getComputedStyle(el).lineHeight) || 24;
    el.style.height = `${Math.min(el.scrollHeight, line * maxRows)}px`;
  };

  const submit = () => {
    if (!canSend) return;
    const accepted = onSubmit?.(text.trim());
    if (accepted === false) {
      textareaRef.current?.focus();
      return;
    }
    setText("");
    const el = textareaRef.current;
    if (el) {
      el.value = "";
      resize(el);
    }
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
        onChange={(event) => {
          const value = event.target.value;
          setText(value);
          onChange?.(value);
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
          aria-label="Joindre une vidéo"
          className="mpb-icon-btn"
          onClick={() => onAttach?.()}
        >
          <Paperclip size={16} strokeWidth={2} />
        </button>
        {chips.map((chip, index) => (
          <button
            key={chip}
            ref={chipRefs[index]}
            type="button"
            onClick={() => onChipClick?.(chip)}
            className="mpb-chip"
          >
            {chip}
          </button>
        ))}
        <span className="mpb-hint">Enter to send</span>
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
