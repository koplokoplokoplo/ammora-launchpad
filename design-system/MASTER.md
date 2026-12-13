# Giverun Launchpad — Design System (Master)

Source of truth for every page of the launchpad. Read this file before
writing UI code; if a page genuinely deviates, record the deviation in
a `design-system/<page>.md` override (deviations only — never restate
this file). Never silently overwrite this Master: if a new brief
conflicts with a decision recorded here, ask the user first.

- Product: Giverun Launchpad — Ammora SDK token launchpad + trading
  terminal on GIWA Sepolia (testnet).
- Live: https://givelaunch.vercel.app
- Repo: https://github.com/koplokoplokoplo/ammora-launchpad
- Stack: React 19 + TypeScript + Vite + viem 2.58 + @ammora-protocol/sdk 0.3.9.
  Styling is plain CSS with custom properties (`src/index.css` tokens,
  `src/App.css` shared components, `src/components/*.css` per tab).
  No CSS framework, no web fonts, no icon library, no images on load.
- Audience: testnet traders and builders. They read numbers, not
  marketing copy. Precision and trust beat decoration.
- Tone: dark terminal. One voice: direct, exact, honest about what a
  trade settles in (WETH) and what can fail.

## Pattern

Page order, top to bottom (single-page app, anchor sections):

1. **Topbar** (sticky, the only sticky element on the site) — brand,
   chain badge, nav (Explore / Launch / Trade), wallet connect.
2. **Slim banner** — one compact row: testnet warning + WETH first-buy
   note. Always visible, never dominates the first screen.
