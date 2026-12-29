---
name: ComfyStudio
description: Dark desaturated espresso creative studio with subtle procedural Gruvbox sage/aqua aura, icon-first controls, and unified editorial cards.
colors:
  ground: "#070605"
  ground_alt: "#090807"
  panel: "#151210"
  elevated: "#1f1b18"
  surface_glass_top: "rgba(22, 19, 17, 0.86)"
  surface_glass_bottom: "rgba(13, 11, 10, 0.92)"
  line: "rgba(232, 224, 212, 0.10)"
  line_subtle: "rgba(232, 224, 212, 0.08)"
  ink: "#e8e2d8"
  ink_bright: "#f3eee6"
  ink_muted: "#8e8478"
  sage: "#a9c292"
  sage_deep: "#689d6a"
  sage_soft: "rgba(169, 194, 146, 0.14)"
  sage_edge: "rgba(169, 194, 146, 0.42)"
  sage_ink: "#11130e"
  aqua: "#83a598"
  blue: "#458588"
  mist: "#cfe0d6"
  danger: "#fb4934"
  danger_ink: "#fb8a7a"
typography:
  display:
    fontFamily: "\"Archivo SemiBold\", \"Space Grotesk\", sans-serif"
  body:
    fontFamily: "\"Manrope\", \"Inter\", sans-serif"
    fontSize: "13px"
    lineHeight: 1.4
  mono:
    fontFamily: "\"JetBrains Mono\", \"IBM Plex Mono\", monospace"
rounded:
  sm: "10px"
  md: "14px"
  lg: "18px"
  xl: "24px"
  pill: "999px"
spacing:
  rail_width: "56px"
  composer_width: "780px"
  detail_sidebar_width: "364px"
  civitai_drawer_width: "368px"
  gap_gallery: "12px"
components:
  primary_cta:
    background: "linear-gradient(145deg, #c6dbb2, #8fb085)"
    color: "{colors.sage_ink}"
    rounded: "{rounded.pill}"
  active_pill:
    backgroundColor: "{colors.sage_soft}"
    borderColor: "{colors.sage_edge}"
    color: "{colors.sage}"
---

# ComfyStudio — Design Contract

## 1. Atmosphere & Color

- **Single dark theme:** desaturated espresso base (`#070605` / `#090807`) paired strictly with Gruvbox pastel sage (`#a9c292` / `#689d6a`) and aqua/blue (`#83a598` / `#458588`).
- **No yellow/orange accents.**
- **Procedural background:** subtle corner radial auras with slow drift (`prefers-reduced-motion` respected) and faint SVG grain strictly **behind** media (`z-index` below images). Outputs remain 100% opaque and untinted.

## 2. Layout & Responsive Rules

- **No global top bar.** Vertical space belongs to the gallery and editorial views.
- **Floating left rail (`56px`, icon-only):** brand mark, populated app groups, Apps catalog, Gallery, LoRAs, Prompt Library, Preset Maker, Settings, and Back to ComfyUI (always last, with live status LED).
- **Floating bottom composer (`<= 780px` desktop):**
  - On viewports `<= 720px`, anchored cleanly between rail and viewport edge (`left: 68px; right: 12px; bottom: 12px`), wrapping pills with `gap: 5px` and right-aligned action cluster (`margin-left: auto`).
  - `QueueDock` moves to top-right (`top: 12px; right: 12px`) on mobile so it never overlaps the Composer CTA.
- **Anchored popovers:** every composer popover opens above its pill (`.pill-anchor`).
- **Style & Refine-Only cues:**
  - `style_ref` thumbnails use an accent border (`--accent-line`) and `Estilo` badge.
  - Text-only multimodal apps render a dashed border and `Só Refine` tag so users clearly distinguish AI-only visual guides from model inputs.
- **Zero-apps onboarding card:** uses `--radius-xl`, muted mono command chips, and quick action pills for Prompts, Preset Maker, and LoRAs.
- **SVG icons only:** UI chrome uses `lucide-react` icons without decorative emojis.
