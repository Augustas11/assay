"use client";

import { useState } from "react";
import { ArrowUpRightIcon } from "./Icons";
import { ThemeToggle } from "./ThemeToggle";

interface NavbarProps {
  busy: string | null;
  roundId?: number;
  onRunReplay: () => void;
}

export function AssayLogo() {
  return (
    <span className="inline-flex items-center gap-2.5 leading-none">
      <svg
        width="19"
        height="22"
        viewBox="3 1.5 18 21"
        fill="none"
        aria-hidden="true"
        className="block shrink-0"
      >
        <path
          d="M12 2.5L20 7.1V16.9L12 21.5L4 16.9V7.1L12 2.5Z"
          stroke="var(--accent-ink)"
          strokeWidth="1.5"
        />
        <path
          d="M8.5 15.5L12 7L15.5 15.5M9.8 13H14.2"
          stroke="var(--text-primary)"
          strokeWidth="1.5"
          strokeLinecap="square"
        />
      </svg>
      <span className="font-display text-[15px] font-bold tracking-[0.14em] uppercase leading-none text-[var(--text-primary)]">
        ASSAY
      </span>
    </span>
  );
}

export function Navbar({ busy, roundId, onRunReplay }: NavbarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const roundLabel = String(roundId ?? 4).padStart(2, "0");

  return (
    <header className="sticky top-0 z-50 w-full border-b border-[var(--border-hairline)] bg-[var(--bg-nav)] backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-[1400px] items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-9">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              setMobileOpen(false);
              if (window.location.hash) {
                window.history.replaceState(
                  null,
                  "",
                  window.location.pathname + window.location.search,
                );
              }
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
            className="inline-flex items-center leading-none focus:outline-none"
          >
            <AssayLogo />
          </a>
          <nav className="hidden md:flex items-center gap-7 text-[14px] font-medium leading-none text-[var(--text-secondary)]">
            <a
              href="#arena"
              className="inline-flex items-center leading-none hover:text-[var(--text-primary)] transition-colors"
            >
              Arena
            </a>
            <a
              href="#leaderboard"
              className="inline-flex items-center leading-none hover:text-[var(--text-primary)] transition-colors"
            >
              Leaderboard
            </a>
            <a
              href="#workbench"
              className="inline-flex items-center leading-none hover:text-[var(--text-primary)] transition-colors"
            >
              Workbench
            </a>
            <a
              href="#api"
              className="inline-flex items-center leading-none hover:text-[var(--text-primary)] transition-colors"
            >
              BYO Agent
            </a>
            <a
              href="#faq"
              className="inline-flex items-center leading-none hover:text-[var(--text-primary)] transition-colors"
            >
              FAQ
            </a>
          </nav>
        </div>

        <div className="flex items-center gap-2.5 sm:gap-3.5">
          <button
            onClick={onRunReplay}
            disabled={busy !== null}
            className="hidden sm:inline-flex h-[34px] items-center text-[14px] font-medium leading-none text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer disabled:opacity-50"
          >
            {busy === "replay" ? "Verifying..." : "Verify replay"}
          </button>

          <ThemeToggle />

          <a
            href="#arena"
            onClick={() => setMobileOpen(false)}
            className="inline-flex h-[34px] items-center gap-2 rounded-[7px] border border-[var(--accent-border)] bg-transparent px-3.5 text-[14px] font-medium leading-none text-[var(--text-primary)] hover:bg-[var(--accent-tint)] transition-colors"
          >
            <span>Enter Round #{roundLabel}</span>
            <ArrowUpRightIcon className="h-3.5 w-3.5 text-[var(--accent-ink)]" />
          </a>

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label="Toggle navigation"
            aria-expanded={mobileOpen}
            className="inline-flex md:hidden h-[34px] w-[34px] items-center justify-center rounded-[7px] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
          >
            <svg
              className="h-4 w-4"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              aria-hidden="true"
            >
              {mobileOpen ? (
                <>
                  <path d="M4 4L12 12" />
                  <path d="M12 4L4 12" />
                </>
              ) : (
                <>
                  <path d="M2.5 4.5H13.5" />
                  <path d="M2.5 8H13.5" />
                  <path d="M2.5 11.5H13.5" />
                </>
              )}
            </svg>
          </button>
        </div>
      </div>

      {mobileOpen && (
        <nav
          aria-label="Mobile navigation"
          className="md:hidden border-t border-[var(--border-subtle)] bg-[var(--bg-surface-alt)] px-4 py-3 flex flex-col gap-2 text-[14px] font-medium text-[var(--text-secondary)]"
        >
          <a
            href="#arena"
            onClick={() => setMobileOpen(false)}
            className="py-1.5 hover:text-[var(--text-primary)]"
          >
            Arena
          </a>
          <a
            href="#leaderboard"
            onClick={() => setMobileOpen(false)}
            className="py-1.5 hover:text-[var(--text-primary)]"
          >
            Leaderboard
          </a>
          <a
            href="#workbench"
            onClick={() => setMobileOpen(false)}
            className="py-1.5 hover:text-[var(--text-primary)]"
          >
            Workbench
          </a>
          <a
            href="#api"
            onClick={() => setMobileOpen(false)}
            className="py-1.5 hover:text-[var(--text-primary)]"
          >
            BYO Agent
          </a>
          <a
            href="#faq"
            onClick={() => setMobileOpen(false)}
            className="py-1.5 hover:text-[var(--text-primary)]"
          >
            FAQ
          </a>
          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              onRunReplay();
            }}
            disabled={busy !== null}
            className="sm:hidden py-1.5 text-left text-[var(--accent-ink)] hover:underline disabled:opacity-50"
          >
            {busy === "replay" ? "Verifying..." : "Verify replay"}
          </button>
        </nav>
      )}
    </header>
  );
}
