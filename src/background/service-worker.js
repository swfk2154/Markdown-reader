/*
 * service-worker.js — MV3 后台（type: module）
 *
 * 职责：
 *  1. onInstalled / onStartup 写入默认配置（只写一次，不覆盖用户设置）。
 *  2. action.onClicked 打开原生 side_panel。MV3 的 commands 上限是 4 个，
 *     全部留给对齐官方的 4 个 Alt+Shift 快捷键，侧栏不占用命令名额。
 *  3. 快捷键直接改 chrome.storage.local；content script 通过
 *     storage.onChanged 自动生效，不需要 SW 记任何状态。
 *  4. webNavigation.onErrorOccurred 做「脏路径自愈」——从聊天窗口复制的
 *     file:// 路径常带上尾随括号，导航失败后剥掉再重试一次。
 *     （吸收自 shawnmuggle/markdown-reader 的 src/bg.js）
 *
 * 【MV3 红线】service worker 随时被回收，不能放长期内存状态。下面的
 * lastFix Map 只用于防止单次重定向循环，随进程回收自然清空，不做持久化。
 * 【零构建取舍】manifest 声明了 type: module，但本工程没有打包器，
 * 因此这里不写 import/export；后续要拆模块时直接加 import 即可，manifest 无需改。
 * 消息字符串与 src/content/00-core.js 的 MDV.MSG 保持一致（SW 无法共享
 * content 世界的全局命名空间，这里显式重复并加注释）。
 */
"use strict";

const STORAGE_KEY = "mdv.settings";
const MSG_TOGGLE_SIDE = "mdv/toggle-side";   // = MDV.MSG.TOGGLE_SIDE
const MSG_TOGGLE_THEME = "mdv/toggle-theme"; // = MDV.MSG.TOGGLE_THEME

const TEXT_EXT_GROUP = "md|markdown|mdown|mkd|mdx|mdc|txt";
const TRAILING_JUNK = /[)\]}>）】》」』〉＞,.;:!?，。、；：！？…·\-–—'"`“”‘’«»\s]+$/u;
const lastFix = new Map();

/**
 * 解码 file:// 原始字节：默认 UTF-8，检测到 U+FFFD 且 charset=auto 时回退 GBK。
 * 与 60-refresh.js 的实现保持一致；service worker 与 content script 不共享
 * 全局命名空间，只能各存一份。
 */
function decodeBuffer(buf, charset) {
  const wanted = charset || "auto";
  if (wanted === "gbk") {
    try {
      return { text: new TextDecoder("gbk").decode(buf), charsetUsed: "gbk" };
    } catch (e) { /* 回退 utf-8 */ }
  }
  const utf8 = new TextDecoder("utf-8").decode(buf);
  if (wanted === "auto" && /\uFFFD/.test(utf8)) {
    try {
      const gbk = new TextDecoder("gbk").decode(buf);
      if (gbk && !/\uFFFD/.test(gbk)) return { text: gbk, charsetUsed: "gbk" };
    } catch (e) { /* 保留 utf-8 */ }
  }
  return { text: utf8, charsetUsed: "utf-8" };
}

function tidyPath(path) {
  const stripped = path.replace(TRAILING_JUNK, "");
  if (stripped && stripped !== path) {
    if (new RegExp("\\.(?:" + TEXT_EXT_GROUP + ")$", "i").test(stripped)) return stripped;
  }
  const m = path.match(new RegExp("^(.*\\.(?:" + TEXT_EXT_GROUP + "))(?=[^/]*$)", "i"));
  if (m && m[1] !== path) return m[1];
  return null;
}

function repairFileUrl(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch (e) {
    return null;
  }
  if (url.protocol !== "file:") return null;
  let path;
  try {
    path = decodeURIComponent(url.pathname);
  } catch (e) {
    return null;
  }
  const cleaned = tidyPath(path);
  if (!cleaned) return null;
  const encoded = cleaned.split("/").map(encodeURIComponent).join("/");
  const fixed = "file://" + encoded;
  return fixed === rawUrl ? null : fixed;
}

chrome.runtime.onInstalled.addListener(async () => {
  const raw = await chrome.storage.local.get(STORAGE_KEY);
  if (!raw[STORAGE_KEY]) {
    // 默认值以 00-core.js 的 MDV.DEFAULTS 为准；这里写一份最小可用副本，
    // content 首次 getSettings() 会用 MDV.normalize() 补齐全部字段。
    await chrome.storage.local.set({
      [STORAGE_KEY]: {
        theme: "auto", centered: true, enableCustomWidth: true, contentWidth: 900,
        textFont: "default", textSize: 16, customCSS: "", enableCustomCSS: false,
        codeWrap: false, wideTables: false, autoRefresh: false, refreshInterval: 1,
        tocVisible: true, outlineExpandable: false, maxOutlineLevel: 6,
        sideWidth: 280, charset: "auto", maxRenderChars: 2097152,
        showSiblingFiles: true, language: "zh",
      },
    });
  }
});

