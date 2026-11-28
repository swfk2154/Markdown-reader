// 界面语言验收：切到英文后扫描残留中文，再切回中文确认还原。
// 运行：node test/cdp-i18n-check.mjs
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
  } else if (msg.method === "Runtime.exceptionThrown") exceptions.push(msg.params.exceptionDetails.text + " " + (msg.params.exceptionDetails.exception || {}).description);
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

const SCAN = `(async (mode, langValue) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  if (mode === "select") {
    const sel = document.querySelector('select[data-key="language"]');
    sel.value = langValue;
    sel.dispatchEvent(new Event("change", { bubbles: true }));
  } else {
    MDV.setUiLang(langValue);
  }
  await wait(350);
  const skip = /^(SCRIPT|STYLE|CODE|PRE|TEXTAREA)$/;
  const cjk = /[\\u3400-\\u9fff\\uff00-\\uffef\\u3000-\\u303f]/;
  const hits = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const n = walker.currentNode;
    if (skip.test(n.parentNode.nodeName)) continue;
    const v = n.nodeValue.trim();
    if (v && cjk.test(v) && v !== "简体中文") hits.push(v);
  }
  document.querySelectorAll("[title],[aria-label],[placeholder]").forEach((el) => {
    ["title", "aria-label", "placeholder"].forEach((a) => {
      const v = el.getAttribute(a);
      if (v && cjk.test(v)) hits.push(a + "=" + v);
    });
  });
  return { lang: document.documentElement.lang, hits: Array.from(new Set(hits)), title: document.title, sample: document.body.innerText.replace(/\\s+/g, " ").slice(0, 160) };
})`;

const results = {};
for (const [name, url, mode] of [
  ["options", "file:///D:/32550/md/src/options/options.html", "select"],
  ["popup", "file:///D:/32550/md/src/popup/popup.html", "direct"],
  ["sidepanel", "file:///D:/32550/md/src/sidepanel/sidepanel.html", "direct"],
]) {
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  await send("Runtime.enable", {}, sessionId);
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send("Page.navigate", { url }, sessionId);
  await new Promise((r) => setTimeout(r, 1100));
  const en = await evaluate(sessionId, `(${SCAN})("${mode}", "en")`);
  if (name === "options") {
    const s = await send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: 1280, height: 760, scale: 1 } }, sessionId);
    fs.writeFileSync(path.join(ROOT, "test", "ui-options-en.png"), Buffer.from(s.data, "base64"));
  }
  const zh = await evaluate(sessionId, `(${SCAN})("${mode}", "zh")`);
  results[name] = { enHits: en.hits, zhRestored: zh.hits.length > 0, langEn: en.lang, langZh: zh.lang, sample: en.sample, title: en.title };
  await send("Target.closeTarget", { targetId });
}
// 弹出面板四栏 + 动态统计串
{
  const { targetId } = await send("Target.createTarget", { url: "file:///D:/32550/md/src/popup/popup.html" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  await send("Runtime.enable", {}, sessionId);
  await new Promise((r) => setTimeout(r, 1000));
  results.popupAllTabs = await evaluate(sessionId, `(async () => {
    MDV.setUiLang("en");
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const cjk = /[\\u3400-\\u9fff\\uff00-\\uffef]/;
    const out = {};
    for (const n of ["appearance", "reading", "plugins", "info"]) {
      document.querySelector('[data-pp="' + n + '"]').click();
      await wait(150);
      const panel = document.querySelector('[data-pp-panel="' + n + '"]');
      const hits = [];
      const w = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) { const v = w.currentNode.nodeValue.trim(); if (v && cjk.test(v) && v !== "简体中文") hits.push(v); }
      out[n] = { title: document.getElementById("pp-title").textContent, hits: Array.from(new Set(hits)) };
    }
    document.querySelector('[data-pp="appearance"]').click();
    await wait(120);
    const texts = Array.from(document.querySelectorAll(".pp-rail-btn")).map((b) => b.getAttribute("aria-label"));
    return { tabs: out, rail: texts, dyn: ["已扫描 12 个文件 · docs", "大纲 8 项 · Readme", "3 处匹配", "2 / 5 处匹配", "指南 · 1,234 字符 · utf-8 · 12 个插件 · 35ms", "重新授权失败：x"].map((s) => MDV.tr(s)) };
  })()`);
  const s = await send("Page.captureScreenshot", { format: "png" }, sessionId);
  fs.writeFileSync(path.join(ROOT, "test", "ui-popup-en.png"), Buffer.from(s.data, "base64"));
  await send("Target.closeTarget", { targetId });
}
ws.close();

console.log(JSON.stringify({ results, exceptions }, null, 2));
const ok = ["options", "popup", "sidepanel"].every((k) => results[k].enHits.length === 0 && results[k].zhRestored && results[k].langEn === "en" && results[k].langZh === "zh-CN")
  && Object.values(results.popupAllTabs.tabs).every((t) => t.hits.length === 0)
  && !exceptions.filter((e) => !/reading 'query'/.test(e)).length; // 侧栏在无扩展 API 的 file:// 环境下 chrome.tabs 为空属预期
process.exit(ok ? 0 : 1);
