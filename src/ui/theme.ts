import { useSyncExternalStore } from "react";
import { isTauri } from "../lib/db";

export type Theme = "light" | "dark";
const KEY = "tutor-planner-theme";
const listeners = new Set<() => void>();

// Kept in localStorage (not the database) so the right theme is applied before anything renders.
let current: Theme =
  (localStorage.getItem(KEY) as Theme | null) ??
  (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light");

export function applyTheme(t: Theme = current): void {
  current = t;
  document.documentElement.dataset.theme = t;
  // Window title bar follows the theme (Windows / macOS).
  if (isTauri())
    void import("@tauri-apps/api/window").then(({ getCurrentWindow }) => getCurrentWindow().setTheme(t)).catch(() => {});
  listeners.forEach((l) => l());
}

export function setTheme(t: Theme): void {
  localStorage.setItem(KEY, t);
  applyTheme(t);
}

export const useTheme = (): Theme =>
  useSyncExternalStore((l) => {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, () => current);
