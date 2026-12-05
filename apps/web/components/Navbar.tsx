"use client";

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
  return (
    <header className="sticky top-0 z-50 h-16 w-full border-b border-[#333333] bg-[#1a1a1a]/95 backdrop-blur-md">
      <div className="mx-auto flex h-full max-w-[1400px] items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-9">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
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

        <div className="flex items-center gap-4">
          <button
            onClick={onRunReplay}
            disabled={busy !== null}
            className="hidden sm:inline-flex h-[34px] items-center text-[14px] font-medium leading-none text-[#c9c9c9] hover:text-[#fbfbfb] transition-colors cursor-pointer disabled:opacity-50"
          >
            {busy === "replay" ? "Verifying..." : "Verify replay"}
          </button>

          <a
            href="#arena"
            className="inline-flex h-[34px] items-center gap-2 rounded-[7px] border border-[#afff9f] bg-transparent px-3.5 text-[14px] font-medium leading-none text-[#fbfbfb] hover:bg-[#afff9f]/10 transition-colors"
          >
            <span>Enter Round #04</span>
            <ArrowUpRightIcon className="h-3.5 w-3.5 text-[#afff9f]" />
          </a>
        </div>
      </div>
    </header>
  );
}
