"use client";

import { useState } from "react";
import { ArrowUpRightIcon } from "./Icons";

interface NavbarProps {
  busy: string | null;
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
          stroke="#afff9f"
          strokeWidth="1.5"
        />
        <path
          d="M8.5 15.5L12 7L15.5 15.5M9.8 13H14.2"
          stroke="#fbfbfb"
          strokeWidth="1.5"
          strokeLinecap="square"
        />
      </svg>
      <span className="font-display text-[15px] font-bold tracking-[0.14em] uppercase leading-none text-[#fbfbfb]">
        ASSAY
      </span>
    </span>
  );
}

export function Navbar({ busy, onRunReplay }: NavbarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <header className="sticky top-0 z-50 w-full border-b border-[#333333] bg-[#1a1a1a]/95 backdrop-blur-md">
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
          <nav className="hidden md:flex items-center gap-7 text-[14px] font-medium leading-none text-[#c9c9c9]">
            <a
              href="#arena"
              className="inline-flex items-center leading-none hover:text-[#fbfbfb] transition-colors"
            >
              Arena
            </a>
            <a
              href="#leaderboard"
              className="inline-flex items-center leading-none hover:text-[#fbfbfb] transition-colors"
            >
              Leaderboard
            </a>
            <a
              href="#workbench"
              className="inline-flex items-center leading-none hover:text-[#fbfbfb] transition-colors"
            >
              Workbench
            </a>
            <a
              href="#api"
              className="inline-flex items-center leading-none hover:text-[#fbfbfb] transition-colors"
            >
              BYO Agent
            </a>
            <a
              href="#faq"
              className="inline-flex items-center leading-none hover:text-[#fbfbfb] transition-colors"
            >
              FAQ
            </a>
          </nav>
        </div>

        <div className="flex items-center gap-3 sm:gap-4">
          <button
            onClick={onRunReplay}
            disabled={busy !== null}
            className="hidden sm:inline-flex h-[34px] items-center text-[14px] font-medium leading-none text-[#c9c9c9] hover:text-[#fbfbfb] transition-colors cursor-pointer disabled:opacity-50"
          >
            {busy === "replay" ? "Verifying..." : "Verify replay"}
          </button>

          <a
            href="#arena"
            onClick={() => setMobileOpen(false)}
            className="inline-flex h-[34px] items-center gap-2 rounded-[7px] border border-[#afff9f] bg-transparent px-3.5 text-[14px] font-medium leading-none text-[#fbfbfb] hover:bg-[#afff9f]/10 transition-colors"
          >
            <span>Enter Round #04</span>
            <ArrowUpRightIcon className="h-3.5 w-3.5 text-[#afff9f]" />
          </a>

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label="Toggle navigation"
            aria-expanded={mobileOpen}
            className="inline-flex md:hidden h-[34px] w-[34px] items-center justify-center rounded-[7px] border border-[#333333] text-[#c9c9c9] hover:border-[#555555] hover:text-[#fbfbfb] transition-colors cursor-pointer"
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
          className="md:hidden border-t border-[#2b2b2b] bg-[#161616] px-4 py-3 flex flex-col gap-2 text-[14px] font-medium text-[#c9c9c9]"
        >
          <a
            href="#arena"
            onClick={() => setMobileOpen(false)}
            className="py-1.5 hover:text-[#fbfbfb]"
          >
            Arena
          </a>
          <a
            href="#leaderboard"
            onClick={() => setMobileOpen(false)}
            className="py-1.5 hover:text-[#fbfbfb]"
          >
            Leaderboard
          </a>
          <a
            href="#workbench"
            onClick={() => setMobileOpen(false)}
            className="py-1.5 hover:text-[#fbfbfb]"
          >
            Workbench
          </a>
          <a
            href="#api"
            onClick={() => setMobileOpen(false)}
            className="py-1.5 hover:text-[#fbfbfb]"
          >
            BYO Agent
          </a>
          <a
            href="#faq"
            onClick={() => setMobileOpen(false)}
            className="py-1.5 hover:text-[#fbfbfb]"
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
            className="sm:hidden py-1.5 text-left text-[#afff9f] hover:underline disabled:opacity-50"
          >
            {busy === "replay" ? "Verifying..." : "Verify replay"}
          </button>
        </nav>
      )}
    </header>
  );
}
