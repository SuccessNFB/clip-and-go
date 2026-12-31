import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { ClipStatus, PlatformId, StyleId } from "../shared/types";

// ---------------------------------------------------------------------------
// Icônes (SVG inline, style trait fin)
// ---------------------------------------------------------------------------

const ICONS: Record<string, string> = {
  sparkles: "M10 2.6 12 7.8l5.2 2L12 11.8 10 17 8 11.8 2.8 9.8 8 7.8l2-5.2Zm8.4 10.4.9 2.4 2.4.9-2.4.9-.9 2.4-.9-2.4-2.4-.9 2.4-.9.9-2.4Z",
  home: "M11.2 3.1a1.3 1.3 0 0 1 1.6 0l7.5 6.2c.5.4.7.9.7 1.5V19a2 2 0 0 1-2 2h-4v-6h-6v6H5a2 2 0 0 1-2-2v-8.2c0-.6.2-1.1.7-1.5l7.5-6.2Z",
  search: "M10.5 3a7.5 7.5 0 0 1 6 12l4.3 4.2-1.6 1.6-4.2-4.3A7.5 7.5 0 1 1 10.5 3Zm0 2.6a4.9 4.9 0 1 0 0 9.8 4.9 4.9 0 0 0 0-9.8Z",
  folder: "M3 6.5A2.5 2.5 0 0 1 5.5 4h3.2c.7 0 1.4.3 1.9.8l1.2 1.2h6.7A2.5 2.5 0 0 1 21 8.5v9a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5v-11Z",
  film: "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm2.2 2v2.2h2V6h-2Zm9.6 0v2.2h2V6h-2ZM6.2 10.9v2.2h2v-2.2h-2Zm9.6 0v2.2h2v-2.2h-2ZM6.2 15.8V18h2v-2.2h-2Zm9.6 0V18h2v-2.2h-2ZM9.8 6.3v11.4h4.4V6.3H9.8Z",
  calendar: "M7 2.5v2H5.5A2.5 2.5 0 0 0 3 7v11.5A2.5 2.5 0 0 0 5.5 21h13a2.5 2.5 0 0 0 2.5-2.5V7a2.5 2.5 0 0 0-2.5-2.5H17v-2h-2v2H9v-2H7Zm-1.5 7h13v8.5h-13V9.5Z",
  plug: "M9 2.5h2v6h2v-6h2v6h1.5v4a4.5 4.5 0 0 1-3.5 4.4V22h-2v-5.1A4.5 4.5 0 0 1 7.5 12.5v-4H9v-6Z",
  logout: "M13 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6v-2.2h5.8V5.2H13V3ZM10.4 7.2l1.6 1.6-2 2h6v2.4H10l2 2-1.6 1.6L5.6 12l4.8-4.8Z",
  upload: "M12 3l6 6-1.7 1.7L13 7.4V18h-2V7.4L7.7 10.7 6 9l6-6ZM4 19h16v2H4v-2Z",
  link: "M9.2 7H7a5 5 0 0 0 0 10h2.2v-2.4H7a2.6 2.6 0 0 1 0-5.2h2.2V7Zm5.6 0H17a5 5 0 0 1 0 10h-2.2v-2.4H17a2.6 2.6 0 0 0 0-5.2h-2.2V7ZM8 10.8h8v2.4H8v-2.4Z",
  play: "M7 4.2c0-.9 1-1.5 1.8-1l10.6 7.8c.7.5.7 1.5 0 2L8.8 20.8c-.8.5-1.8-.1-1.8-1V4.2Z",
  download: "M11 3h2v10.2l3.3-3.3 1.7 1.7L12 17.6l-6-6 1.7-1.7L11 13.2V3ZM4 19h16v2H4v-2Z",
  copy: "M8 3h9a2 2 0 0 1 2 2v11h-2.2V5.2H8V3ZM5 7h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Zm.2 2.2v9.6h8.6V9.2H5.2Z",
  check: "M9.2 16.2 4.8 11.8 3 13.6l6.2 6.2L21 8l-1.8-1.8-10 10Z",
  trash: "M9 3h6l1 2h4v2H4V5h4l1-2Zm-3 5h12l-.9 12a2 2 0 0 1-2 1.8H8.9a2 2 0 0 1-2-1.8L6 8Zm4 2v8h2v-8h-2Zm4 0v8h2v-8h-2Z",
  edit: "M15.6 3.4a2.2 2.2 0 0 1 3.1 0l1.9 1.9a2.2 2.2 0 0 1 0 3.1L9.4 19.6 4 21l1.4-5.4L15.6 3.4Zm1.6 2-1.5 1.5 1.9 1.9 1.5-1.5-1.9-1.9Z",
  plus: "M10.8 4h2.4v6.8H20v2.4h-6.8V20h-2.4v-6.8H4v-2.4h6.8V4Z",
  arrow: "M12.6 5.4 11.2 6.8l4 4H4v2.4h11.2l-4 4 1.4 1.4L19.4 12l-6.8-6.6Z",
  clock: "M12 2.5a9.5 9.5 0 1 1 0 19 9.5 9.5 0 0 1 0-19Zm0 3a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13Zm-1 2h2v4.4l3 1.8-1 1.7-4-2.4V7.5Z",
  globe: "M12 2.5a9.5 9.5 0 1 1 0 19 9.5 9.5 0 0 1 0-19Zm-7 7.2h3.4c.1-1.2.4-2.3.8-3.2a7.5 7.5 0 0 0-4.2 3.2Zm4.2 2h-3.4v.6h3.4v-.6Zm6.6 0h3.4v.6h-3.4v-.6Zm-2 0h-3.6v.6h3.6v-.6Zm-3.2 2.1h-3.4v.7h3.4v-.7Zm5.2 0h3.4v.6h-3.4v-.6Zm-5.2 0h2.2c-.1 1.2-.4 2.4-.8 3.3a7.5 7.5 0 0 1-1.4-3.3Zm4.6 0h2.2a7.5 7.5 0 0 1-4.2 3.9c.9-.9 1.6-2.3 2-3.9Z",
  layers: "M12 2.4 2.2 7.2 12 12l9.8-4.8L12 2.4ZM2.2 11.5 12 16.3l9.8-4.8-1.8-.9L12 14.4l-8-3.8-1.8.9Zm0 4.5L12 20.8l9.8-4.8-1.8-.9L12 18.9l-8-3.8-1.8.9Z",
  x: "M6.4 4.6 12 10.2l5.6-5.6 1.8 1.8L13.8 12l5.6 5.6-1.8 1.8L12 13.8l-5.6 5.6-1.8-1.8L10.2 12 4.6 6.4l1.8-1.8Z",
  refresh: "M12 3.5a8.5 8.5 0 0 1 7.6 4.7V4h2.2v7.4h-7.4V9.2h4.2A6.3 6.3 0 0 0 5.7 12H3.4A8.6 8.6 0 0 1 12 3.5Zm0 17a8.5 8.5 0 0 1-7.6-4.7V20H2.2v-7.4h7.4v2.2H5.4A6.3 6.3 0 0 0 18.3 12h2.3a8.6 8.6 0 0 1-8.6 8.5Z",
  external: "M13 3h8v8h-2.6V7.3l-7.7 7.7-1.8-1.8 7.7-7.7H13V3ZM5.2 5.8H11v2.4H5.4v10.4h10.4V13H18v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7.8a2 2 0 0 1 2.2-2Z",
  alert: "M12 2.8 22 20.5H2L12 2.8Zm0 5.4-4.6 8.1h9.2L12 8.2Zm-1.2 1.2h2.4v3.4h-2.4V9.4Zm0 4.4h2.4v2h-2.4v-2Z",
  zap: "M13.4 2 4 13.6h5.8L8.8 22l9.8-12.4h-5.9L13.4 2Z",
  bolt: "M11 3 5 12h5l-1 9 8-11h-5l-1-7Z",
  image: "M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm2.6 9.6L4.4 17.2h15.2l-4.2-6.4-3 4.2-1.4-1.4-4.4 6V14.6ZM8.2 8.2a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6Z",
  file: "M6 2.5h8l5 5V21a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 21V4a1.5 1.5 0 0 1 1-1.5Zm1.2 9h7.2v2H7.2v-2Zm0 4h7.2v2H7.2v-2Z",
  chevron: "M8.6 5.3 15.8 12l-7.2 6.7-1.6-1.7L12.5 12 7 6.9l1.6-1.6Z",
  menu: "M4 6h16v2.4H4V6Zm0 4.8h16v2.4H4v-2.4Zm0 4.8h16V18H4v-2.4Z",
  shield: "M12 2.5 4.5 5.6v5.7c0 4.6 3.1 8.6 7.5 10.2 4.4-1.6 7.5-5.6 7.5-10.2V5.6L12 2.5Zm-1.2 12.4-2.8-2.8 1.6-1.6 1.2 1.2 4-4 1.6 1.6-5.6 5.6Z",
  wallet: "M4 5h15a2 2 0 0 1 2 2v1.5h-9.5A2.5 2.5 0 0 0 9 11v3a2.5 2.5 0 0 0 2.5 2.5H21V18a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm5.5 6.5H22v4.5H9.5V11.5Zm8 1.2a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z",
  users: "M9 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8Zm0 10c4 0 7 2.2 7 5v1.5H2V19c0-2.8 3-5 7-5Zm8-8.6a3.6 3.6 0 0 1 0 7v-2a1.7 1.7 0 0 0 0-3.2V5.4Zm1.5 8.2c2.2.7 3.5 2.3 3.5 4.4v1.5h-4V19c0-2-.8-3.8-2.2-5h2.7Z",
  rocket: "M14 3c4.2-.6 7 .1 7 0 0 .1.6 2.9 0 7-.5 3.5-2.7 6.3-6 8.2L13 21l-2.2-4.2L8 14l-2.8 1.2L6 12c1.9-3.3 4.7-5.5 8-9Zm.8 5.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6ZM7 17l-2.5 2.5 1.4 1.4L8.4 18.4 7 17Z",
  scissors: "M6.5 3.2 14 14.2l-1.7 2.1L4.8 5.3l1.7-2.1Zm11 0 1.7 2.1L10.6 18a3.4 3.4 0 1 1-2-1.6l8.9-13.2ZM6 14.8a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6Zm12 0a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6Z",
  megaphone: "M3 10v4a2 2 0 0 0 2 2h2l6 4V4L7 8H5a2 2 0 0 0-2 2Zm12-2.8 3.5 1.8v6l-3.5 1.8V7.2ZM6.5 18h2.4l1 3.5H7.5L6.5 18Z",
  music: "M9 4.5 20 2v12.2a3 3 0 1 1-2-2.8V7.2l-7 1.6v8.4a3 3 0 1 1-2-2.8V4.5Z",
  note: "M5 3h11l4 4v14H5V3Zm3 8h8v2H8v-2Zm0 4h6v2H8v-2Z",
  badge: "M12 2.5 15 5l3.7.2.9 3.6 2.4 2.9-2.4 2.9-.9 3.6-3.7.2L12 21.5 9 18.9l-3.7-.2-.9-3.6L2 12.9l2.4-2.9.9-3.6L9 5l3-2.5Zm-1.2 12.4-2.8-2.8 1.6-1.6 1.2 1.2 4-4 1.6 1.6-5.6 5.6Z",
  library: "M4 4h3v16H4V4Zm5 1h3v15H9V5Zm5.2-.8 2.9-.8 4.2 14.8-2.9.8L14.2 4.2Z",
  clips: "M3 5.5A2.5 2.5 0 0 1 5.5 3h13A2.5 2.5 0 0 1 21 5.5v13a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 18.5v-13Zm6.2 3.3v6.4l5.4-3.2-5.4-3.2Z",
  projects: "M3 4h7v7H3V4Zm11 0h7v7h-7V4ZM3 13h7v7H3v-7Zm11 0h7v7h-7v-7Z",
  chat: "M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9.5L4 21v-4H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm3 4v2h10V8H7Zm0 4v2h6v-2H7Z",
  eye: "M12 5c5.2 0 9.1 3.7 10.4 6.4.3.4.3.8 0 1.2C21.1 15.3 17.2 19 12 19s-9.1-3.7-10.4-6.4a1.3 1.3 0 0 1 0-1.2C2.9 8.7 6.8 5 12 5Zm0 3.2a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6Zm0 2.2a1.6 1.6 0 1 1 0 3.2 1.6 1.6 0 0 1 0-3.2Z",
  filter: "M3 5h18v2.4H3V5Zm3 5.8h12V13H6v-2.2Zm3 5.8h6v2.2H9v-2.2Z",
  grid: "M4 4h7v7H4V4Zm9 0h7v7h-7V4ZM4 13h7v7H4v-7Zm9 0h7v7h-7v-7Z",
  star: "M12 2.8 15 8.9l6.7 1-4.8 4.7 1.1 6.6L12 18l-6 3.2 1.1-6.6L2.3 9.9l6.7-1L12 2.8Z",
  pause: "M6 4h4v16H6V4Zm8 0h4v16h-4V4Z",
  volume: "M3 9h4l5-4v14l-5-4H3V9Zm12.2-2.4a7 7 0 0 1 0 10.8v-2.4a4.5 4.5 0 0 0 0-6v-2.4Zm2.4-2.8a10.5 10.5 0 0 1 0 16.4v-2.4a7.6 7.6 0 0 0 0-11.6V3.8Z",
  send: "M3 3.5 21 12 3 20.5l2.2-7L15 12l-9.8-1.5L3 3.5Z",
  brain: "M9.5 3A4.5 4.5 0 0 1 12 4.2 4.5 4.5 0 0 1 14.5 3 4.5 4.5 0 0 1 19 7.5c0 .6-.1 1.1-.3 1.6A4 4 0 0 1 19 16a4.5 4.5 0 0 1-4.5 4.5c-1 0-1.9-.3-2.5-.9-.6.6-1.5.9-2.5.9A4.5 4.5 0 0 1 5 16a4 4 0 0 1 .3-6.9A4.6 4.6 0 0 1 5 7.5 4.5 4.5 0 0 1 9.5 3Z",
  wand: "M14.5 3.5 16 7l3.5 1.5L16 10l-1.5 3.5L13 10 9.5 8.5 13 7l1.5-3.5ZM4 14l6 6 1.7-1.7-6-6L4 14Zm12.5-1 .9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9.9-2.1Z",
  user: "M12 3a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9Zm0 11c4.4 0 8 2.4 8 5.5V21H4v-1.5C4 16.4 7.6 14 12 14Z",
  settings: "M12 8.2a3.8 3.8 0 1 1 0 7.6 3.8 3.8 0 0 1 0-7.6Zm-1-6.2h2l.5 2.4 1.6.7 2.1-1.4 1.4 1.4-1.4 2.1.7 1.6 2.4.5v2l-2.4.5-.7 1.6 1.4 2.1-1.4 1.4-2.1-1.4-1.6.7-.5 2.4h-2l-.5-2.4-1.6-.7-2.1 1.4-1.4-1.4 1.4-2.1-.7-1.6L3 13v-2l2.4-.5.7-1.6L4.7 6.8 6.1 5.4l2.1 1.4 1.6-.7L11 2Z",
  list: "M4 5h2.5v2.5H4V5Zm5 0h11v2.5H9V5ZM4 10.8h2.5v2.5H4v-2.5Zm5 0h11v2.5H9v-2.5ZM4 16.5h2.5V19H4v-2.5Zm5 0h11V19H9v-2.5Z",
  bookmark: "M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1Z",
  sun: "M12 7a5 5 0 1 1 0 10 5 5 0 0 1 0-10Zm0-5h1v4h-2V2h1Zm0 18h1v2h-2v-4h1v2ZM2 11h4v2H2v-2Zm16 0h4v2h-4v-2ZM4.9 4.9l1.4-1.4 2.8 2.8-1.4 1.4L4.9 4.9Zm10 10 1.4-1.4 2.8 2.8-1.4 1.4-2.8-2.8Zm2.8-10 1.4 1.4-2.8 2.8-1.4-1.4 2.8-2.8Zm-10 10 1.4 1.4-2.8 2.8-1.4-1.4 2.8-2.8Z",
  folderOpen: "M3 5.5A2.5 2.5 0 0 1 5.5 3h3.2c.7 0 1.4.3 1.9.8l1.2 1.2h6.7A2.5 2.5 0 0 1 21 7.5V9H6.2L3 17.5v-12Zm1.6 16L8 11h14l-3.4 10.5H4.6Z"
};