// 工具栏图标点击由 manifest 的 action.default_popup 弹出设置面板，不经过 onClicked。
// 这里只在扩展页 / content script 请求时以编程方式弹出同一个面板（Chrome 127+），
// 失败（无手势、版本过低）则退回完整设置页。
async function openPopupOrOptions() {
  try {
    if (chrome.action && chrome.action.openPopup) {
      await chrome.action.openPopup();
      return "popup";
    }
  } catch (e) {
    /* 退回完整设置页 */
  }
  await chrome.runtime.openOptionsPage();
  return "options";
}

chrome.commands.onCommand.addListener(async (command, tab) => {
  const tabId = tab && tab.id;
  const cur = (await chrome.storage.local.get(STORAGE_KEY))[STORAGE_KEY] || {};
  switch (command) {
    case "toggleCentered":
      await chrome.storage.local.set({ [STORAGE_KEY]: Object.assign({}, cur, { centered: !cur.centered }) });
      break;
    case "toggleTheme":
      // 系统配色（theme=auto 时）只有页面上下文能判断，交由 content 处理，
      // 避免 service worker 里没有 matchMedia 导致切反。
      if (tabId) chrome.tabs.sendMessage(tabId, { type: MSG_TOGGLE_THEME }).catch(() => {});
      break;
    case "toggleRefresh":
      await chrome.storage.local.set({ [STORAGE_KEY]: Object.assign({}, cur, { autoRefresh: !cur.autoRefresh }) });
      break;
    case "toggleSide":
      if (tabId) chrome.tabs.sendMessage(tabId, { type: MSG_TOGGLE_SIDE }).catch(() => {});
      break;
    default:
      break;
  }
});

chrome.webNavigation.onErrorOccurred.addListener((details) => {
  if (details.frameId !== 0) return;
  const fixed = repairFileUrl(details.url);
  if (!fixed) return;
  if (lastFix.get(details.tabId) === fixed) return;
  lastFix.set(details.tabId, fixed);
  chrome.tabs.update(details.tabId, { url: fixed }).catch(() => {});
});

chrome.tabs.onRemoved.addListener((tabId) => lastFix.delete(tabId));

// 扩展页（options / sidepanel）请求打开设置页或新标签时的统一入口。
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === "mdv/open-options") {
    openPopupOrOptions().then((how) => sendResponse({ ok: true, how })).catch(() => {
      chrome.runtime.openOptionsPage().catch(() => {});
      sendResponse({ ok: true, how: "options" });
    });
    return true;
  }
  if (msg && msg.type === "mdv/open-tab" && msg.url) {
    chrome.tabs.create({ url: msg.url });
    sendResponse({ ok: true });
    return true;
  }
  // 代读单个本地文件：content script 在 file:// 页面里 fetch 会被 Chrome 拒绝，
  // 只有扩展后台上下文（配合 host_permissions + 用户开启「允许访问文件网址」）
  // 能拿到原始字节。返回解码后的文本与所用编码，避免大文件二进制传输。
  if (msg && msg.type === "mdv/read-file" && typeof msg.url === "string") {
    (async () => {
      try {
        const resp = await fetch(msg.url, { cache: "no-store", credentials: "omit" });
        const buf = await resp.arrayBuffer();
        const decoded = decodeBuffer(buf, msg.charset);
        sendResponse({ ok: true, text: decoded.text, charsetUsed: decoded.charsetUsed });
      } catch (e) {
        sendResponse({ ok: false, error: String(e) });
      }
    })();
    return true;
  }
  // 代读目录列表 HTML。Chrome 对 file:// 目录返回 status 0 / ok=false 但正文有效，
  // 因此不能用 resp.ok 判断，只看文本是否非空。
  if (msg && msg.type === "mdv/read-dir" && typeof msg.url === "string") {
    (async () => {
      try {
        const resp = await fetch(msg.url, { cache: "no-store", credentials: "omit" });
        const html = await resp.text();
        sendResponse({ ok: html.length > 0, html: html });
      } catch (e) {
        sendResponse({ ok: false, html: "", error: String(e) });
      }
    })();
    return true;
  }
  return false;
});
