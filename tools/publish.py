# -*- coding: utf-8 -*-
"""创建 v1.0.0 release 并上传资产（幂等：已有同名 release 则复用）。"""
import json, subprocess, sys, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "dist"
REPO = "swfk2154/Markdown-reader"
API = "https://api.github.com/repos/" + REPO
UP = "https://uploads.github.com/repos/" + REPO + "/releases"

token = subprocess.run(
    ["bash", "-lc", "printf 'protocol=https\\nhost=github.com\\n\\n' | git credential fill 2>/dev/null | sed -n 's/^password=//p'"],
    capture_output=True, text=True).stdout.strip()
if not token:
    sys.exit("no token")


def curl(args):
    r = subprocess.run(["curl", "-sS", "--noproxy", "*", "--max-time", "180",
                        "-H", "Authorization: Bearer " + token,
                        "-H", "Accept: application/vnd.github+json",
                        "-H", "X-GitHub-Api-Version: 2022-11-28"] + args,
                       capture_output=True, text=True)
    return r.stdout


BODY = """**MDV 1.0.0 — first public release.**

A local-first Markdown reader for Chrome and Edge (Manifest V3). Everything runs on your machine: no backend, no account, no subscription, no telemetry.

### Highlights
- Renders `file://` and online `.md` / `.markdown` / `.mdx` / `.mkd` / `.mdown` / `.mdc` (plus local `.txt`) with GitHub-flavoured typography. Pages that return real HTML are never hijacked.
- Auto-generated outline with scroll-spy, folder tree in the native side panel, in-page search, ~1 s auto-refresh that keeps your scroll position.
- UTF-8 with automatic GBK fallback, and a configurable large-file guard.
- 16 real plugin toggles: GFM, emoji, sup/sub, insert, mark, footnote, abbreviation, definition list, alerts, heading anchors, copy button, highlight.js, Mermaid, TOC, safe external links, task checkboxes.
- Light / dark / auto, 5 accent palettes, content width, font, size, custom CSS, JSON settings export/import.
- Bilingual UI: English and 简体中文.

### 亮点
- 本地 `file://` 与在线 Markdown 直接渲染成阅读视图，带目录大纲、文件夹树、文内搜索、自动刷新。
- UTF-8 / GBK 编码自适应，大文件安全模式。
- 16 个真实插件开关，明暗主题 + 5 套配色 + 自定义 CSS，配置可导出导入。
- 界面中英双语；无后端、无账号、无订阅、无遥测。

### Install
1. Download `markdown-reader-1.0.0.zip` below and unzip it.
2. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, pick the unzipped folder.
3. Open the extension's **Details** and enable **Allow access to file URLs** (needed for the sibling-file list).

Requires Chrome 114+. Edge works the same way.
Docs: [README.md](https://github.com/swfk2154/Markdown-reader#readme) · [中文说明](https://github.com/swfk2154/Markdown-reader/blob/main/README.zh-CN.md)

### Verify
`markdown-reader-1.0.0.zip.sha256` holds the SHA-256 of the archive. `node tools/verify.mjs` passes on the source tree (68 files / 17 scripts: manifest references, JS syntax, icons, MV3 rules).

### Notes
- Read-only viewer: task checkboxes never write back to disk.
- No KaTeX: formulas render as plain text.
- Firefox is not supported (no `side_panel` equivalent).
"""

# 1) reuse or create the release
existing = json.loads(curl([API + "/releases/tags/v1.0.0"]) or "{}")
if existing.get("id") and existing.get("tag_name") == "v1.0.0":
    rid = existing["id"]
    print("RELEASE exists ->", existing["html_url"])
else:
    rel = {"tag_name": "v1.0.0", "target_commitish": "main",
           "name": "v1.0.0 — Local Markdown Reader", "body": BODY,
           "draft": False, "prerelease": False, "make_latest": "true"}
    (OUT / "release.json").write_text(json.dumps(rel, ensure_ascii=False), encoding="utf-8")
    d = json.loads(curl(["-X", "POST", API + "/releases", "-d", "@" + str(OUT / "release.json")]))
    if not d.get("id"):
        sys.exit("release failed: " + json.dumps(d, ensure_ascii=False)[:600])
    rid = d["id"]
    print("RELEASE created ->", d["html_url"])

# 2) upload assets (skip if a same-name asset already exists)
have = {a["name"] for a in json.loads(curl([API + "/releases/%s" % rid]) or "{}").get("assets", [])}
for name, ctype in (("markdown-reader-1.0.0.zip", "application/zip"),
                    ("markdown-reader-1.0.0.zip.sha256", "text/plain")):
    if name in have:
        print("ASSET skip (exists) ->", name)
        continue
    res = curl(["-X", "POST", "-H", "Content-Type: " + ctype, "--data-binary",
                "@" + str(OUT / name), "%s/%s/assets?name=%s" % (UP, rid, name)])
    a = json.loads(res or "{}")
    print("ASSET ->", a.get("name"), a.get("size"), "bytes", a.get("state") or res[:300])