3. **Hero** — eyebrow, one-line headline ("Launch a token. Ride the
   curve."), subline, two actions (Launch a token / Explore launches),
   live stats strip (Launches / Active / Graduated from on-chain data).
4. **Explore** — token cards: name + status badge, big mono price,
   market-cap tile, graduation progress bar, Buy button. The token
   name links to its detail page.
5. **Token detail** (`#/token/<address>`, shareable hash route) — one
   page per token: name/symbol + status badge, stats table (price,
   supply, reserves, market cap, graduation, creator, token/curve
   addresses, launch block + tx), bonding-curve chart, stats strip,
   recent trades, and the trade panel for active curves. Loading
   skeleton, not-found state (bad address / never launched here),
   retry, per-token tab title. Honest labels for what is unavailable:
   no launch date (no timestamp on-chain), no holder list, no full
   trade history beyond the scanned range.
6. **Launch Studio** — two-column form (one column on mobile), cost
   preview, wrap-ETH helper.
7. **Trade** — trading terminal, single column on every viewport, in
   this order: token loader row → zero-WETH alert → price chart
   (centerpiece, maroon frame) → stats strip → **Place order panel** →
   recent trades. The order panel sits in normal document flow below
   the chart; it is never beside the chart, never sticky, never
   overlapping. See "Decisions" for why.
8. **Footer** — SDK/viem versions, deployment slot, links.

Primary action placement: Buy / Wrap & Buy is always the full-width
primary button at the bottom of the Place order panel; on Explore
cards it is the right-most action button.

## Style

One family only: **dark terminal**. Dense data, mono numerals,
hairline borders, flat surfaces, one maroon accent. No glassmorphism,
no neon glow, no gradients except the two deliberate ones below
(hero headline text, primary-button fill). Mixing in another family
is the fastest way this UI turns generic — do not.

## Colors

Four to six named roles (all values live as tokens in `src/index.css`):

| Role | Token | Value | Purpose |
|------|-------|-------|---------|
| Background | `--bg` | `#0a0e14` | Page background |
| Surface | `--surface` / `--surface-2` | `#111927` / `#182234` | Cards, panels, chips |
| Text | `--text` | `#e6edf3` | Primary text |
| Muted text | `--muted` / `--muted-2` | `#93a1b3` / `#7488a0` | Secondary text, labels |
| Accent (CTA) | `--accent` | `#d96a6a` (maroon-400) | The one accent: links, primary actions, live states |
| Danger / Warn / Success / Info | `--danger` `#f87171`, `--warn` `#fbbf24`, `--success` `#4ade80`, `--info` `#7aa2f7` | Status and errors. Green (`--success`) is used ONLY for the transaction-success box — it is a success semantic, not a theme color. Sell is neutral, not red. |

Contrast, measured (WCAG AA, body text needs 4.5:1, large text 3:1):

- Text on background 16.37:1; on surface 14.91:1.
- Muted on background 7.36:1; muted-2 on surface 4.84:1 (lightened
  from `#66788d`, which only reached 3.89:1 and failed AA).
- Accent on background 5.73:1; accent-ink `#2e0a0a` on accent 5.34:1
  (primary-button text — and 4.95:1 on `--accent-strong`, so the ink
  clears 4.5:1 across the whole button gradient).
- Danger/warn/success/info text on background: 6.99–11.59:1.
- Sell toggle: neutral surface, no red fill — Buy is the only maroon
  primary; the side is carried by the label, not a second accent.

## Typography

Two roles only:

| Role | Family | Use |
|------|--------|-----|
| Heading / UI | `--sans`: system-ui, Segoe UI, Roboto, Helvetica, Arial | Everything except numerals |
| Mono | `--mono`: ui-monospace, SF Mono, Menlo, Consolas | Prices, amounts, addresses, hashes, percentages |

Base 16px, line-height 1.5. Display size clamps
(`--text-display: clamp(2.5rem, 9vw, 4.25rem)`); h2 is 1.45rem.
Never stack a third display face. Numbers are always tabular
(`font-variant-numeric: tabular-nums`) so prices do not jitter.

## Effects

One coherent set, nothing decorative:

- Radius: 9px controls, 10–12px boxes, 14–16px cards, 999px pills/bars.
- Shadows: `--shadow-1/2/3` (black, 0.28 / 0.55 / 0.35 alpha).
  One maroon glow only: the chart panel frame (`--accent-a06` ring +
  `--shadow-3`) and the brand mark.
- Hover: border-color shift on cards, surface-2 fill on ghost buttons.
  No lift except Explorer cards (`translateY(-1px)`).
- Pressed: buttons `translateY(1px)` within ~50–150ms.
- Transitions: 0.15s ease (buttons, borders), 0.3s ease (progress bars).
- Motion: exactly one animation — the chart live dot (`trd-pulse`,
  2s). Everything else is a transition.
- Reduced motion: `@media (prefers-reduced-motion: reduce)` kills
  the pulse, smooth scrolling, and all transitions. Never ship
  choreography without this fallback.

## Token architecture

Three layers, in `src/index.css` (`:root`):

```
Primitive (raw values) → Semantic (purpose aliases) → Component
```

- **Primitive:** `--maroon-200/300/400/450/500/600/700/800`,
  `--red-200/400/600`, `--amber-200/400`, `--green-100/200/400`
  (green exists ONLY for the `--success` tx-success box),
  `--blue-300`, `--slate-400`, `--white`, accent alphas
  (`--accent-a02/a06/a28/a40/a45`). Raw values live ONLY here.
- **Semantic:** `--bg`, `--surface`, `--text`, `--muted`, `--accent`,
  `--danger`, `--warn`, `--success`, `--info`, `--text-danger`,
  `--text-accent-soft`, `--text-success`, `--text-warn`,
  `--on-danger`, `--muted-dim`, `--success/warn/info/danger-border`,
  `--shadow-1/2/3`, `--glow-accent`, `--topbar-bg`. This is what
  components use.
- **Component:** per-component aliases built from semantic tokens
  where a component needs its own name (rare here; most components
  use semantic tokens directly).

Rules:

- Never use a raw hex/rgba value inside a component stylesheet.
  A hardcoded value is a token that was skipped and will drift.
- The semantic layer is what would make a light theme possible;
  this product ships dark-only (`color-scheme: dark`), so verify
  contrast against the dark surfaces only — but never assume a
  light-mode value implies dark-mode contrast.
- Borders are `--border` / `--border-strong`; tinted-box borders
  use the `--*-border` tokens, never a hand-written rgba.

## Component rules

- **Cards:** `--surface` bg, `--border`, radius 16px, padding 20px
  (16px on mobile). Card heads: h2 + right-aligned meta, wrapping.
- **Buttons:** base `.btn` is >=44px tall (11px vertical padding).
  Primary: maroon gradient fill, `--accent-ink` text. Ghost: transparent
  with `--border-strong`. Disabled: 0.45 opacity, `not-allowed`.
  Trade Buy/Sell buttons: full width, 16px padding, 1.12rem/800.
  Buy active is the maroon primary; Sell active is a neutral surface.
- **Chips:** pill, 44px min-height on Trade; active state is
  `--accent-dim` bg + `--accent-border` + `--accent` text.
- **Stat tiles:** `--bg-elevated` bg, label 0.75rem/700/uppercase/
  `--muted-2`, value 1.15rem/700 tabular. Tiles **wrap** (flex-wrap)
  into two rows — never a horizontal scroll strip.
- **Status badges:** pill, tinted bg + matching text + `--*-border`.
  Meaning is never color alone: every badge also carries text
  (Active / Ready / Graduated).
- **Chart:** maroon-framed panel, head with LIVE dot + symbol pill,
  empty state is a dashed box with instructions, never blank.
- **Errors / steps / success:** one short human line, never a raw
  error dump. Raw detail lives inside a collapsed `<details>`.
  Errors are dismissible (×) and auto-clear when the user changes
  side, amount, or token. Never show a step ("Approving…") after a
  failure — the step is cleared in the catch.
- **Forms:** visible labels above inputs, helper text under, errors
  next to the field. Inputs: `--bg-elevated` bg, `--border-strong`,
  focus ring `0 0 0 3px var(--accent-dim)` + `--accent` border.
- **Focus:** `:focus-visible` is a 2px `--accent` outline, offset
  2px, everywhere. Never remove it.

## Layout rules

- Mobile-first at 390px. Container `max-width: 1080px`, 16px gutters.
- Spacing rhythm: 4/8dp — gaps 8/10/12/14/16px, section margin 20px.
- **No horizontal scroll, ever.** Stats wrap; chips wrap; long
  addresses/hashes use `overflow-wrap: anywhere`.
- **Sticky bars:** the topbar is the only sticky element. Anchored
  sections clear it (`scroll-margin-top: 88px`). Content is never
  hidden behind a sticky bar.
- **Trade tab is single-column on every viewport** (chart → stats →
  order → recent). No two-column grid, no grid-area spanning, no
  positioning on the order panel. See Decisions.
- Viewports to check: 375 / 768 / 1024 / 1440 / 1920. At 375px the
  topnav drops below the brand, the chain badge and wallet balance
  hide, stats go 2-per-row, forms go 1 column.

## Design dials

| Dial | Value | Reason |
|------|-------|--------|
| Variance | 5 (balanced, modern) | Bold hero type + terminal density, no asymmetry for its own sake |
| Motion | 2 (subtle micro-interactions) | One live-dot pulse; the rest is hover/press feedback only |
| Density | 8 (dense, dashboard-like) | Trading terminal: 7-stat strip, compact trade rows, tight gaps |

## Anti-patterns (explicit — never do these here)

- Neon gradients, glow/bloom, gradient orbs, purple-pink gradients.
- Glassmorphism as a default; cream-and-serif; acid-on-black.
- Emoji as icons. Icons are text/SVG only (this app uses the
  Giverun icon mark and the live dot).
- Hover-only interactions; instant 0ms state changes with no feedback.
- Horizontal-scroll strips for data the user must see (stats, chips).
- Sticky/fixed panels inside content sections (only the topbar sticks).
- Raw error dumps as notifications; stale steps/errors that survive
  a new attempt; notifications with no dismiss.
- Generic AI-SaaS styling: purple gradients, centered hero with three
  feature cards, "AI-powered" copy.
- A second accent color. Maroon is the accent; red/amber/blue are
  status colors, not accents. Green is not a theme color at all — it
  survives only in the transaction-success box.
- Body text under 12px; gray-on-gray; raw hex in components.

## Decisions (why things are the way they are)

- **Trade tab single-column (2026-12-10).** The v3 two-column
  terminal put the order panel in a grid area spanning the chart+stats
  rows. The panel is taller than those rows, so it overflowed its
  area and covered Recent trades while scrolling. Removing
  `position: sticky` did not stop the reports of it pinning, so the
  layout was restructured instead of patched again: one column,
  normal flow, no positioning on the panel. A plain block in normal
  flow cannot pin or overlap, by construction. The terminal feel is
  kept by the chart centerpiece and panel styling, not by the
  two-column grid.
- **Stats wrap (2026-12-09).** The 7-tile strip was a fixed-width
  flex row with `overflow-x: auto`; tiles were cut off on desktop
  and mobile. Tiles now wrap into two rows on every viewport.
- **One multicall for Explore (2026-12-09).** The SDK's `getState()`
  fires 18 reads per curve; sequential enrichment took ~12s. One
  multicall (96 reads) takes ~0.5s. No heavy assets were added to
  the load path; do not add any.
- **Notifications (2026-12-09).** After a wallet rejection the step
  and the raw error stayed forever. Now: step cleared on failure,
  one human line, raw detail collapsed, dismiss ×, auto-clear on
  input change.
- **Maroon, not green (2026-12-13).** The user asked for maroon
  ("aku suka merah maron") — the whole accent system moved from teal
  to a maroon ramp (`--maroon-200` `#f2c4c4` → `--maroon-800`
  `#571d1d`, accent `--maroon-400` `#d96a6a`, strong `--maroon-450`
  `#dd5c5c`, ink `#2e0a0a`), measured to the same WCAG AA bar. Green
  survives only in the transaction-success box; the Active badge and
  the price-up stat moved to maroon tints, and the Sell toggle went
  neutral (Buy is the only maroon primary). The icon is an original
  maroon "G" with a launch rocket (public/favicon.svg).
- **Token detail page (2026-12-13).** Modeled on the jokes
  launchpad's JokeDetail: a shareable `#/token/<address>` hash route
  (the app has no router), loading skeleton, not-found state, retry,
  per-token title, and the same honesty labels about unavailable
  data. The launch is loaded by address via a new
  `fetchLaunchByToken` in ammora.ts (find launch block → re-read that
  block's factory logs → enrich); chart/stats/trades reuse the
  existing PriceChart / TokenStats / RecentTrades, and active curves
  get the TradePanel.

## Pre-delivery checklist (run before calling UI work done)

- [ ] No emoji as icons; one consistent icon style
- [ ] Semantic theme tokens used consistently; no ad-hoc hardcoded colors
- [ ] Text contrast ≥4.5:1 (3:1 only for large text and UI)
- [ ] Focus states visible; focus order matches visual order
- [ ] All touch targets ≥44×44px; pressed feedback present
- [ ] `prefers-reduced-motion` respected
- [ ] Responsive at 375/768/1024/1440/1920; no horizontal scroll, no clipped labels
- [ ] Content not hidden behind fixed or sticky bars
- [ ] Forms have labels, hints, errors next to the field
- [ ] Loading, empty, and error states handled; no blank screens
- [ ] No console errors; no failed requests or missing assets
- [ ] Trade tab: order panel scrolls with the page (verify by scrolling)
- [ ] Explore loads in ~2–3s (no new RPC calls or heavy assets added)
