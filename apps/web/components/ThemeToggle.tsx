"use client";

import { useEffect, useState } from "react";
import { MoonIcon, SunIcon } from "./Icons";

type ThemeMode = "dark" | "light";

/** Persistent Dark / Light theme selector stored under localStorage "assay-theme". */
export function ThemeToggle() {
  const [theme, setTheme] = useState<ThemeMode>("dark");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const current =
      document.documentElement.dataset.theme === "light" ? "light" : "dark";
    setTheme(current);
    setMounted(true);
  }, []);

  function toggleTheme() {
    const next: ThemeMode = theme === "dark" ? "light" : "dark";
    const root = document.documentElement;
    root.dataset.theme = next;
    root.classList.remove("dark", "light");
    root.classList.add(next);
    try {
      localStorage.setItem("assay-theme", next);
    } catch {
      // Ignore storage quota/privacy mode failures; DOM theme still updates.
    }
    setTheme(next);
  }

  const isLight = mounted && theme === "light";

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={isLight ? "Switch to dark mode" : "Switch to light mode"}
      title={isLight ? "Switch to dark mode" : "Switch to light mode"}
      className="inline-flex h-[34px] items-center gap-1.5 rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[13px] font-medium leading-none text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
    >
      {isLight ? (
        <>
          <MoonIcon className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Dark</span>
        </>
      ) : (
        <>
          <SunIcon className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Light</span>
        </>
      )}
    </button>
  );
}
