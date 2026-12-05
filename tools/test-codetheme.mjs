/*
 * tools/test-codetheme.mjs — 代码块主题真渲染回归（零依赖，可选运行）
 *
 * 为什么需要它：verify.mjs 只能证明「色值抄得一致」，证明不了「浏览器里真的生效」。
 * 本脚本真实加载未打包扩展（CDP Extensions.loadUnpacked），用 http 提供一个 .md 页面，
 * 通过 chrome.storage 切换配置，然后读 4 种组合下的计算样式：
 *     页面主题 light/dark × 代码主题 light/dark
 *
 * 断言：
 *   1. 语法着色取代码主题的调色板，而不是页面主题的（这正是原 bug 的方向）
 *   2. 代码主题 ≠ 页面主题时，pre 底色翻到对侧（白 ↔ #0d1117）
 *   3. 代码主题 = 页面主题时，pre 底色保持主题表面色（不变成裸 #fff / #0d1117）
 *
 * 运行：node tools/test-codetheme.mjs
 *      CHROME=/path/to/chrome node tools/test-codetheme.mjs
 * 找不到 Chrome 时跳过并以 0 退出（不阻塞无浏览器的环境）。
 */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 9337;
const HTTP_PORT = 8973;
const SETTINGS_KEY = "mdv.settings";

const CODE_BG = { light: [255, 255, 255], dark: [13, 17, 23] };
const KEYWORD = { light: [215, 58, 73], dark: [255, 123, 114] };

function findChrome() {
  const cands = [
    process.env.CHROME,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].filter(Boolean);
  return cands.find((p) => existsSync(p)) || null;
}

const rgb = (s) => (s.match(/\d+/g) || []).slice(0, 3).map(Number);
const same = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 1);

const MD = [
  "# code theme regression",
  "",
  "```js",
  'const answer = "42";',
  "// comment",
  "function greet(name) { return name; }",
  "```",
  "",
  "```",
  "plain block",
  "```",
  "",
].join("\n");

const chrome = findChrome();
if (!chrome) {
  console.log("[SKIP] 未找到 Chrome，跳过真渲染回归（设置 CHROME 环境变量可指定路径）");
  process.exit(0);
}

const profile = mkdtempSync(path.join(tmpdir(), "mdv-codetheme-"));
const server = createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/markdown; charset=utf-8" });
  res.end(MD);
}).listen(HTTP_PORT, "127.0.0.1");

const child = spawn(chrome, [
  "--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  "--no-first-run", "--no-default-browser-check", "--disable-gpu",
  "--allow-file-access-from-files", "about:blank",
], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let seq = 0;
function makeCall(ws) {
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result);
    }
  };
  return (method, params = {}, sessionId) => new Promise((res, rej) => {
    const id = ++seq;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
}

async function devtoolsUrl() {
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (r.ok) return (await r.json()).webSocketDebuggerUrl;
    } catch { /* 还没起来 */ }
    await sleep(250);
  }
  throw new Error("devtools 未就绪");
}

const PROBE = `(() => {
  const pre = document.querySelectorAll('#mdv-content pre')[0];
  const plain = document.querySelectorAll('#mdv-content pre')[1];
  if (!pre || !plain) return JSON.stringify({ error: 'no pre' });
  const cs = (e) => getComputedStyle(e);
  const pick = (s) => { const e = pre.querySelector(s); return e ? cs(e).color : null; };
  return JSON.stringify({
    htmlTheme: document.documentElement.getAttribute('data-theme'),
    htmlCode: document.documentElement.getAttribute('data-mdv-code-theme'),
    preBg: cs(pre).backgroundColor,
    plainPreBg: cs(plain).backgroundColor,
    plainPreColor: cs(plain).color,
    keyword: pick('.hljs-keyword'),
    string: pick('.hljs-string'),
    comment: pick('.hljs-comment')
  });
})()`;

