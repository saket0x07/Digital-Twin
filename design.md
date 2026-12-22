---
version: beta
name: Digital Twin — Obsidian Chrome & Frosted Glassmorphism (Kinfolk Editorial Core)
description: |
  Digital Twin pairs Kinfolk's restrained monochrome typography and editorial
  hierarchy with an Obsidian Chrome & Frosted Glassmorphism spatial layer.
  Deep obsidian canvas gradients (#1B1D24 -> #0B0C10 -> #060709) host sculpted
  achromatic chrome spheres and luminous rings positioned behind translucent
  frosted-glass panels (backdrop-filter blur 22px–30px, crisp hairline borders,
  and top specular highlights). Every surface across the landing page, auth
  flows, one-time onboarding, profile workspace, audit dashboard, and privacy
  policy shares this unified glassmorphic visual language.
source:
  inspiredBy: "https://www.kinfolk.com/ + Obsidian Frosted Glass Mockup"
  updatedAt: 2026-12-22
  tokensMeasured: true
colors:
  primary: "#FFFFFF"
  canvas: "#090A0D"
  backdrop-radial-top: "#1B1D24"
  backdrop-radial-mid: "#0B0C10"
  backdrop-radial-base: "#060709"
  ink: "#F5F5F5"
  ash-accent: "#DBDED5"
  neutral-1: "#9EA4B0"
  neutral-2: "#C7CCD6"
  neutral-3: "rgba(255, 255, 255, 0.055)"
  glass-fill: "rgba(255, 255, 255, 0.085)"
  glass-fill-subtle: "rgba(255, 255, 255, 0.04)"
  glass-border: "rgba(255, 255, 255, 0.18)"
  glass-border-strong: "rgba(255, 255, 255, 0.36)"
  glass-highlight: "rgba(255, 255, 255, 0.24)"
  input-surface: "rgba(9, 10, 13, 0.65)"
typography:
  display-lg:
    fontFamily: Kinfolk-Serif-Deck
    fontSize: clamp(36px, 5vw, 60px)
    fontWeight: 400
    lineHeight: 1.04
    letterSpacing: -0.5px
  display-md:
    fontFamily: Kinfolk-Serif-Deck
    fontSize: clamp(32px, 4.2vw, 50px)
    fontWeight: 400
    lineHeight: 1.04
    letterSpacing: -0.5px
  heading-md:
    fontFamily: Kinfolk-Serif-Deck
    fontSize: clamp(24px, 2.6vw, 32px)
    fontWeight: 400
    lineHeight: 1.19
    letterSpacing: -0.16px
  heading-sm:
    fontFamily: Kinfolk-Serif-Deck
    fontSize: clamp(21px, 2vw, 25px)
    fontWeight: 400
    lineHeight: 1.16
    letterSpacing: -0.12px
    textTransform: uppercase
  body-xl:
    fontFamily: Kinfolk-Serif-Deck
    fontSize: clamp(20px, 2.2vw, 25px)
    fontWeight: 400
    lineHeight: 1.24
    letterSpacing: -0.12px
  body-lg:
    fontFamily: Kinfolk-Sans
    fontSize: 15px
    fontWeight: 400
    lineHeight: 1.45
    letterSpacing: 0.15px
  body-md:
    fontFamily: Kinfolk-Sans
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.38
    letterSpacing: 0.39px
  eyebrow:
    fontFamily: Kinfolk-Sans
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.31
    letterSpacing: 0.9px
    textTransform: uppercase
  label:
    fontFamily: Kinfolk-Sans
    fontSize: 15px
    fontWeight: 400
    lineHeight: 1.33
    letterSpacing: 0.25px
rounded:
  window: 16px
  card: 14px
  stat: 12px
  alert: 10px
  control: 8px
  chip: 6px
  pill: 999px
spacing:
  xxs: 4px
  xs: 16px
  sm: 20px
  md: 24px
  lg: 32px
  xl: 40px
  xxl: 44px
  xxxl: 52px
  section: 60px
  band: 72px
borderWidths:
  hairline: 1px
elevationStrategy: frosted-glass-and-chrome-orbs
themes:
  web:
    mode: obsidian-glass
    bg: "#090A0D"
    surface: "rgba(255, 255, 255, 0.08)"
    surfaceSubtle: "rgba(255, 255, 255, 0.04)"
    text: "#FFFFFF"
    textSecondary: "#C7CCD6"
    textMuted: "#9EA4B0"
    border: "rgba(255, 255, 255, 0.18)"
    accent: "#FFFFFF"
    accentFg: "#090A0D"
    hoverAccent: "#DBDED5"
    elevation: "backdrop-blur(26px) + specular-inset + deep-obsidian-shadow"
  extension-dark:
    bg: "#0F0F10"
    surface: "#1D1D1E"
    surfaceRaised: "#29292A"
    text: "#F5F5F5"
    textMuted: "#9E9E9E"
    border: "#353536"
    accent: "#F5F5F5"
    accentFg: "#0B0B0C"
  extension-light:
    bg: "#FFFFFF"
    surface: "#DBDED5"
    surfaceRaised: "#D2D5CC"
    text: "#000000"
    textMuted: "#595959"
    border: "#E0E0E0"
    accent: "#000000"
    accentFg: "#FFFFFF"
---

# Digital Twin Design System — Obsidian Chrome & Frosted Glassmorphism

## 1. Visual Theme & Atmosphere

Digital Twin merges Kinfolk's high-contrast serif/sans editorial clarity with an **Obsidian Chrome & Frosted Glassmorphism** spatial canvas. Instead of flat white rectangles or rigid black frames, content lives inside translucent frosted-glass windows and panels floating above sculpted monochrome 3D chrome spheres and halo rings.

**Key Characteristics**
- **Strict Achromatic Discipline:** Zero neon SaaS gradients or loud brand hues. Depth is achieved with obsidian (#060709–#1B1D24), brushed platinum chrome orbs, crisp white primary ink (#FFFFFF), cool silver secondary copy (#C7CCD6), and warm stone ash highlights (#DBDED5).
- **Translucent Frosted Surfaces:** Major windows (`lp-glass-window`) and workspace panels (`panel-box`, `panel-box-alt`, `stat-card`, `workflow-card`) use multi-stop translucent white fills (`rgba(255, 255, 255, 0.085)` -> `0.028`) paired with `backdrop-filter: blur(22px–30px) saturate(125%)`, `1px solid rgba(255, 255, 255, 0.18)` borders, and an upper specular inset edge (`inset 0 1px 0 rgba(255, 255, 255, 0.24)`).
- **Sculpted Ambient Layering:** Ambient chrome orbs (`.lp-orb--chrome-lg`, `.lp-orb--chrome-sm`, `.lp-orb--ring`, `.lp-orb--glow-left`) sit at `z-index: 0` behind `.main-content` (`z-index: 2`), softly refracting through the frosted panes.
- **Editorial Typography:** Tight-tracked serif display headlines (`Kinfolk-Serif-Deck`) contrast cleanly with crisp sans-serif UI controls and body text (`Kinfolk-Sans`).
- **Tactile Rounded-Glass Geometry:** Smooth concentric radii across the web app: `16px` browser frames, `14px` cards, `12px` stat tiles, `8px` buttons & inputs, `6px` badges & tags, and `999px` filter pills.

## 2. Color Palette & Roles

| Role | Token | Value | Usage |
|---|---|---|---|
| Obsidian Canvas | `--canvas` | `#090A0D` | Root document fallback & high-contrast dark buttons ink |
| Atmospheric Backdrop | `radial-gradient` | `#1B1D24` -> `#0B0C10` -> `#060709` | Page shell studio background behind all glass cards |
| Primary Ink / CTA Fill | `--primary` | `#FFFFFF` | Display headings, active indicators, primary CTA fills |
| Body Ink | `--text` | `#F5F5F5` | Default readable copy, labels, form text |
| Secondary Ink | `--neutral-2` | `#C7CCD6` | Subtitles, paragraph descriptions, explanatory prose |
| Muted / Eyebrow Ink | `--neutral-1` | `#9EA4B0` | Eyebrows, timestamps, metadata, placeholders |
| Warm Stone Accent | `--ash-accent` | `#DBDED5` | Hover fill for primary CTAs and warning accents |
| Frosted Surface | `--glass-fill` | `rgba(255, 255, 255, 0.085)` -> `0.028` | Cards, panels, frosted auth/workspace frames |
| Subtle Surface | `--neutral-3` / `--surface-alt` | `rgba(255, 255, 255, 0.04–0.055)` | Secondary bands, stat tiles, empty-state boxes |
| Input Field Surface | `--input-surface` | `rgba(9, 10, 13, 0.65)` | Recessed dark-glass text inputs, selects, textareas |
| Hairline Edge | `--border` | `rgba(255, 255, 255, 0.16–0.20)` | Glass panel borders, table dividers, structural rules |

## 3. Typography Rules

- **Headlines (`Kinfolk-Serif-Deck`):** Negative letter-spacing (`-0.5px` display, `-0.16px` headings), weight `400`, rendered in `#FFFFFF`.
- **Interface & Body (`Kinfolk-Sans`):** Clean neutral tracking (`0.15px` body-lg at `15px`, `0.39px` body-md at `13px`, `0.78px–0.9px` uppercase eyebrows at `12px–13px`).
- **Accessibility & Contrast:** All descriptive copy on obsidian frosted surfaces uses `#C7CCD6` or `#F5F5F5`, never low-contrast dark grays.

## 4. Component Stylings (Web Application)

### Sticky Frosted Masthead & Footer
- **Masthead (`.masthead`):** Sticky top bar (`z-index: 40`), `background: rgba(11, 12, 16, 0.72)`, `backdrop-filter: blur(22px) saturate(130%)`, bottom hairline `1px solid rgba(255, 255, 255, 0.14)`.
- **Navigation Actions:** Active route underlined (`text-underline-offset: 6px`), `.nav-signout` & mobile `.nav-toggle` rendered as translucent `6px` rounded glass buttons.
- **Footer (`.site-footer`):** Anchored at bottom (`min-height: 72px`), `background: rgba(10, 11, 15, 0.9)`, `border-top: 1px solid rgba(255, 255, 255, 0.14)`.

### Frosted Windows & Panels
- **Showcase Window (`.lp-glass-window`):** `16px` radius, macOS three-dot title bar (`.lp-window-bar`), deep obsidian elevation shadow (`0 32px 80px rgba(0, 0, 0, 0.62)`), specular upper highlight.
- **Cards & Panels (`.panel-box`, `.panel-box-alt`, `.editorial-plate`, `.lp-glass-card`):** `14px` radius, frosted blur `24px–26px`, `1px solid rgba(255, 255, 255, 0.18)`, `inset 0 1px 0 rgba(255, 255, 255, 0.24)`.
- **Stat Tiles (`.stat-card`, `.lp-metric-box`):** `12px` radius, subtle `rgba(255, 255, 255, 0.05)` fill, large serif numeric readout (`32px`, `#FFFFFF`).

### Buttons
- **Primary Button (`button`, `.btn-primary`, `.lp-btn-glass-primary`):** Solid crisp white `#FFFFFF` background, `#090A0D` obsidian text, `8px` radius, `height: 42px–44px`, `font-weight: 600`, hovers to warm stone `#DBDED5`.
- **Glass Outline Button (`button.secondary`, `.btn-outline`, `.lp-btn-glass-outline`):** `rgba(255, 255, 255, 0.06)` background with `backdrop-filter: blur(12px)`, `1px solid rgba(255, 255, 255, 0.26)`, `#F5F5F5` text, `8px` radius; hovers cleanly to `rgba(255, 255, 255, 0.14)`.
- **Compact Action (`.btn-sm-outline`):** `6px` radius, translucent glass border, `min-height: 32px`.

### Inputs, Selects & Forms
- **Text / Email / Password / URL / Textarea / Select:** Recessed dark-glass fill `rgba(9, 10, 13, 0.65)`, `1px solid rgba(255, 255, 255, 0.2)`, `8px` radius, `#F5F5F5` text, focus ring `border-color: rgba(255, 255, 255, 0.62); box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.1)`.
- **Select Option Menu:** Explicit `#12141A` dark option background so native browser menus remain legible.
- **File Upload (`input[type="file"]`):** Dashed translucent border (`1px dashed rgba(255, 255, 255, 0.28)`), subtle frosted background.
- **Alerts & Banners (`.inline-alert`, `.retry-banner`):** `10px` radius (`0px` full-width for top retry bar), frosted `rgba(255, 255, 255, 0.07)` fill with `1px solid rgba(255, 255, 255, 0.24)`.

### Pills, Chips, Badges & Tables
- **Filter Pills (`.pill`):** Rounded `999px`; active state flips to `#FFFFFF` fill + `#090A0D` text.
- **Tag Chips & Badges (`.tag-chip`, `.badge`):** `6px` radius, `rgba(255, 255, 255, 0.07)` glass border. `.badge-ok` highlights high-signal / posted items in `#FFFFFF` / `#090A0D`.
- **Tables (`.table-scroll`):** Frosted divider hairlines (`rgba(255, 255, 255, 0.1)` rows, `0.22` header rule), crisp uppercase sans headers (`#A6AAB4`).

## 5. Layout Principles & Spacing

- **Container:** `max-width: 1372px`, horizontal padding `16px` mobile / `24px` desktop.
- **Sections & Bands:** Generous vertical cadence (`52px–76px`), structural separation achieved through frosted glass cards over radial depth and faint `1px` hairlines (`rgba(255, 255, 255, 0.12)`) rather than opaque color blocks.
- **Mobile Breakpoints:** Responsive stacking at `< 768px` and `< 960px` with full-width collapsible glass mobile drawer navigation.

## 6. Digital Twin Application Mapping

### Web Application (`apps/web`) — Unified Obsidian Frosted Glass System
Every web route renders inside `.page-shell.page-shell--glass` with sticky frosted navigation, ambient sculpted chrome spheres/rings (`z-index: 0`), and translucent frosted-glass cards (`z-index: 2`):
- **Landing Showcase (`/`):** Frosted browser window hero with live X thread -> right-of-tweet overlay preview, Bottleneck vs. Solution comparison (`~15 min context switch` vs. `<3s` 1-click grounded overlay), 4-step `More Active = More Comments = More Profile Views` flywheel, metrics strip, 3-pillar architecture, and auth-aware closing CTA.
- **Authentication (`/login`, `/signup`):** Editorial split composition framed in frosted-glass cards over ambient chrome lighting—contextual serif narrative paired with recessed dark-glass form inputs (`42px` white primary button), plus inline frosted Extension Sync Token panel on authenticated `/login`.
- **One-Time Calibration (`/onboarding`):** Auth-gated 4-section frosted flow (Personal Identity & Goals -> Track A Resume/GitHub/Portfolio RAG -> Track B Voice Print extraction + manual calibration fallback -> Finalize & Enter Workspace), hidden once onboarded.
- **Profile Management (`/profile`):** Dedicated persistent management bands for Personal Identity & Goals, Voice Fingerprint calibration + Re-Extract drawer, Knowledge Base archive table & chunk counter, and Guarded Autopilot Safeguards + Extension Sync Token.
- **Activity Dashboard (`/dashboard`):** Profile metrics strip (`6` frosted stat tiles), platform/status pill filters & keyword search, Safeguards & Extension Bridge controls, and sortable/filterable audit table of every generated, skipped, injected, and posted reply.
- **Privacy (`/privacy`):** Focused single-column frosted glass reading card outlining data processed, strict exclusion guarantees, and account-scoped deletion.

### Hoverable Chrome Extension (`apps/extension`)
- **Theme Strategy:** Uses the derived **Dark Editorial** palette (`#0F0F10` background, `#1D1D1E` surface, `#29292A` raised surface, `#F5F5F5` text, `#9E9E9E` muted text, `#353536` borders) by default to integrate seamlessly over X/LinkedIn feeds, with sharp `0px` card geometry (`Kinfolk-Serif-Deck` handle headers + `Kinfolk-Sans` body), Light/Dark toggle in the draggable HUD drawer, collision-free right-of-tweet docking, and 1-click comment posting + auto-like.
