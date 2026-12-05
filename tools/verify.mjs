/*
 * tools/verify.mjs — 交付前静态校验（零依赖）
 * 运行：node tools/verify.mjs
 * 检查：manifest 合法性 / 所有引用文件存在 / 全部 JS 语法 /
 *       content 脚本无 ESM 误用 / HTML 相对引用存在 / 图标 PNG 有效
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const errors = [];
const warns = [];
let checkedFiles = 0;

function exists(rel) {
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) {
    errors.push("缺失文件: " + rel);
    return false;
  }
  checkedFiles++;
  return true;
}

function readJson(rel) {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));
  } catch (e) {
    errors.push("JSON 解析失败 " + rel + ": " + e.message);
    return null;
  }
}

// ---------------------------------------------------------------- manifest
const mf = readJson("manifest.json");
if (mf) {
  if (mf.manifest_version !== 3) errors.push("manifest_version 必须为 3");
  ["name", "version", "description"].forEach((k) => {
    if (!mf[k]) errors.push("manifest 缺少字段 " + k);
  });
  if (!mf.background || !mf.background.service_worker) errors.push("缺少 background.service_worker");
  if (!mf.side_panel || !mf.side_panel.default_path) errors.push("缺少 side_panel.default_path");
  if (!mf.options_ui || !mf.options_ui.page) errors.push("缺少 options_ui.page");
  if (mf.permissions && mf.permissions.indexOf("sidePanel") < 0) errors.push("side_panel 需要 sidePanel 权限");
  if (mf.host_permissions && mf.host_permissions.some((h) => /all_urls/i.test(h))) {
    warns.push("host_permissions 出现 <all_urls>，请确认是否必要");
  }
  // MV3 硬限制：commands 最多 4 个，超出会直接导致「无法加载清单」。
  const cmdCount = Object.keys(mf.commands || {}).length;
  if (cmdCount > 4) {
    errors.push("commands 数量 " + cmdCount + " 超过 MV3 上限 4（Too many shortcuts specified）");
  }

  const refs = [];
  refs.push(mf.background && mf.background.service_worker);
  refs.push(mf.side_panel && mf.side_panel.default_path);
  refs.push(mf.options_ui && mf.options_ui.page);
  Object.values(mf.icons || {}).forEach((v) => refs.push(v));
  Object.values((mf.action && mf.action.default_icon) || {}).forEach((v) => refs.push(v));
  (mf.content_scripts || []).forEach((cs) => {
    (cs.js || []).forEach((v) => refs.push(v));
    (cs.css || []).forEach((v) => refs.push(v));
  });
  refs.filter(Boolean).forEach(exists);

  // content_scripts 依赖顺序：00-core 必须在 10-render 之前
  const js = (mf.content_scripts || [])[0]?.js || [];
  const iCore = js.findIndex((x) => x.endsWith("00-core.js"));
  const iRender = js.findIndex((x) => x.endsWith("10-render.js"));
  const iMain = js.findIndex((x) => x.endsWith("70-main.js"));
  if (!(iCore >= 0 && iRender > iCore && iMain > iRender)) {
    errors.push("content_scripts.js 顺序错误：00-core → 10-render → 70-main");
  }
  if (js.some((x) => x.endsWith("00-core.js")) && !js.some((x) => x.includes("marked.min.js"))) {
    errors.push("渲染依赖 marked.min.js 未注入");
  }
}

// ---------------------------------------------------------------- HTML 引用
const htmls = [
  "src/options/options.html",
  "src/sidepanel/sidepanel.html",
  "src/viewer/viewer.html",
  "src/popup/popup.html",
];
htmls.forEach((h) => {
  const full = path.join(ROOT, h);
  if (!fs.existsSync(full)) {
    errors.push("缺失 HTML: " + h);
    return;
  }
  const src = fs.readFileSync(full, "utf8");
  const re = /(?:src|href)\s*=\s*"([^"]+)"/g;
  let m;
  while ((m = re.exec(src))) {
    const v = m[1];
    if (/^(https?:|chrome-extension:|data:|#|javascript:)/i.test(v)) continue;
    const rel = path.normalize(path.join(path.dirname(h), v.split(/[?#]/)[0]));
    exists(rel);
  }
});

// ---------------------------------------------------------------- JS 语法
function listJs(dir, out = []) {
  for (const ent of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.join(dir, ent.name);
    if (ent.isDirectory()) listJs(rel, out);
    else if (ent.name.endsWith(".js")) out.push(rel);
  }
  return out;
}

const jsFiles = [
  ...listJs("src"),
  ...listJs("lib"),
  "tools/make_icons.py",
].filter((f) => f.endsWith(".js"));

jsFiles.forEach((rel) => {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) return errors.push("缺失 JS: " + rel);
  const r = spawnSync(process.execPath, ["--check", full], { encoding: "utf8" });
  if (r.status !== 0) errors.push("语法错误 " + rel + ":\n" + (r.stderr || "").trim().split("\n").slice(0, 4).join("\n"));
  checkedFiles++;
});

// content script 禁止 ESM
listJs("src/content").forEach((rel) => {
  const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
  if (/^\s*(import|export)\s/m.test(src)) {
    errors.push("content script 不得使用 ESM: " + rel);
  }
});

// ---------------------------------------------------------------- 图标 PNG
["icon16.png", "icon48.png", "icon128.png"].forEach((n) => {
  const rel = "icons/" + n;
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) return errors.push("缺失图标: " + rel);
  const buf = fs.readFileSync(full);
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (!buf.subarray(0, 8).equals(sig)) errors.push("PNG 签名无效: " + rel);
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  const want = parseInt(n.match(/\d+/)[0], 10);
  if (w !== want || h !== want) errors.push("图标尺寸不符 " + rel + ": " + w + "x" + h);
  checkedFiles++;
});

// ---------------------------------------------------------------- 代码块主题色值一致性
// src/shared/tokens.css 第 18 节把 lib/hljs-themes.css 的 34 个色值抄了一份，
// 因为「代码主题 ≠ 页面主题」时必须用更高特异度覆盖（见 style.css 第 187 行注释）。
// 抄一份的风险是 vendored 文件一升级、两边静默漂移，设置看起来还在、颜色却是错的。
// 这里把两份文件逐组对比：任一侧单独改动都会在打包前失败。
/** 3 位 / 6 位十六进制归一化（#fff ↔ #ffffff），大小写无关。 */
function norm(hex) {
  const h = String(hex).trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(h)) return "#" + h[1] + h[1] + h[2] + h[2] + h[3] + h[3];
  return h;
}

