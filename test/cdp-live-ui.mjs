// 真实扩展验收：通过本机 Chrome 调试端口重载 MDV，并打开 test/demo.md。
// 运行：node test/cdp-live-ui.mjs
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
const events = [];
ws.addEventListener("message", ({ data }) => {
  const msg = JSON.parse(data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
  } else if (msg.method) {
    events.push(msg);
  }
});
function send(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}
async function evaluate(sessionId, expression) {
  const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}
async function attachPage(url) {
  const { targetId } = await send("Target.createTarget", { url });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  await send("Runtime.enable", {}, sessionId);
  return { targetId, sessionId };
}

const manager = await attachPage("chrome://extensions");
const extension = await evaluate(manager.sessionId, `(async () => {
  const list = await chrome.developerPrivate.getExtensionsInfo();
  const ext = list.find((e) => e.name === "本地 Markdown 阅读器" || e.name === "MDV");
  if (!ext) return { ok: false, reason: "extension-not-installed", available: list.map((e) => ({ id: e.id, name: e.name, state: e.state })) };
  await chrome.developerPrivate.reload(ext.id, { failQuietly: false });
  return { ok: true, id: ext.id, name: ext.name, version: ext.version, state: ext.state, path: ext.path, manifestErrors: ext.manifestErrors, runtimeErrors: ext.runtimeErrors };
})()`);
if (!extension.ok) {
  console.error(JSON.stringify(extension, null, 2));
  await send("Target.closeTarget", { targetId: manager.targetId });
  ws.close();
  process.exit(1);
}
await send("Target.closeTarget", { targetId: manager.targetId });

const page = await attachPage("about:blank");
await send("Page.navigate", { url: "file:///D:/32550/md/test/demo.md" }, page.sessionId);
await new Promise((resolve) => setTimeout(resolve, 1800));
const report = await evaluate(page.sessionId, `(() => ({
  title: document.title,
  root: !!document.getElementById("mdv-root"),
  headings: document.querySelectorAll("#mdv-content h1").length,
  toc: document.querySelectorAll("#mdv-toc a").length,
  icons: document.querySelectorAll("#mdv-toolbar svg.mdv-icon").length,
  pressed: document.querySelector('[data-act="side"]')?.getAttribute("aria-pressed"),
  viewportMeta: document.querySelector('meta[name="viewport"]')?.content || null,
  docWidth: document.documentElement.scrollWidth,
  viewport: innerWidth
}))()`);
const shot = await send("Page.captureScreenshot", { format: "png" }, page.sessionId);
fs.writeFileSync(path.join(ROOT, "test", "ui-extension-live.png"), Buffer.from(shot.data, "base64"));
await send("Target.closeTarget", { targetId: page.targetId });

const errors = events.filter((e) => e.method === "Runtime.exceptionThrown");
console.log(JSON.stringify({ extension, report, exceptions: errors.length }, null, 2));
ws.close();
if (!report.root || report.headings < 1 || report.toc < 1 || report.icons < 6 || errors.length) process.exit(1);
