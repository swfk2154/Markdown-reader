# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.0] — 2026-12-05

Interface overhaul. No feature removals, no data-model change — settings and stored handles carry over.

### Changed

- **Single design-token source** — `src/shared/tokens.css` now owns every colour, spacing, type and radius value; the four UI surfaces keep only an alias block (`--op-*` / `--sp-*` / `--mdv-*` → `var(--mdv-*)`). The previous per-surface theme tables had already drifted apart (different light backgrounds, inverted dark-mode card/subtle semantics).
- **Settings page layout** — three-column grid replaced by label-left (168px) / control-right rows; the old grid left a 302px hole on the third row.
- **Side panel** — file tree and outline entries are real links, so keyboard traversal and Enter work; previously they were `<a>` without `href` and unreachable by Tab.
- **Popup** — footer no longer clipped (`height:100%` instead of `100dvh` inside a fixed 540px body).
- **Inline code** — neutral background + 1px border, no longer the same moss colour as links.

### Added

- `src/shared/boot-theme.js` — synchronous `localStorage` theme mirror read in `<head>`, removing the light-theme flash on extension pages.
- Five palette-derived `--mdv-border-control` values and five fixed `--mdv-swatch-*` chips, replacing the single hard-coded border colour.

### Fixed

- In-page search: the active hit highlight was fully suppressed by `#mdv-content mark` specificity; it now wins at (1,1,1)/(1,2,2) without `!important`, plus an `outline` cue for dark mode (1.46:1 colour-only contrast).
- Code blocks rendered at 11.97px (0.85 × 0.88em) — both the `pre` and `pre code` sizes are now set explicitly.
- `h2` underline leaked from the vendored stylesheet; border width/style are now written out.
- Focus rings eaten by `outline: 0` on search input, palette chips, segmented controls and side-panel rows; search box uses a container-level `:has(input:focus-visible)` ring.
- Dark-mode contrast: two text tokens darkened on light themes (ink `#5a6878`→`#586676`, amber accent `#8f5d1c`→`#8a5716`), `.mdv-hint` opacity removed — WCAG AA now 30/30 across five palettes.
- Removed the global `html{scroll-behavior:smooth}`; smooth scrolling is now explicit in JS and respects `prefers-reduced-motion` via `MDV.scrollBehavior()`.

### Fixed — code-block theme

- The **code-block theme** setting (`跟随主题 / 浅色 / 深色`) is now actually wired end to end. `src/shared/tokens.css` carries the full highlight.js palette (16 values × 2 themes) and `src/content/style.css` overrides token colours at `(1,2,1)` specificity, because the vendored `[data-theme] .hljs-*` rules are `(0,2,0)` and the dark block comes last in the file — so "dark page + light code" used to lose to the dark rules no matter what the setting said.
- When the code theme differs from the page theme, `pre` flips its background, border and text colour too; otherwise a theme-coloured `pre` would frame GitHub-white code and the plain-text path (highlighting disabled) would render dark text on a dark block.
- First paint: `boot-theme.js` now mirrors the resolved `codeTheme` into `localStorage` and writes `data-mdv-code-theme` synchronously, so a dark code block no longer appears one frame late on a light page (and vice versa). All four HTML entry points declare the attribute up front.
- `tools/verify.mjs` compares the 32 palette values in `tokens.css` against `lib/hljs-themes.css` value by value, and `tools/pack.py` re-runs it — a silent drift (e.g. a vendored upgrade) now fails the build instead of quietly mis-colouring code.
- `tools/test-codetheme.mjs` (optional, needs Chrome) loads the unpacked extension headlessly, renders a real `.md` page over HTTP and asserts computed styles for all four `page × code` combinations plus the first-paint mirror.

## [1.0.0] — 2026-11-28

First public release. Everything runs locally: no backend, no account, no subscription, no telemetry.

### Added

- **Rendering** — Markdown pages (`file://` and online URLs, extensions `.md .markdown .mdx .mkd .mdown .mdc`, case-insensitive, query strings supported) and local `.txt`, rendered with GitHub typography. Pages that return real HTML are never taken over.
- **Outline** — auto-generated TOC with scroll-spy highlighting, click-to-jump and a configurable depth limit.
- **Folder browsing** — sibling files of the current document, plus a folder tree in the native side panel using the File System Access API, with handle persistence in IndexedDB.
- **In-page search** — hit counter, previous/next navigation, highlight-all.
- **Auto-refresh** — watches the file on disk, re-renders in ~1 s while preserving scroll position and heading anchors.
- **Encoding detection** — UTF-8 first, automatic GBK fallback for legacy files.
- **Large-file guard** — configurable threshold, plain-text first with an opt-in "render anyway".
- **16 plugin toggles** — GFM, emoji, sup/sub, insert, mark, footnote, abbreviation, definition list, alerts, heading anchors, code copy button, highlight.js, Mermaid, TOC, safe external links, task checkboxes.
- **Appearance** — light / dark / auto, 5 accent palettes, content width, font stack, text size, code wrap, wide tables, custom CSS.
- **Settings UX** — toolbar quick panel, full settings page, JSON export/import, reset to defaults.
- **Bilingual UI** — English and Simplified Chinese, switchable at runtime.
- **Directory-page beautifier** — themed card list with breadcrumb for `file://` folder listings.
- **Config surface** — `Alt+Shift+C/T/R/B` shortcuts, side panel, MV3-compliant permissions (`storage`, `sidePanel`, `webNavigation`, `file:///*`).

### Engineering

- Zero-build pipeline: shipped code is source code, no bundler, no transpiler.
- 68 files / 17 scripts validated by `tools/verify.mjs` (manifest references, HTML relative references, JS syntax, icon PNG validity, MV3 ESM red line).
- `tools/pack.py` builds a clean distributable only after every check passes.

[1.1.0]: https://github.com/swfk2154/Markdown-reader/releases/tag/v1.1.0
[1.0.0]: https://github.com/swfk2154/Markdown-reader/releases/tag/v1.0.0
