// 主题色验收：在真实 Chrome 里打开设置页，依次切换 5 种主题色并读取实际生效的强调色。
// 运行：node test/cdp-palette-check.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const portFile = path.join(process.env.LOCALAPPDATA, "Google", "Chrome", "User Data", "DevToolsActivePort");
const [port, endpoint] = fs.readFileSync(portFile, "utf8").trim().split(/\r?\n/);
const ws = new WebSocket("ws://127.0.0.1:" + port + endpoint);
await new Promise((resolve, reject) => {
  ws.addEventListener("open", resolve, { once: true });
  ws.addEventListener("error", reject, { once: true });
});
let seq = 0;
const pending = new Map();
const exceptions = [];
ws.addEventListener("message", ({ data }) => {
  const msg = JSON.parse(data);
  if (msg.id && pending.has(msg.id)) {
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
    else p.resolve(msg.result);
  } else if (msg.method === "Runtime.exceptionThrown") {
    exceptions.push(msg.params);
  }
});
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const id = ++seq;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
});
const evaluate = async (sessionId, expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
};

const { targetId } = await send("Target.createTarget", { url: "file:///D:/32550/md/src/options/options.html" });
const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
await send("Runtime.enable", {}, sessionId);
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false }, sessionId);
await new Promise((r) => setTimeout(r, 900));

const result = await evaluate(sessionId, `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = [];
  for (const key of ["moss", "ink", "rose", "amber", "graphite"]) {
    const radio = document.querySelector('input[type="radio"][value="' + key + '"]');
    radio.checked = true;
    radio.dispatchEvent(new Event("change", { bubbles: true }));
    await wait(250);
    out.push({
      key,
      attr: document.documentElement.getAttribute("data-mdv-palette"),
      accent: getComputedStyle(document.documentElement).getPropertyValue("--op-accent").trim(),
      bg: getComputedStyle(document.body).backgroundColor,
      status: document.getElementById("op-status").textContent
    });
  }
  return { out, ids: Array.from(document.querySelectorAll('input[type="radio"]')).map((e) => e.id), docWidth: document.documentElement.scrollWidth, viewport: innerWidth };
})()`);

// 每种主题色截一张阅读页：直接改 html 属性，不写入配置，不动用户的真实设置。
const reader = {};
const readerShot = async (key, dark) => {
  const r = await send("Target.createTarget", { url: "about:blank" });
  const s = (await send("Target.attachToTarget", { targetId: r.targetId, flatten: true })).sessionId;
  await send("Runtime.enable", {}, s);
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false }, s);
  await send("Page.navigate", { url: "file:///D:/32550/md/test/demo.md" }, s);
  await new Promise((res) => setTimeout(res, 2200));
  reader[key] = await evaluate(s, `(async () => {
    if (!document.getElementById("mdv-root")) {
      // 扩展未在该浏览器加载时，手动挂载同一份界面脚本做视觉验证。
      const load = (src, css) => new Promise((res, rej) => {
        const el = document.createElement(css ? "link" : "script");
        if (css) { el.rel = "stylesheet"; el.href = src; el.onload = res; el.onerror = rej; }
        else { el.src = src; el.onload = res; el.onerror = rej; }
        document.head.appendChild(el);
      });
      const meta = document.createElement("meta"); meta.name = "viewport"; meta.content = "width=device-width, initial-scale=1"; document.head.appendChild(meta);
      const root = "file:///D:/32550/md/";
      for (const f of ["lib/github-markdown.css", "lib/github-markdown-theme-override.css", "lib/hljs-themes.css", "src/content/style.css"]) await load(root + f, true);
      for (const f of ["lib/marked.min.js", "lib/purify.min.js", "lib/highlight.min.js", "lib/mermaid.min.js", "src/content/00-core.js", "src/content/10-render.js", "src/content/20-toc.js", "src/content/30-search.js", "src/content/40-tree.js", "src/content/50-appearance.js", "src/content/60-refresh.js", "src/content/70-main.js"]) await load(root + f);
      await new Promise((r) => setTimeout(r, 1500));
    }
    if (!document.getElementById("mdv-root")) return { injected: false };
    document.documentElement.setAttribute("data-mdv-palette", "${key}");
    document.documentElement.setAttribute("data-theme", "${dark ? "dark" : "light"}");
    if (document.body.classList.contains("mdv-side-collapsed")) document.querySelector('[data-act="side"]').click();
    window.scrollTo(0, 0);
    return { injected: true, bg: getComputedStyle(document.body).backgroundColor, sideBg: getComputedStyle(document.getElementById("mdv-side")).backgroundColor };
  })()`);
  await new Promise((res) => setTimeout(res, 400));
  const shot = await send("Page.captureScreenshot", { format: "png" }, s);
  fs.writeFileSync(path.join(ROOT, "test", "ui-reader-palette-" + key + (dark ? "-dark" : "") + ".png"), Buffer.from(shot.data, "base64"));
  await send("Target.closeTarget", { targetId: r.targetId });
};
for (const key of ["moss", "ink", "rose", "amber", "graphite"]) await readerShot(key, false);
await readerShot("ink", true);

const shot = await send("Page.captureScreenshot", { format: "png", clip: { x: 120, y: 480, width: 940, height: 330, scale: 1 } }, sessionId);
fs.writeFileSync(path.join(ROOT, "test", "ui-palettes.png"), Buffer.from(shot.data, "base64"));
await send("Target.closeTarget", { targetId });
ws.close();
console.log(JSON.stringify({ ...result, reader, exceptions: exceptions.length }, null, 2));
const bgs = new Set(result.out.map((o) => o.bg));
const ok = result.out.every((o, i) => o.key === o.attr && o.accent && o.status === "已保存") && result.ids.every(Boolean) && !exceptions.length && result.docWidth <= result.viewport && bgs.size === 5;
process.exit(ok ? 0 : 1);