function parseHljs(css) {
  const out = { light: [], dark: [] };
  const re = /\[data-theme="(light|dark)"\]([^{]+)\{([^}]*)\}/g;
  let m;
  while ((m = re.exec(css))) {
    const theme = m[1];
    // 选择器去掉属性前缀后按逗号拆分，保留 `.hljs-meta .hljs-keyword` 这样的后代组合
    const selectors = m[2].split(",").map((s) => {
      const i = s.indexOf("]");
      return (i >= 0 ? s.slice(i + 1) : s).trim();
    });
    const decl = m[3];
    const color = (decl.match(/(?:^|;)\s*color:\s*(#[0-9a-fA-F]{3,8})/) || [])[1] || null;
    const bg = (decl.match(/background(?:-color)?:\s*(#[0-9a-fA-F]{3,8})/) || [])[1] || null;
    out[theme].push({ selectors, color, bg });
  }
  return out;
}

const CODE_TOKEN_MAP = [
  ["fg", ".hljs", "color"],
  ["bg", ".hljs", "bg"],
  ["keyword", ".hljs-keyword", "color"],
  ["title", ".hljs-title", "color"],
  ["attr", ".hljs-attr", "color"],
  ["string", ".hljs-string", "color"],
  ["builtin", ".hljs-built_in", "color"],
  ["comment", ".hljs-comment", "color"],
  ["name", ".hljs-name", "color"],
  ["subst", ".hljs-subst", "color"],
  ["section", ".hljs-section", "color"],
  ["bullet", ".hljs-bullet", "color"],
  ["addition-fg", ".hljs-addition", "color"],
  ["addition-bg", ".hljs-addition", "bg"],
  ["deletion-fg", ".hljs-deletion", "color"],
  ["deletion-bg", ".hljs-deletion", "bg"],
];

if (exists("src/shared/tokens.css") && exists("lib/hljs-themes.css")) {
  const tokensCss = fs.readFileSync(path.join(ROOT, "src/shared/tokens.css"), "utf8");
  const hljsCss = fs.readFileSync(path.join(ROOT, "lib/hljs-themes.css"), "utf8");
  const hljs = parseHljs(hljsCss);
  if (!hljs.light.length || !hljs.dark.length) {
    errors.push("代码块主题: lib/hljs-themes.css 未解析出 light/dark 两组规则");
  }
  for (const theme of ["light", "dark"]) {
    const rules = hljs[theme];
    for (const [suffix, cls, prop] of CODE_TOKEN_MAP) {
      const token = `--mdv-code-${theme}-${suffix}`;
      const hit = tokensCss.match(new RegExp(token + ":\\s*(#[0-9a-fA-F]{3,8})"));
      if (!hit) {
        errors.push("代码块主题: tokens.css 缺少 " + token);
        continue;
      }
      const rule = rules.find((r) => r.selectors.includes(cls));
      const want = rule ? (prop === "bg" ? rule.bg : rule.color) : null;
      if (!want) {
        errors.push("代码块主题: hljs-themes.css 中找不到 " + theme + " " + cls + " 的 " + prop);
        continue;
      }
      if (norm(hit[1]) !== norm(want)) {
        errors.push(
          `代码块主题色值漂移: ${token}=${hit[1]} 但 hljs-themes.css ${cls} ${prop}=${want}`
        );
      }
    }
  }
}

// ---------------------------------------------------------------- 报告
console.log("检查文件数: " + checkedFiles);
console.log("JS 文件数: " + jsFiles.length);
warns.forEach((w) => console.log("[WARN] " + w));
if (errors.length) {
  console.log("\n=== 失败 " + errors.length + " 项 ===");
  errors.forEach((e) => console.log(" - " + e));
  process.exit(1);
}
console.log("\n全部通过：manifest / 引用 / JS 语法 / 图标 / ESM 红线");