export function Icon({ name, size = 18, className = "" }: { name: string; size?: number; className?: string }) {
  const d = ICONS[name] || ICONS.sparkles;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      className={`icn icn-${name} ${className}`.trim()}
      aria-hidden="true"
      focusable="false"
    >
      <path d={d} fillRule="evenodd" clipRule="evenodd" />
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
        <svg viewBox="0 0 44 44" width="36" height="36">
          <rect x="1" y="1" width="42" height="42" rx="14" fill="#2a1811" />
          <rect x="1" y="1" width="42" height="42" rx="14" fill="none" stroke="#f3ecdf" strokeOpacity=".18" />
          <path d="M16.5 12.8c0-1.1 1.2-1.8 2.1-1.2l13 8.2c.9.5.9 1.8 0 2.4l-13 8.2c-.9.6-2.1-.1-2.1-1.2V12.8Z" fill="#f3ecdf" />
          <path d="M11.5 15.5h3.2M11.5 22h2.6M11.5 28.5h3.2" stroke="#d8673a" strokeWidth="2.6" strokeLinecap="round" />
          <circle cx="33.5" cy="10.5" r="4.6" fill="#b8491e" stroke="#f3ecdf" strokeWidth="1.8" />
        </svg>
      </span>
      {!compact && (
        <span className="logo-word">
          <span className="logo-name">
            CLIP<span className="amp">&amp;</span>GO
          </span>
          <span className="logo-by">Studio de clipping · SuccessNFB</span>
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
  dismissed?: boolean;
}
const ToastCtx = createContext<(message: string, kind?: ToastKind) => void>(() => {});
export function useToast() {
  return useContext(ToastCtx);
}

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Garde un élément monté le temps de sa sortie animée (150 ms, ou 0 ms en mouvement réduit).
 * `endExit` est à brancher sur `onAnimationEnd` : le démontage suit la fin réelle de l'animation,
 * avec un minuteur de secours si l'événement n'arrive pas (animation coupée, onglet en arrière-plan).
 */
export function usePresence(open: boolean, exitMs = 150) {
  const [mounted, setMounted] = useState(open);
  const timer = useRef<number | null>(null);
  const clearTimer = useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);
  const endExit = useCallback(() => {
    clearTimer();
    setMounted(false);
  }, [clearTimer]);
  useEffect(() => {
    if (open) {
      clearTimer();
      setMounted(true);
      return;
    }
    if (!mounted) return;
    const reduce = prefersReducedMotion();
    timer.current = window.setTimeout(endExit, reduce ? 0 : exitMs + 80);
    return clearTimer;
  }, [open, mounted, exitMs, clearTimer, endExit]);
  return { mounted, closing: mounted && !open, endExit };
}

const TOAST_LIFETIME_MS = 5200;

function ToastView({ item, onDone }: { item: ToastItem; onDone: (id: number) => void }) {
  const [visible, setVisible] = useState(true);
  const { mounted, closing, endExit } = usePresence(visible && !item.dismissed, 150);
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(false), TOAST_LIFETIME_MS);
    return () => window.clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (!mounted) onDone(item.id);
  }, [mounted, item.id, onDone]);
  if (!mounted) return null;
  return (
    <div
      className={`toast toast-${item.kind}${closing ? " is-leaving" : ""}`}
      onAnimationEnd={closing ? endExit : undefined}
    >
      <span className="toast-dot" />
      <span>{item.message}</span>
    </div>
  );
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback((message: string, kind: ToastKind = "info") => {
    const id = Date.now() + Math.random();
    setItems((prev) => {
      const active = prev.filter((t) => !t.dismissed);
      if (active.length >= 4) {
        const oldest = active[0];
        return [...prev.map((t) => (t.id === oldest.id ? { ...t, dismissed: true } : t)), { id, message, kind }];
      }
      return [...prev, { id, message, kind }];
    });
  }, []);
  const remove = useCallback((id: number) => {
    setItems((prev) => prev.filter((t) => t.id !== id));
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" aria-live="polite">
        {items.map((t) => (
          <ToastView key={t.id} item={t} onDone={remove} />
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
  const { mounted, closing, endExit } = usePresence(open, 150);
  useEffect(() => {
    if (!mounted) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && open) onClose();
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [mounted, open, onClose]);
  if (!mounted) return null;
  return (
    <div
      className={`modal-backdrop${closing ? " is-closing" : ""}`}
      aria-hidden={closing || undefined}
      onMouseDown={(e) => !closing && e.target === e.currentTarget && onClose()}
      onAnimationEnd={closing ? endExit : undefined}
    >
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
  const active = ["queued", "claimed", "downloading", "transcribing", "analyzing", "rendering"].includes(status);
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

/** Tuile de style aux couleurs de la landing (crème, « Aa » encre, point terre cuite). */
export function StyleSwatch({ size = 44 }: { styleId?: StyleId; size?: number }) {
  return (
    <span className="style-swatch" style={{ width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.42)) }} aria-hidden="true">
      <b>Aa</b>
      <span />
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
