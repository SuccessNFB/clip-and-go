"use client";

import * as React from "react";

/** "auto" suit la classe `.dark` / `.light` posée sur <html>, puis le thème de l'OS. */
export type SurfaceTheme = "auto" | "light" | "dark";

export function useSurfaceTheme(theme: SurfaceTheme = "auto"): "light" | "dark" {
  const [system, setSystem] = React.useState<"light" | "dark">(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return "light";
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });

  React.useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => setSystem(mq.matches ? "dark" : "light");
    sync();
    mq.addEventListener?.("change", sync);
    return () => mq.removeEventListener?.("change", sync);
  }, []);

  if (theme !== "auto") return theme;
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    if (root.classList.contains("dark")) return "dark";
    if (root.classList.contains("light")) return "light";
  }
  return system;
}
