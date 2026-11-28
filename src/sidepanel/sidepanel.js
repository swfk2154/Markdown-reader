/*
 * src/sidepanel/sidepanel.js — 原生侧栏（文件夹 / 大纲 / 搜索 三视图）
 *
 * 【架构】side_panel 是扩展页，与 content script 属于两个世界，通信只能走
 * chrome.tabs.sendMessage。这里不直接读页面 DOM，也不请求 host 权限。
 *
 * 【优点来源】
 *  - josepedrodiaz/pretty-markdown-navigator：File System Access API +
 *    IndexedDB 存目录句柄做书签、重启后重新授权。
 *  - byteluck/Local-Markdown-Reader：显式授权文件夹后枚举树、切换兄弟文件。
 *  - 官方 3.6.33 的「文件夹目录」是 Pro 付费项，这里免费开放。
 */
(function () {
  "use strict";

  const MDV = window.MDV;
  const IDB = window.MDV_IDB;
  let settings = null;
  let activeBookmark = null; // { id, handle }

  const $ = (id) => document.getElementById(id);

  function activeTab() {
    return new Promise((resolve) => {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => resolve(tabs && tabs[0]));
    });
  }

  async function sendToActive(msg) {
    const tab = await activeTab();
    if (!tab) return null;
    try {
      return await chrome.tabs.sendMessage(tab.id, msg);
    } catch (e) {
      return null;
    }
  }

  function status(text) {
    $("sp-status").textContent = text;
  }

  function applyTheme(s) {
    const dark = s.theme === "dark" ||
      (s.theme === "auto" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
    document.documentElement.setAttribute("data-mdv-palette", s.palette || "moss");
    if (MDV.setUiLang) MDV.setUiLang(s.language);
  }

  // -------------------------------------------------------------------------
  // Tab 切换
  // -------------------------------------------------------------------------
  const tabs = Array.from(document.querySelectorAll(".sp-tab"));
  function activateTab(btn, focus) {
    tabs.forEach((b) => {
      const selected = b === btn;
      b.classList.toggle("is-active", selected);
      b.setAttribute("aria-selected", String(selected));
      b.tabIndex = selected ? 0 : -1;
    });
    const name = btn.getAttribute("data-tab");
    ["folders", "outline", "search"].forEach((n) => {
      $("sp-tab-" + n).hidden = n !== name;
    });
    if (name === "outline") refreshOutline();
    if (name === "search" && !focus) $("sp-query").focus();
    if (focus) btn.focus();
  }
  tabs.forEach((btn, index) => {
    btn.addEventListener("click", () => activateTab(btn, false));
    btn.addEventListener("keydown", (e) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
      e.preventDefault();
      let next = index;
      if (e.key === "ArrowLeft") next = (index + tabs.length - 1) % tabs.length;
      if (e.key === "ArrowRight") next = (index + 1) % tabs.length;
      if (e.key === "Home") next = 0;
      if (e.key === "End") next = tabs.length - 1;
      activateTab(tabs[next], true);
    });
  });

  // -------------------------------------------------------------------------
  // 文件夹：选择 / 书签 / 树
  // -------------------------------------------------------------------------
  async function walk(dir, path, out, depth) {
    if (depth > 6 || out.length > 500) return;
    try {
      for await (const [name, handle] of dir.entries()) {
        if (handle.kind === "directory") {
          await walk(handle, path.concat(name), out, depth + 1);
        } else if (MDV.isTextUrl(name)) {
          out.push({ name: name, path: path.concat(name) });
        }
        if (out.length > 500) break;
      }
    } catch (e) {
      /* 某个子目录无权限时跳过，不影响其他分支 */
    }
  }

  async function renderTree(bookmark) {
    const box = $("sp-tree");
    activeBookmark = bookmark;
    if (!bookmark || !bookmark.handle) {
      box.innerHTML = '<div class="sp-empty">' + MDV.icon("folder") + '<strong>从本地文件夹开始</strong><p>选择一个文档目录，即可在这里浏览其中的 Markdown 和 txt 文件。</p></div>';
      return;
    }
    box.innerHTML = '<div class="sp-loading" role="status"><span></span><span></span><span></span><small>正在扫描本地文件…</small></div>';
    const files = [];
    await walk(bookmark.handle, [], files, 0);
    files.sort((a, b) => a.path.join("/").localeCompare(b.path.join("/"), "zh-CN"));
    if (!files.length) {
      box.innerHTML = '<div class="sp-empty">' + MDV.icon("file") + '<strong>没有找到可读文档</strong><p>该文件夹及其子目录中没有 Markdown / txt 文件。</p></div>';
      status("已扫描 0 个文件");
      return;
    }
    const byDir = {};
    files.forEach((f) => {
      const dir = f.path.slice(0, -1).join("/") || "/";
      (byDir[dir] = byDir[dir] || []).push(f);
    });
    let html = "";
    Object.keys(byDir).sort().forEach((dir) => {
      if (dir !== "/") html += '<div class="sp-tree-dir">' + MDV.icon("folder") + '<span>' + MDV.escapeHtml(dir) + '</span></div>';
      byDir[dir].forEach((f) => {
        const payload = encodeURIComponent(JSON.stringify({ b: bookmark.id, p: f.path }));
        html += '<a class="sp-tree-file" data-payload="' + payload + '" title="' + MDV.escapeHtml(f.path.join("/")) + '">' + MDV.icon("file") + '<span>' + MDV.escapeHtml(f.name) + '</span></a>';
      });
    });
    box.innerHTML = html;
    box.querySelectorAll(".sp-tree-file").forEach((a) => {
      a.addEventListener("click", () => {
        chrome.tabs.create({ url: chrome.runtime.getURL("src/viewer/viewer.html") + "#" + a.getAttribute("data-payload") });
      });
    });
    status("已扫描 " + files.length + " 个文件 · " + bookmark.name);
  }

  async function renderBookmarks() {
    const box = $("sp-bookmarks");
    const list = await IDB.getAllBookmarks();
    if (!list.length) {
      box.innerHTML = "";
      return;
    }
    box.innerHTML = list
      .map(
        (b) =>
          '<div class="sp-bookmark" data-id="' + MDV.escapeHtml(b.id) + '">' +
          '<span class="sp-bookmark-name" role="button" tabindex="0" data-open="' + MDV.escapeHtml(b.id) + '">' + MDV.icon("folder") + '<span>' + MDV.escapeHtml(b.name || "文件夹") + '</span></span>' +
          '<button type="button" class="sp-bookmark-del" data-del="' + MDV.escapeHtml(b.id) + '" aria-label="移除书签" title="移除书签">' + MDV.icon("trash") + '</button>' +
          "</div>"
      )
      .join("");
    box.querySelectorAll("[data-open]").forEach((el) => {
      el.addEventListener("click", async () => {
        const b = await IDB.getBookmark(el.getAttribute("data-open"));
        if (!b || !b.handle) return;
        try {
          const perm = await b.handle.requestPermission({ mode: "read" });
          if (perm !== "granted") return status("文件夹权限未授予");
        } catch (e) {
          return status("重新授权失败：" + e.message);
        }
        await renderTree(b);
      });
      el.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          el.click();
        }
      });
    });
    box.querySelectorAll("[data-del]").forEach((el) => {
      el.addEventListener("click", async () => {
        await IDB.deleteBookmark(el.getAttribute("data-del"));
        if (activeBookmark && activeBookmark.id === el.getAttribute("data-del")) activeBookmark = null;
        await renderBookmarks();
      });
    });
  }

  $("sp-pick").addEventListener("click", async () => {
    try {
      const handle = await window.showDirectoryPicker({ mode: "read" });
      const id = "bm-" + Date.now().toString(36);
      const rec = { name: handle.name, handle: handle, ts: Date.now() };
      await IDB.putBookmark(id, rec);
      await renderBookmarks();
      await renderTree(Object.assign({ id: id }, rec));
    } catch (e) {
      if (e && e.name === "AbortError") return;
      status("选择文件夹失败：" + (e && e.message ? e.message : e));
    }
  });

  $("sp-rescan").addEventListener("click", async () => {
    if (!activeBookmark) return status("请先选择一个文件夹书签");
    try {
      const perm = await activeBookmark.handle.requestPermission({ mode: "read" });
      if (perm !== "granted") return status("文件夹权限未授予");
    } catch (e) {
      return status("重新授权失败：" + e.message);
    }
    await renderTree(activeBookmark);
  });

  // -------------------------------------------------------------------------
  // 大纲 / 搜索（通过消息驱动 content 或 viewer）
  // -------------------------------------------------------------------------
  async function refreshOutline() {
    const box = $("sp-outline");
    const res = await sendToActive({ type: MDV.MSG.GET_OUTLINE });
    if (!res || !res.ok || !res.items || !res.items.length) {
      box.innerHTML = '<div class="sp-empty">' + MDV.icon("book") + '<strong>当前没有目录大纲</strong><p>打开一个由 MDV 渲染的 Markdown 页面后，这里会显示文档结构。</p></div>';
      return;
    }
    box.innerHTML = res.items
      .map((it) => '<a class="lv' + it.level + '" data-id="' + MDV.escapeHtml(it.id) + '" title="' + MDV.escapeHtml(it.text) + '">' + MDV.escapeHtml(it.text) + "</a>")
      .join("");
    box.querySelectorAll("a[data-id]").forEach((a) => {
      a.addEventListener("click", () => sendToActive({ type: MDV.MSG.SCROLL_TO, id: a.getAttribute("data-id") }));
    });
    status("大纲 " + res.items.length + " 项 · " + (res.title || ""));
  }

  $("sp-outline-refresh").addEventListener("click", refreshOutline);

  const onQuery = MDV.debounce(async (e) => {
    const q = e.target.value;
    const res = await sendToActive({ type: MDV.MSG.SEARCH, query: q });
    const n = res && res.ok ? res.count : 0;
    $("sp-search-count").textContent = q ? (n ? n + " 处匹配" : "无匹配") : "";
    const empty = document.querySelector(".sp-search-empty");
    if (empty) empty.classList.toggle("is-hidden", !!q);
  }, 220);
  $("sp-query").addEventListener("input", onQuery);

  async function step(dir) {
    const res = await sendToActive({ type: MDV.MSG.SEARCH_NEXT, dir: dir });
    if (res && res.ok && res.total) $("sp-search-count").textContent = res.index + " / " + res.total + " 处匹配";
  }
  $("sp-prev").addEventListener("click", () => step(-1));
  $("sp-next").addEventListener("click", () => step(1));

  $("sp-options").addEventListener("click", async () => {
    // 优先弹出工具栏设置面板（不离开当前页），不支持时退回完整设置页。
    try {
      await chrome.action.openPopup();
    } catch (e) {
      chrome.runtime.openOptionsPage();
    }
  });

  // -------------------------------------------------------------------------
  // 状态栏 + 主题跟随
  // -------------------------------------------------------------------------
  async function refreshStatus() {
    const res = await sendToActive({ type: MDV.MSG.GET_INFO });
    if (!res || !res.ok) return status("当前标签页不是 Markdown 阅读页");
    status(
      res.title + " · " + res.chars.toLocaleString() + " 字符 · " + res.charset.toUpperCase() +
      " · " + res.pluginCount + " 个插件 · " + res.renderMs + "ms"
    );
  }

  (async function init() {
    MDV.hydrateIcons(document);
    settings = await MDV.getSettings();
    applyTheme(settings);
    MDV.onSettingsChange((s) => {
      settings = s;
      applyTheme(s);
    });
    await renderBookmarks();
    await renderTree(null);
    await refreshStatus();
    chrome.tabs.onActivated.addListener(() => {
      refreshStatus();
      if (!$("sp-tab-outline").hidden) refreshOutline();
    });
    chrome.tabs.onUpdated.addListener((tabId, info) => {
      if (info.status === "complete") setTimeout(refreshStatus, 300);
    });
  })();
})();
