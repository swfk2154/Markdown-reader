// 弹出设置面板验收：真实 Chrome + 模拟扩展 API（不动用户配置）。
// 运行：node test/cdp-popup-check.mjs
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
const logs = [];
ws.addEventListener("message", ({ data }) => {
  const msg = JSON.parse(data);
  if (msg.id && pending.has(msg.id)) {
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
    else p.resolve(msg.result);
  } else if (msg.method === "Runtime.exceptionThrown") exceptions.push(msg.params.exceptionDetails.text);
  else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") logs.push(msg.params.args.map((a) => a.value).join(" "));
  else if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") logs.push(msg.params.entry.text);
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

const MOCK = `(() => {
  const store = {};
  window.__calls = [];
  const mock = {
    storage: { local: { get: async (k) => { const o = {}; (Array.isArray(k) ? k : [k]).forEach((x) => { if (store[x] != null) o[x] = store[x]; }); return o; }, set: async (o) => { Object.assign(store, structuredClone(o)); } }, onChanged: { addListener() {} } },
    runtime: { openOptionsPage() { __calls.push("options"); }, getManifest: () => ({ version: "1.0.0" }) },
    windows: { getCurrent: async () => ({ id: 7 }) },
    sidePanel: { open: async (o) => { __calls.push("sidePanel:" + o.windowId); } },
    action: { openPopup: async () => { __calls.push("popup"); } }
  };
  Object.defineProperty(window, "chrome", { configurable: true, writable: true, value: mock });
})();`;

const { targetId } = await send("Target.createTarget", { url: "about:blank" });
const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
await send("Runtime.enable", {}, sessionId);
await send("Log.enable", {}, sessionId);
await send("Emulation.setDeviceMetricsOverride", { width: 680, height: 540, deviceScaleFactor: 1, mobile: false }, sessionId);
await send("Page.navigate", { url: "file:///D:/32550/md/src/popup/popup.html" }, sessionId);
await new Promise((r) => setTimeout(r, 1000));
// 页面已加载后再注入模拟 API：popup.js 的按钮处理函数在点击时才读取全局 chrome，因此可以事后注入。
await evaluate(sessionId, MOCK);

const report = await evaluate(sessionId, `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = () => Array.from(document.querySelectorAll("[data-pp-panel]")).filter((p) => !p.hidden).map((p) => p.dataset.ppPanel);
  const shot = {};
  const rail = document.querySelector('[data-pp="reading"]');
  rail.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  await wait(80);
  shot.keyboard = { visible: visible(), focused: document.activeElement.getAttribute("data-pp") };
  for (const name of ["appearance", "reading", "plugins", "info"]) {
    document.querySelector('[data-pp="' + name + '"]').click();
    await wait(80);
    shot[name] = { visible: visible(), title: document.getElementById("pp-title").textContent, height: document.querySelector(".pp-scroll").scrollHeight };
    await new Promise((r) => setTimeout(r, 120));
    window.__shot = name;
    await wait(150);
  }
  // 改一项设置，验证声明式绑定仍然生效
  document.querySelector('[data-pp="appearance"]').click();
  const cb = document.querySelector('[data-key="codeWrap"]');
  cb.checked = true;
  cb.dispatchEvent(new Event("change", { bubbles: true }));
  await wait(200);
  document.getElementById("pp-sidepanel").click();
  document.getElementById("op-expand").click();
  await wait(80);
  return {
    shot,
    status: document.getElementById("op-status").textContent,
    calls: Array.from(window.__calls || []),
    chromeKeys: Object.keys(window.chrome || {}),
    callsType: typeof window.__calls,
    paletteAttr: document.documentElement.getAttribute("data-mdv-palette"),
    version: document.getElementById("pp-version").textContent,
    docWidth: document.documentElement.scrollWidth, viewport: innerWidth,
    docHeight: document.documentElement.scrollHeight, viewportH: innerHeight
  };
})()`);

// 逐栏截图（每栏单独设置可见后截）
for (const name of ["appearance", "reading", "plugins", "info"]) {
  await evaluate(sessionId, `(() => { document.querySelector('[data-pp="${name}"]').click(); return true; })()`);
  await new Promise((r) => setTimeout(r, 200));
  const s = await send("Page.captureScreenshot", { format: "png" }, sessionId);
  fs.writeFileSync(path.join(ROOT, "test", "ui-popup-" + name + ".png"), Buffer.from(s.data, "base64"));
}
await send("Target.closeTarget", { targetId });
ws.close();

console.log(JSON.stringify({ ...report, exceptions, logs }, null, 2));
const ok = ["appearance", "reading", "plugins", "info"].every((n) => report.shot[n].visible.length === 1 && report.shot[n].visible[0] === n)
  && report.status === "已保存" && report.calls.includes("sidePanel:7") && report.calls.includes("options")
  && report.docWidth <= report.viewport && report.docHeight <= report.viewportH && !exceptions.length && !logs.length;
process.exit(ok ? 0 : 1);
