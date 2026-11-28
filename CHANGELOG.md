# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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

[1.0.0]: https://github.com/swfk2154/Markdown-reader/releases/tag/v1.0.0
