#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
tools/pack.py — 把零构建 MV3 插件打成可直接加载的干净包（仅标准库）。

运行:  python tools/pack.py
产物:
  dist/MDV/                  纯净加载目录（可直接「加载已解压的扩展程序」）
  dist/markdown-reader-<version>.zip         分发包（解压后顶层目录为 MDV/）
  dist/markdown-reader-<version>.zip.sha256  包校验值
  dist/打包清单.txt           包内文件明细

打包前会做完整校验：manifest 引用 / HTML 相对引用 / 全部 JS 语法 /
content script 无 ESM / 图标 PNG 有效。任一失败即中止，不产出半成品。
"""
import hashlib
import json
import re
import shutil
import subprocess
import sys
import zipfile
from datetime import datetime
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
PKG = DIST / "MDV"
TOP = "MDV"
# 版本号唯一来源：manifest.json（与 Chrome 读取的一致），不在脚本里硬编码
VER = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))["version"]
# 资产名与 README 安装说明、GitHub Release 上传名保持一致
ZIP = DIST / ("markdown-reader-%s.zip" % VER)

errors = []
checks = []


def ok(label, detail=""):
    checks.append(("PASS", label, detail))


def bad(label, detail=""):
    checks.append(("FAIL", label, detail))
    errors.append(label + (": " + detail if detail else ""))


def collect():
    files = []
    for name in ("manifest.json", "README.md"):
        p = ROOT / name
        if not p.is_file():
            bad("根目录文件", "缺失 " + name)
        else:
            files.append(Path(name))
    for d in ("icons", "lib", "src"):
        base = ROOT / d
        if not base.is_dir():
            bad("目录", "缺失 " + d)
            continue
        for p in sorted(base.rglob("*")):
            if not p.is_file():
                continue
            rel = p.relative_to(ROOT)
            if any(x.startswith(".") or x == "__pycache__" for x in rel.parts):
                continue
            if p.suffix.lower() in (".pyc", ".map", ".tmp"):
                continue
            files.append(rel)
    v = ROOT / "tools" / "verify.mjs"
    if v.is_file():
        files.append(Path("tools/verify.mjs"))
    else:
        bad("自检脚本", "缺失 tools/verify.mjs")
    return sorted(set(files), key=lambda x: x.as_posix())


files = collect()
relset = {f.as_posix() for f in files}

# ---------------------------------------------------------------- manifest
mf = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
refs = []
refs += [mf.get("background", {}).get("service_worker")]
refs += [mf.get("side_panel", {}).get("default_path")]
refs += [mf.get("options_ui", {}).get("page")]
refs += list((mf.get("icons") or {}).values())
refs += list((mf.get("action", {}).get("default_icon") or {}).values())
for cs in mf.get("content_scripts", []):
    refs += list(cs.get("js") or [])
    refs += list(cs.get("css") or [])
missing = [r for r in refs if r and r not in relset]
if missing:
    bad("manifest 引用", "包内缺失 " + ", ".join(missing))
else:
    ok("manifest 引用", "%d 个引用全部命中" % len([r for r in refs if r]))

if mf.get("manifest_version") != 3:
    bad("manifest_version", "必须为 3")
else:
    ok("manifest_version", "3")

cmd_count = len(mf.get("commands") or {})
if cmd_count > 4:
    bad("commands 数量", "%d 个，超过 MV3 上限 4（Too many shortcuts specified）" % cmd_count)
else:
    ok("commands 数量", "%d 个（MV3 上限 4）" % cmd_count)

js_order = (mf.get("content_scripts") or [{}])[0].get("js", [])


def idx(suffix):
    return next((i for i, x in enumerate(js_order) if x.endswith(suffix)), -1)


if idx("00-core.js") >= 0 and idx("10-render.js") > idx("00-core.js") and idx("70-main.js") > idx("10-render.js"):
    ok("content 注入顺序", "00-core → 10-render → 70-main")
else:
    bad("content 注入顺序", "00-core / 10-render / 70-main 顺序错误")

# ---------------------------------------------------------------- HTML 引用
html_refs = 0
for f in files:
    if f.suffix.lower() != ".html":
        continue
    src = (ROOT / f).read_text(encoding="utf-8")
    for v in re.findall(r'(?:src|href)\s*=\s*"([^"]+)"', src):
        if re.match(r"^(https?:|chrome-extension:|data:|#|javascript:)", v, re.I):
            continue
        parts = []
        for seg in (f.parent / v.split("?")[0].split("#")[0]).as_posix().split("/"):
            if seg == "..":
                if parts:
                    parts.pop()
            elif seg and seg != ".":
                parts.append(seg)
        rel = "/".join(parts)
        html_refs += 1
        if rel not in relset:
            bad("HTML 引用", "%s → %s 不在包内" % (f.as_posix(), rel))
if not any(c[0] == "FAIL" and c[1] == "HTML 引用" for c in checks):
    ok("HTML 相对引用", "%d 个引用全部命中" % html_refs)

# ---------------------------------------------------------------- JS 语法 / ESM
node = shutil.which("node")
if not node:
    bad("JS 语法", "未找到 node，跳过 --check")
else:
    js_files = [f for f in files if f.suffix.lower() == ".js"]
    for f in js_files:
        r = subprocess.run([node, "--check", str(ROOT / f)], capture_output=True, text=True)
        if r.returncode != 0:
            bad("JS 语法", f.as_posix() + " " + (r.stderr or "").strip().splitlines()[0])
    if not any(c[0] == "FAIL" and c[1] == "JS 语法" for c in checks):
        ok("JS 语法", "%d 个 .js 全部通过 node --check" % len(js_files))

esm = re.compile(r"^\s*(import|export)\s", re.M)
esm_bad = []
for f in files:
    if f.as_posix().startswith("src/content/") and f.suffix.lower() == ".js":
        if esm.search((ROOT / f).read_text(encoding="utf-8")):
            esm_bad.append(f.as_posix())
if esm_bad:
    bad("content ESM 红线", ", ".join(esm_bad))
else:
    ok("content ESM 红线", "无 import/export")

# ---------------------------------------------------------------- 图标 PNG
png_sig = bytes([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
for name, want in (("icon16.png", 16), ("icon48.png", 48), ("icon128.png", 128)):
    p = ROOT / "icons" / name
    if not p.is_file():
        bad("图标", "缺失 " + name)
        continue
    b = p.read_bytes()
    if b[:8] != png_sig:
        bad("图标", name + " PNG 签名无效")
    elif int.from_bytes(b[16:20], "big") != want or int.from_bytes(b[20:24], "big") != want:
        bad("图标", name + " 尺寸不符")
    else:
        ok("图标", "%s %dx%d" % (name, want, want))

# ---------------------------------------------------------------- 语义校验（复用 verify.mjs）
# verify.mjs 里有一条本脚本没有的检查：tokens.css 的代码块色值与 lib/hljs-themes.css
# 逐值一致。色值漂移不会报错、只会让「代码块主题」静默上错色，所以打包前必须拦。
if node:
    vr = subprocess.run([node, str(ROOT / "tools" / "verify.mjs")],
                        capture_output=True, text=True, encoding="utf-8", errors="replace")
    if vr.returncode != 0:
        tail = [l for l in (vr.stdout or "").strip().splitlines() if l.strip().startswith("- ")]
        bad("verify.mjs", "未通过 " + " | ".join(tail[-3:] or ["(无输出)"]))
    else:
        ok("verify.mjs", "引用 / 语法 / 代码块色值一致性 全部通过")

# ---------------------------------------------------------------- 报告校验
print("=== 打包前校验 ===")
for state, label, detail in checks:
    print("  %s  %s%s" % (state, label, (" — " + detail) if detail else ""))
if errors:
    print("\n校验失败 %d 项，已中止，不产出包：" % len(errors))
    for e in errors:
        print("  - " + e)
    sys.exit(1)

# ---------------------------------------------------------------- 产出
if DIST.exists():
    shutil.rmtree(DIST)
PKG.mkdir(parents=True)
for f in files:
    dst = PKG / f
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(ROOT / f, dst)

with zipfile.ZipFile(ZIP, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for f in files:
        z.write(PKG / f, TOP + "/" + f.as_posix())

sha = hashlib.sha256(ZIP.read_bytes()).hexdigest()
(ZIP.with_suffix(".zip.sha256")).write_text(sha + "  " + ZIP.name + "\n", encoding="utf-8")

raw_size = sum((PKG / f).stat().st_size for f in files)
zip_size = ZIP.stat().st_size
lines = [
    "MDV %s 打包清单" % VER,
    "生成时间: " + datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
    "源文件数: %d" % len(files),
    "原始大小: %d bytes (%.2f MB)" % (raw_size, raw_size / 1048576),
    "ZIP 大小: %d bytes (%.2f MB)" % (zip_size, zip_size / 1048576),
    "SHA-256 : " + sha,
    "zip 顶层目录: " + TOP + "/",
    "",
    "[文件列表]",
]
for f in files:
    lines.append("  %9d  %s" % ((PKG / f).stat().st_size, f.as_posix()))
(DIST / "打包清单.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")

print("\n=== 产物 ===")
print("  加载目录: " + str(PKG))
print("  分发包  : " + str(ZIP))
print("  校验值  : " + str(ZIP.with_suffix(".zip.sha256")))
print("  清单    : " + str(DIST / "打包清单.txt"))
print("  文件数  : %d" % len(files))
print("  原始大小: %.2f MB" % (raw_size / 1048576))
print("  ZIP 大小: %.2f MB" % (zip_size / 1048576))
print("  SHA-256 : " + sha)
