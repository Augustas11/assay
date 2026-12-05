# Assay Design System (De-AI'd, Runware-Faithful)

> Clean-room UI specification for **Assay — Purity testing for AI compute**, refined against `impeccable/craft-floor.md`, `distill.md`, `no-ai-slop`, and `anti-ui-slop`.

## AI-Slop Patterns Removed
- Zero eyebrow/kicker labels above section headings.
- Zero nested cards inside cards, zero radial spotlight gradients, zero one-sided left border stripes (`border-l-2`).
- Zero fake mini-dashboard telemetry widgets in the Hero—replaced by bespoke studio renders (`public/images/hero-sculpture.png` and `public/images/assay-verifier-unit.png`) matching Runware's calm architectural framing.
- Zero raw Unicode UI glyphs (`↗`, `→`, `✓`, `•`)—replaced with uniform `1.5px`-stroke inline SVGs (`components/Icons.tsx`).
- Zero em-dashes or promotional fluff; `JetBrains Mono` reserved strictly for code, ENS names, hashes, and `tabular-nums` telemetry.

## Tokens & Surfaces
- Canvas `#1a1a1a` · Verifier Matte `#111111` · Card `#1c1c1c` · Active `#262626` · Accordion `#2b2b2b`
- Hairline borders `#333333` / `#454545`
- Primary lime `#afff9f` (hover `#90f77c`), primary ink `#fbfbfb`, secondary `#c9c9c9`, muted `#8f8f8f`
- Fonts: `Space Grotesk` (headings), `Figtree` (body), `JetBrains Mono` (code/telemetry)
