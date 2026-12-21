---
applyTo: "frontend/app/**/*.{tsx,css}"
---

# Frontend UI rules

Read `docs/ui-guide.md` before changing any screen.

- Reuse components from `components/ui.tsx` first. If new markup must be reused, add a block there and a Component library example.
- Keep the owned shadcn/ui-style primitives. Do not treat neutral scaffold components as an approved final theme.
- Use the type and spacing variables in `styles.css`. Do not add raw hex, per-component font sizes or ad-hoc gaps.
- Fix the source rule. Never append an override block.
- Design empty, loading and error states with the happy path.
- Icon-only controls need `aria-label` and a tooltip. One `h1` per page.
- Solid outlines only. No all-caps text. Sentence case copy, ASD-STE100 style.
- Run the frontend and formatter checks in AGENTS.md. Make a visual pass at 375 and 1280px.