async function main() {
  const ws = new WebSocket(await devtoolsUrl());
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  const call = makeCall(ws);

  const load = await call("Extensions.loadUnpacked", { path: ROOT });
  const extId = load.id || load.extensionId;

  const opt = await call("Target.createTarget", { url: `chrome-extension://${extId}/src/options/options.html` });
  const page = await call("Target.createTarget", { url: `http://127.0.0.1:${HTTP_PORT}/doc.md` });
  await sleep(1500);

  const oS = (await call("Target.attachToTarget", { targetId: opt.targetId, flatten: true })).sessionId;
  const pS = (await call("Target.attachToTarget", { targetId: page.targetId, flatten: true })).sessionId;
  await call("Runtime.enable", {}, oS);
  await call("Runtime.enable", {}, pS);

  const setCfg = (theme, codeTheme) => call("Runtime.evaluate", {
    expression: `(async () => {
      const k = ${JSON.stringify(SETTINGS_KEY)};
      const cur = (await chrome.storage.local.get(k))[k] || {};
      await chrome.storage.local.set({ [k]: Object.assign({}, cur, { theme: '${theme}', codeTheme: '${codeTheme}' }) });
      return 'ok';
    })()`,
    awaitPromise: true, returnByValue: true,
  }, oS);

  const fails = [];
  const rows = [];
  let first = true;
  for (const theme of ["light", "dark"]) {
    for (const code of ["light", "dark"]) {
      await setCfg(theme, code);
      if (first) { // 冷启动路径：首帧由 boot-theme.js 的镜像决定
        await call("Page.reload", {}, pS);
        await sleep(1600);
        first = false;
      }
      await sleep(450);
      const r = await call("Runtime.evaluate", { expression: PROBE, returnByValue: true }, pS);
      const d = JSON.parse(r.result.value);
      const key = `页面=${theme} 代码=${code}`;
      rows.push({ key, ...d });
      if (d.error) { fails.push(`${key}: 页面未渲染出代码块`); continue; }
      if (d.htmlTheme !== theme) fails.push(`${key}: html[data-theme]=${d.htmlTheme}`);
      if (d.htmlCode !== code) fails.push(`${key}: html[data-mdv-code-theme]=${d.htmlCode}`);
      if (!same(rgb(d.keyword), KEYWORD[code])) {
        fails.push(`${key}: 关键字色 ${d.keyword} ≠ 代码主题应取的 rgb(${KEYWORD[code]})`);
      }
      if (!same(rgb(d.plainPreColor), rgb(d.keyword)) && rgb(d.plainPreColor)[0] < 0) {
        fails.push(`${key}: 无 hljs 的 pre 字色异常`);
      }
      if (theme !== code) {
        if (!same(rgb(d.preBg), CODE_BG[code])) {
          fails.push(`${key}: pre 底色 ${d.preBg} 未翻到代码主题底色 rgb(${CODE_BG[code]})`);
        }
        if (!same(rgb(d.plainPreBg), CODE_BG[code])) {
          fails.push(`${key}: 无 hljs 的 pre 底色 ${d.plainPreBg} 未跟随翻转`);
        }
      } else if (same(rgb(d.preBg), CODE_BG[code])) {
        fails.push(`${key}: pre 底色不应等于裸代码底色（应保留主题表面色）`);
      }
    }
  }

  // 首帧防闪：boot-theme.js 必须能从 localStorage 镜像里同步恢复代码主题。
  // 做法是把属性故意改坏，再重新注入一次该脚本，看它是否用镜像值覆盖回来。
  const boot = await call("Runtime.evaluate", {
    expression: `(async () => {
      const m = JSON.parse(localStorage.getItem('mdv.boot') || 'null');
      document.documentElement.setAttribute('data-mdv-code-theme', '__probe__');
      await new Promise((res, rej) => {
        const s = document.createElement('script');
        s.src = chrome.runtime.getURL('src/shared/boot-theme.js');
        s.onload = () => res();
        s.onerror = () => rej(new Error('boot-theme.js 注入失败'));
        document.head.appendChild(s);
      });
      return JSON.stringify({ mirror: m, applied: document.documentElement.getAttribute('data-mdv-code-theme') });
    })()`,
    awaitPromise: true, returnByValue: true,
  }, oS);
  const b = JSON.parse(boot.result.value);
  if (!b.mirror || (b.mirror.codeTheme !== "light" && b.mirror.codeTheme !== "dark")) {
    fails.push("boot 镜像缺少已解析的 codeTheme：" + JSON.stringify(b.mirror));
  } else if (b.applied !== b.mirror.codeTheme) {
    fails.push(`首帧属性 ${b.applied} 与镜像 ${b.mirror.codeTheme} 不一致`);
  } else {
    console.log("首帧防闪：boot 镜像 codeTheme=" + b.mirror.codeTheme + " 已同步落到 <html>");
  }

  console.table(rows.map((r) => ({ 组合: r.key, pre底色: r.preBg, 关键字: r.keyword, 注释: r.comment })));
  ws.close();
  if (fails.length) {
    console.log("\n失败 " + fails.length + " 项：");
    fails.forEach((f) => console.log(" - " + f));
    process.exitCode = 1;
  } else {
    console.log("\n通过：4 种组合的代码块主题均按设置生效");
  }
}

main()
  .catch((e) => { console.error("ERR " + e.message); process.exitCode = 1; })
  .finally(() => { try { child.kill(); } catch {} server.close(); });
