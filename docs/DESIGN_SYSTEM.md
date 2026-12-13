# Design system

Last verified: 2026-12-13 (`Verified from source code`)

Source of truth: CSS custom properties in `src/app/globals.css`, mapped into Tailwind in `tailwind.config.ts`. Do not hard-code hex values in components. Use the semantic tokens.

## Shape and radius rule

The file states a "Shape Consistency Lock":

| Element | Radius |
| --- | --- |
| Chips | 6 px (`--r-sm`) |
| Controls | 10 px (`--r-md` / `--r-lg` scale) |
| Cards and panels | 14 px (`--r-xl`) |
| Sheets | 18 px |
| Pills | full |

Scale tokens: `--r-sm: 6px`, `--r-md: 8px`, `--r-lg: 10px`, `--r-xl: 14px`.

## Colour tokens

Brand values are locked:

| Token | Value |
| --- | --- |
| `--espresso` | `#401D1A` |
| `--cream` | `#E4E0D3` |

Light theme (`:root`):

| Token | Value | Use |
| --- | --- | --- |
| `--canvas` | `#E4E0D3` | Page background |
| `--surface` | `#EDEADE` | Default panel |
| `--surface-raised` | `#F6F4EC` | Raised panel |
| `--surface-sunken` | `#DCD8C9` | Inset area |
| `--ink` | `#401D1A` | Primary text |
| `--ink-2` | `rgba(64,29,26,.78)` | Secondary text |
| `--ink-3` | `rgba(64,29,26,.68)` | Faint text, still WCAG AA |
| `--accent` | `#401D1A` | Actions |
| `--accent-hover` | `#4E2723` | Hover |
| `--on-accent` | `#F6F4EC` | Text on accent |
| `--line` | `rgba(64,29,26,.14)` | Hairline |
| `--line-2` | `rgba(64,29,26,.26)` | Strong line |
| `--focus` | `#401D1A` | Focus ring |
| `--danger` | `#9A2B25` | Destructive only |
| `--stage` | `#14110F` | Image backdrop |

Dark theme (`.dark`), which is the active look because `src/app/layout.tsx` sets `class="dark"`:

| Token | Value |
| --- | --- |
| `--canvas` | `#040406` |
| `--surface` | `#0a0a0e` |
| `--surface-raised` | `#121218` |
| `--surface-sunken` | `#030305` |
| `--ink` | `#f5f5f7` |
| `--ink-2` | `#a8abb3` |
| `--ink-3` | `#6e727c` |

Glass tokens in dark mode: `--glass-blur: 24px`, `--glass-blur-heavy: 40px`, `--glass-saturate: 160%`, plus per-surface translucent backgrounds (`--glass-bg-sidebar`, `--glass-bg-workspace`, `--glass-bg-header`, `--glass-bg-control`, `--glass-bg-card`, `--glass-bg-modal`, `--glass-bg-popover` and their hover values).

Tailwind names: `canvas`, `surface`, `surface-raised`, `ink`, `ink-muted`, `ink-faint`, `accent`, `line`, `danger`, `stage`. Legacy aliases `border`, `background`, `foreground`, `brand` still resolve.

## Typography

- Font: Urbanist, loaded with `next/font/google` (`variable: --font-urbanist`, weights 300 to 800). It is exposed as `sans`, `logo`, and `mono` in Tailwind.
- `.font-logo`: weight 400, letter spacing -0.015em.
- Component sizes follow a small scale: 10 to 12 px for labels, 13 to 14 px for body, 18 to 19 px for modal titles, headings with tight tracking (`tracking-[-0.025em]`).
- Uppercase section labels: 11 px, semibold, wide tracking (`tracking-wider`).

## Spacing and layout

- Tailwind spacing scale. Common gaps: 2, 3, 4, 6 (8 to 24 px).
- Grid columns: user selected, 2 to 6.
- Sidebar fixed on desktop, drawer on mobile.
- Max widths for drawers: `max-w-[400px]` for appearance and account, `max-w-[600px]` for MCP and Pinterest.

## Elevation

Tokens `--shadow-card`, `--shadow-card-hover`, `--shadow-elevated`, `--shadow-dock`. They are tinted with the espresso hue, never pure black.

## Motion

Tokens `--duration-fast: 150ms`, `--duration-normal: 220ms`, `--duration-slow: 320ms`.

Motion library: `framer-motion` and `motion`. Use small fades and slides. Do not add long or looping animations.

## States

- Hover: raise surface opacity, show action buttons on cards.
- Active: accent background with `--on-accent` text.
- Focus: visible ring using `--focus`. Do not remove outlines.
- Disabled: reduced opacity and `cursor-not-allowed`.
- Loading: spinner or skeleton. `InitialLoader` for first paint.

## Dark and light

Both palettes exist. The app runs in dark. `src/lib/theme.ts` can toggle the `dark` class and saves `thumbfeed_theme`, but no control was found that calls it. Treat light mode as `Unverified`.

## Glass appearance

The appearance settings write CSS variables at runtime through `appearanceContext.tsx` (`src/lib/appearance.ts` builds the values). Five glass presets: `liquid`, `clear`, `frosted`, `smoked`, `prism`. Nine wallpapers: `electric-wave`, `ember-void`, `ocean-bokeh`, `emerald-mist`, `nordic-dusk`, `crimson-velvet`, `silver-studio`, `midnight-indigo`, `pure-obsidian`.

The `liquid` preset also has a real GPU preview in the settings: `LiquidGlassPreview.tsx` mounts the `<liquid-glass>` custom element from `public/vendor/liquid-glass.js` (vendored, no external hosts). That element renders true refraction, dispersion and a specular rim over the image it is given. The regular UI surfaces stay CSS glass; the element draws its own image, so it is used for the settings preview only.

Performance mode reduces blur and heavy effects, and it hides the GPU preview.

## Responsive breakpoints

Tailwind defaults: `sm` 640 px, `md` 768 px, `lg` 1024 px, `xl` 1280 px, `2xl` 1536 px. Components use `sm:` and `md:` most often. Mobile behavior: drawer sidebar, fewer header controls, smaller modal padding.

## Accessibility

- Faint text tokens are floored to pass WCAG AA 4.5:1 against their surface (stated in `globals.css`).
- Focus ring token exists and should be used.
- Interactive custom elements handle keyboard activation and have `aria-label` or `title`.
- Modals close on `Escape`.
- Images need alt text. New code must not regress these.

## Icons

SVG components in `src/components/icons/`. `lucide-react` is also available. Keep stroke weight and size consistent with the existing set.

## Rules for new UI

1. Use semantic tokens, never new hex values.
2. Follow the radius lock.
3. Keep dark-mode contrast.
4. Reuse existing components before you create one.
5. Check mobile width.
6. Do not add a second font.
