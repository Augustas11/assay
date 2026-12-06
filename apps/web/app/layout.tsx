import type { Metadata } from "next";
import { Figtree, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const figtree = Figtree({
  subsets: ["latin"],
  variable: "--font-figtree",
  weight: ["400", "500", "600", "700"],
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  weight: ["400", "500", "600"],
});

export const metadata: Metadata = {
  title: "Assay | Purity Testing for AI Compute",
  description:
    "Open agentic verification marketplace for AI compute purity. Catch silent quantization and model swaps with prefill logprobs, Hedera HCS proofs, ENSv2 discovery, and Bloxchain escrow guardrails.",
};

const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem("assay-theme");var r=document.documentElement;if(t==="light"||t==="dark"){r.dataset.theme=t;r.classList.remove("dark","light");r.classList.add(t);}else{r.dataset.theme="dark";r.classList.add("dark");}}catch(e){}})();`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      data-theme="dark"
      suppressHydrationWarning
      className={`dark ${figtree.variable} ${jetbrainsMono.variable}`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-screen antialiased bg-[var(--bg-canvas)] text-[var(--text-primary)] selection:bg-[#afff9f] selection:text-[#1a1a1a]">
        {children}
      </body>
    </html>
  );
}
