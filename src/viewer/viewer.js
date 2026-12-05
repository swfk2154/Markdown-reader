/*
 * src/viewer/viewer.js — 从侧栏文件夹树打开的扩展页阅读器
 *
 * 【为什么有第二个渲染入口】
 * File System Access API 拿到的是 FileSystemFileHandle，没有可直接拼进
 * chrome.tabs.create 的 file:// 绝对路径（浏览器刻意不暴露）。因此侧栏点
 * 文件后打开本扩展页，由它从 IndexedDB 取回目录句柄、按相对路径读文件，
 * 再复用与 content script 完全相同的 10-render.js / 20-toc.js 渲染内核。
 * 一个渲染内核、两个宿主，避免两套解析逻辑漂移。
 *
 * 本页自带大纲与搜索，不依赖 side_panel 消息（避免 chrome.tabs.sendMessage
 * 发不到扩展页标签的歧义）；side_panel 的大纲/搜索联动仅作用于 file:// 阅读页。
 */
(function () {
  "use strict";

  const MDV = window.MDV;
  const IDB = window.MDV_IDB;
  const $ = (id) => document.getElementById(id);

  let settings = null;
  let bookmark = null;
  let path = [];
  let fileHandle = null;
  let currentText = "";
  let toc = null;
  let refreshTimer = null;
  let rawMode = false;

  function toast(msg) {
    const el = $("mdv-toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("mdv-toast-show");
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => el.classList.remove("mdv-toast-show"), 2200);
  }

  function parseHash() {
    try {
      const raw = decodeURIComponent(location.hash.slice(1));
      const data = JSON.parse(raw);
      if (data && data.b && Array.isArray(data.p) && data.p.length) return data;
    } catch (e) {
      /* 忽略 */
    }
    return null;
  }

  async function resolveFileHandle(bookmarkId, relPath) {
    const bm = await IDB.getBookmark(bookmarkId);
    if (!bm || !bm.handle) throw new Error("书签不存在，请在侧栏重新选择文件夹");
    bookmark = bm;
    let dir = bm.handle;
    for (let i = 0; i < relPath.length - 1; i++) {
      dir = await dir.getDirectoryHandle(relPath[i]);
    }
    return dir.getFileHandle(relPath[relPath.length - 1]);
  }

  async function hasPermission(handle) {
    try {
      return (await handle.queryPermission({ mode: "read" })) === "granted";
    } catch (e) {
      return true; // 某些环境不支持 queryPermission，直接尝试读取
    }
  }

  function showPermissionScreen(handle, onGranted) {
    document.body.innerHTML = "";
    const box = document.createElement("div");
    box.id = "mdv-permission";
    box.innerHTML =
      '<p class="mdv-permission-eyebrow">MDV</p>' +
      "<h1>需要重新授权文件夹</h1>" +
      "<p>浏览器重启后会收回文件夹读取权限。点击下方按钮重新授权即可继续阅读，文件始终留在本机。</p>" +
      '<button type="button" class="mdv-btn mdv-btn-primary" id="mdv-grant">重新授权</button>';
    document.body.appendChild(box);
    $("mdv-grant").addEventListener("click", async () => {
      try {
        const perm = await handle.requestPermission({ mode: "read" });
        if (perm !== "granted") return toast("权限未授予");
        await onGranted();
      } catch (e) {
        toast("授权失败：" + e.message);
      }
    });
    // 2.4.3：整块重建 DOM 后焦点会丢失，落到唯一的主操作按钮上。
    $("mdv-grant").focus();
  }

  /** boot() 早退的两条路径同样重建 body，焦点同样会丢。 */
  function showErrorScreen(title, text) {
    document.body.innerHTML =
      '<div id="mdv-permission"><p class="mdv-permission-eyebrow">MDV</p><h1>' +
      title + "</h1><p>" + text + "</p></div>";
    const h1 = document.querySelector("#mdv-permission h1");
    if (h1) {
      h1.setAttribute("tabindex", "-1");
      h1.focus();
    }
  }

  // -------------------------------------------------------------------------
  // 渲染
  // -------------------------------------------------------------------------
  async function render(text) {
    currentText = String(text || "");
    const content = $("mdv-content");
    const tocEl = $("mdv-toc");
    const raw = $("mdv-raw");
    if (!content) return;
    if (toc && toc.destroy) toc.destroy();

    content.innerHTML = MDV.renderDocument(currentText, settings);
    if (raw) raw.textContent = currentText;
    MDV.bindDelegates(content);
    MDV.enhanceAfterInsert(content, settings);
    toc = MDV.buildToc(content, tocEl, settings);
    if (!toc && tocEl) tocEl.innerHTML = '<p class="mdv-empty">本文档没有标题</p>';
  }

  async function loadAndRender() {
    const file = await fileHandle.getFile();
    const text = await file.text();
    await render(text);
    document.title = path[path.length - 1] + MDV.tr(" · 本地 Markdown 阅读器");
    $("mdv-title").textContent = path.join(" / ");
    setupRefresh(file.lastModified);
  }

  function setupRefresh(lastModified) {
    if (refreshTimer) clearInterval(refreshTimer);
    refreshTimer = null;
    if (!settings.autoRefresh) return;
    const ms = Math.max(200, settings.refreshInterval * 1000);
    refreshTimer = setInterval(async () => {
      try {
        const f = await fileHandle.getFile();
        if (f.lastModified === lastModified) return;
        lastModified = f.lastModified;
        const ratio = window.scrollY / Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
        await render(await f.text());
        window.scrollTo(0, Math.round(ratio * Math.max(1, document.documentElement.scrollHeight - window.innerHeight)));
        toast("文件已更新");
      } catch (e) {
        /* 文件被删除或权限收回，等用户手动刷新 */
      }
    }, ms);
  }

  // -------------------------------------------------------------------------
  // 交互（与 70-main.js 相同的 data-act 契约）
  // -------------------------------------------------------------------------
  function syncToolbarState() {
    const side = document.querySelector('[data-act="side"]');
    const raw = document.querySelector('[data-act="raw"]');
    const theme = document.querySelector('[data-act="theme"]');
    if (side) side.setAttribute("aria-pressed", String(!document.body.classList.contains("mdv-side-collapsed")));
    if (raw) raw.setAttribute("aria-pressed", String(rawMode));
    if (theme) theme.setAttribute("aria-pressed", String(document.documentElement.getAttribute("data-theme") === "dark"));
  }

  function setupReadingProgress() {
    const bar = $("mdv-reading-progress");
    if (!bar) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      bar.style.transform = "scaleX(" + Math.min(1, Math.max(0, window.scrollY / max)) + ")";
    };
    const requestUpdate = () => { if (!frame) frame = requestAnimationFrame(update); };
    window.addEventListener("scroll", requestUpdate, { passive: true });
    window.addEventListener("resize", requestUpdate, { passive: true });
    update();
  }

  function toggleSide() {
    document.body.classList.toggle("mdv-side-collapsed");
    syncToolbarState();
  }
  function toggleRaw() {
    rawMode = !rawMode;
    $("mdv-content").hidden = rawMode;
    $("mdv-raw").hidden = !rawMode;
    syncToolbarState();
    toast(rawMode ? "查看原文" : "返回渲染");
  }
  function openSearch() {
    $("mdv-searchbar").hidden = false;
    $("mdv-search-input").focus();
  }
  function closeSearch() {
    $("mdv-searchbar").hidden = true;
    $("mdv-search-count").textContent = "";
    MDV.clearSearch($("mdv-content"));
    // 2.4.3：关闭后焦点不能掉回 <body>，送回触发它的工具栏按钮。
    const trigger = document.querySelector('[data-act="search"]');
    if (trigger) trigger.focus();
  }
  function doSearch(q) {
    const n = MDV.searchIn($("mdv-content"), q);
    $("mdv-search-count").textContent = n ? n + " 处匹配" : "无匹配";
    return n;
  }

  function bindUi() {
    const onInput = MDV.debounce((e) => doSearch(e.target.value), 180);
    $("mdv-root").addEventListener("click", (e) => {
      const btn = e.target && e.target.closest && e.target.closest("[data-act]");
      if (!btn) return;
      switch (btn.getAttribute("data-act")) {
        case "side": toggleSide(); break;
        case "theme": MDV.toggleTheme(); break;
        case "raw": toggleRaw(); break;
        case "reload": loadAndRender().then(() => toast("已重新读取")); break;
        case "search": openSearch(); break;
        case "search-close": closeSearch(); break;
        case "search-prev":
        case "search-next": MDV.searchNext(btn.getAttribute("data-act") === "search-prev" ? -1 : 1); break;
        default: break;
      }
    });
    $("mdv-root").addEventListener("input", (e) => {
      if (e.target && e.target.id === "mdv-search-input") onInput(e);
    });
    $("mdv-root").addEventListener("keydown", (e) => {
      if (e.target && e.target.id === "mdv-search-input") {
        if (e.key === "Enter") { e.preventDefault(); MDV.searchNext(e.shiftKey ? -1 : 1); }
        if (e.key === "Escape") closeSearch();
      }
    });
  }

  // -------------------------------------------------------------------------
  // 启动
  // -------------------------------------------------------------------------
  async function boot() {
    settings = await MDV.getSettings();
    MDV.setUiLang(settings.language);
    const data = parseHash();
    if (!data) {
      showErrorScreen("没有指定文件", "请从阅读侧栏的文件夹树中点击一个 Markdown 文件。");
      return;
    }
    path = data.p;

    try {
      fileHandle = await resolveFileHandle(data.b, path);
    } catch (e) {
      showErrorScreen("无法读取文件", MDV.escapeHtml(e.message));
      return;
    }

    // 目录句柄权限（用书签里的 handle 判断，文件 handle 不一定支持 queryPermission）
    const dirHandle = bookmark.handle;
    if (!(await hasPermission(dirHandle))) {
      showPermissionScreen(dirHandle, () => startReading());
      return;
    }
    await startReading();
  }

  async function startReading() {
    // 若之前显示的是授权页，骨架已不在 DOM，重载一次让 boot 重建（hash 会保留）。
    if (!$("mdv-root")) {
      location.reload();
      return;
    }
    MDV.applyAppearance(settings);
    MDV.hydrateIcons(document);
    if (window.innerWidth <= 780) document.body.classList.add("mdv-side-collapsed");
    bindUi();
    syncToolbarState();
    setupReadingProgress();
    MDV.onSettingsChange(async (s) => {
      settings = s;
      MDV.applyAppearance(s);
      MDV.setUiLang(s.language);
      syncToolbarState();
      await render(currentText);
      setupRefresh((await fileHandle.getFile()).lastModified);
    });
    await loadAndRender();
  }

  boot();
})();
