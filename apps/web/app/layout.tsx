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

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`dark ${figtree.variable} ${jetbrainsMono.variable}`}
    >
      <body className="min-h-screen antialiased bg-[#1a1a1a] text-[#fbfbfb] selection:bg-[#afff9f] selection:text-[#1a1a1a]">
        {children}
      </body>
    </html>
  );
}
