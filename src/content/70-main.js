/*
 * 70-main.js — content script 编排入口（仅在 manifest 的 content_scripts 里注入）
 *
 * 顺序：等 body → 目录页? → 是否纯文本页? → 读原始字节/解码 → 大文件保护
 *      → 搭骨架 → 渲染 → Mermaid/事件委托 → 大纲 → 同目录文件 → 外观
 *      → 工具栏 → 设置订阅 → 自动刷新 → 侧栏消息监听
 *
 * 【红线遵守】
 *  - 本文件及所有 src/content/*.js 均为经典脚本 IIFE，无 import/export；
 *    MV3 的 content script 不支持 ESM，写成模块会加载即语法失败。
 *  - 不接管返回真实 HTML 的网页：只有 body 是单个 <pre>（Chrome 文本查看器）
 *    或纯文本节点且 URL 扩展名匹配时才渲染，避免误伤。
 *  - 所有状态来自 chrome.storage.local / chrome.runtime 消息，不依赖
 *    service worker 的内存变量。
 */
(function () {
  "use strict";

  const MDV = window.MDV;
  if (window.__mdvActivated) return;

  let settings = null;
  let currentText = "";
  let charsetUsed = "utf-8";
  let toc = null;
  let refreshCtl = null;
  let rawMode = false;
  let startedAt = 0;

  // -------------------------------------------------------------------------
  // 基础工具
  // -------------------------------------------------------------------------
  function waitForBody() {
    return new Promise((resolve) => {
      if (document.body) return resolve();
      document.addEventListener("DOMContentLoaded", resolve, { once: true });
      setTimeout(resolve, 3000);
    });
  }

  function extractPlainText() {
    const url = location.href.split(/[?#]/)[0];
    const isLocal = location.protocol === "file:";
    const isMd = MDV.isMarkdownUrl(url);
    const isLocalTxt = isLocal && /\.txt$/i.test(url);
    if (!isMd && !isLocalTxt) return null;
    const body = document.body;
    if (!body) return null;
    if (body.children.length === 1 && body.children[0].tagName === "PRE") {
      return body.children[0].textContent;
    }
    const hasReal = body.querySelector("div, section, article, main, nav, header, table, ul, ol, h1, h2, h3");
    if (!hasReal && (body.textContent || "").trim()) return body.textContent;
    return null;
  }

  function showToast(msg) {
    let el = document.getElementById("mdv-toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("mdv-toast-show");
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => el.classList.remove("mdv-toast-show"), 2200);
  }

  function layoutHtml(lang) {
    return (
      // 2.4.1 Bypass Blocks：大纲可能有 100+ 项，键盘用户不该被迫 tab 穿过全部大纲。
      '<a class="mdv-skip" href="#mdv-content">' + MDV.t("skip", lang) + "</a>" +
      '<header id="mdv-toolbar" aria-label="阅读工具栏">' +
      '<span class="mdv-brand">' + MDV.icon("book") + '<span>MDV</span></span>' +
      '<button type="button" class="mdv-btn mdv-btn-icon" data-act="side" aria-label="' + MDV.t("side", lang) + '" aria-pressed="true" title="' + MDV.t("side", lang) + '">' + MDV.icon("menu") + '</button>' +
      '<span class="mdv-toolbar-divider" aria-hidden="true"></span>' +
      '<span id="mdv-title"></span><span class="mdv-spacer"></span>' +
      '<div class="mdv-toolbar-actions">' +
      '<button type="button" class="mdv-btn mdv-btn-icon" data-act="search" aria-label="' + MDV.t("search", lang) + '" title="' + MDV.t("search", lang) + '">' + MDV.icon("search") + '</button>' +
      '<button type="button" class="mdv-btn mdv-btn-icon" data-act="raw" aria-label="' + MDV.t("raw", lang) + '" aria-pressed="false" title="' + MDV.t("raw", lang) + '">' + MDV.icon("file") + '</button>' +
      '<button type="button" class="mdv-btn mdv-btn-icon" data-act="theme" aria-label="' + MDV.t("theme", lang) + '" aria-pressed="false" title="' + MDV.t("theme", lang) + '">' + MDV.icon("theme") + '</button>' +
      '<button type="button" class="mdv-btn mdv-btn-icon" data-act="refresh" aria-label="' + MDV.t("refresh", lang) + '" aria-pressed="false" title="' + MDV.t("refresh", lang) + '">' + MDV.icon("refresh") + '</button>' +
      '<button type="button" class="mdv-btn mdv-btn-icon" data-act="options" aria-label="' + MDV.t("options", lang) + '" title="' + MDV.t("options", lang) + '">' + MDV.icon("settings") + '</button>' +
      '</div><span id="mdv-reading-progress" aria-hidden="true"></span></header>' +
      '<aside id="mdv-side" aria-label="文档导航">' +
      '<section class="mdv-side-box"><h2>' + MDV.t("files", lang) + '</h2><div id="mdv-files"></div></section>' +
      '<section class="mdv-side-box mdv-side-grow"><h2>' + MDV.t("toc", lang) + '</h2><nav id="mdv-toc"></nav></section>' +
      "</aside>" +
      '<div id="mdv-main-wrap">' +
      '<main id="mdv-content" class="markdown-body" tabindex="-1"></main>' +
      '<pre id="mdv-raw" hidden></pre>' +
      "</div>" +
      '<div id="mdv-searchbar" role="search" aria-label="文内搜索" hidden>' +
      MDV.icon("search", "mdv-search-leading") +
      '<input id="mdv-search-input" type="search" aria-label="' + MDV.t("search", lang) + '" placeholder="' + MDV.t("searchPlaceholder", lang) + '">' +
      '<span id="mdv-search-count" aria-live="polite"></span>' +
      '<button type="button" class="mdv-btn mdv-btn-icon" data-act="search-prev" aria-label="' + MDV.t("prev", lang) + '" title="' + MDV.t("prev", lang) + '">' + MDV.icon("up") + '</button>' +
      '<button type="button" class="mdv-btn mdv-btn-icon" data-act="search-next" aria-label="' + MDV.t("next", lang) + '" title="' + MDV.t("next", lang) + '">' + MDV.icon("down") + '</button>' +
      '<span class="mdv-search-divider" aria-hidden="true"></span>' +
      '<button type="button" class="mdv-btn mdv-btn-icon" data-act="search-close" aria-label="' + MDV.t("clear", lang) + '" title="' + MDV.t("clear", lang) + '">' + MDV.icon("close") + '</button>' +
      "</div>" +
      '<div id="mdv-toast" role="status" aria-live="polite"></div>'
    );
  }

  function buildLayout() {
    const lang = settings.language;
    if (!document.querySelector('meta[name="viewport"]')) {
      const viewport = document.createElement("meta");
      viewport.name = "viewport";
      viewport.content = "width=device-width, initial-scale=1";
      document.head.appendChild(viewport);
    }
    const root = document.createElement("div");
    root.id = "mdv-root";
    root.innerHTML = layoutHtml(lang);
    document.title = MDV.basename(location.href);
    document.body.innerHTML = "";
    document.body.appendChild(root);
    if (window.innerWidth <= 780) document.body.classList.add("mdv-side-collapsed");
    document.getElementById("mdv-title").textContent = document.title;
    document.body.classList.toggle("mdv-toc-hidden", !settings.tocVisible);
    bindToolbar(root);
    syncToolbarState();
    setupReadingProgress();
    return {
      root: root,
      content: document.getElementById("mdv-content"),
      tocEl: document.getElementById("mdv-toc"),
      filesEl: document.getElementById("mdv-files"),
      rawEl: document.getElementById("mdv-raw"),
      searchbar: document.getElementById("mdv-searchbar"),
      searchInput: document.getElementById("mdv-search-input"),
      searchCount: document.getElementById("mdv-search-count"),
    };
  }

  // -------------------------------------------------------------------------
  // 渲染 / 重渲染
  // -------------------------------------------------------------------------
  async function rerender(text) {
    currentText = String(text || "");
    const content = document.getElementById("mdv-content");
    const tocEl = document.getElementById("mdv-toc");
    const rawEl = document.getElementById("mdv-raw");
    if (!content) return;

    if (toc && toc.destroy) toc.destroy();
    content.innerHTML = MDV.renderDocument(currentText, settings);
    if (rawEl) rawEl.textContent = currentText;

    MDV.bindDelegates(content);
    MDV.enhanceAfterInsert(content, settings);
    toc = MDV.buildToc(content, tocEl, settings);
    if (!toc && tocEl) tocEl.innerHTML = '<p class="mdv-empty">' + MDV.t("emptyToc", settings.language) + "</p>";
    if (refreshCtl) refreshCtl.resetBaseline(currentText);
  }

  async function renderSiblings() {
    const box = document.getElementById("mdv-files");
    if (!box) return;
    if (!settings.showSiblingFiles) {
      box.innerHTML = "";
      return;
    }
    const list = await MDV.discoverSiblings();
    if (!document.getElementById("mdv-files")) return; // 期间已重渲染
    if (!list.length) {
      box.innerHTML = '<p class="mdv-empty">' + MDV.t("emptyFiles", settings.language) + "</p>" +
        '<p class="mdv-hint">' + MDV.t("fileAccessTip", settings.language) + "</p>";
      return;
    }
    const parentHref = new URL(".", location.href).href;
    const html = ['<a class="mdv-file mdv-file-up" href="' + parentHref + '"><span>↑ ' + MDV.t("parent", settings.language) + "</span></a>"];
    list.forEach((f) => {
      html.push('<a class="mdv-file" href="' + MDV.escapeHtml(f.href) + '" title="' + MDV.escapeHtml(f.name) + '"><span>' + MDV.escapeHtml(f.name) + "</span></a>");
    });
    box.innerHTML = html.join("");
  }

  // -------------------------------------------------------------------------
  // 工具栏 / 搜索 / 侧栏
  // -------------------------------------------------------------------------
  function syncToolbarState() {
    const side = document.querySelector('[data-act="side"]');
    const raw = document.querySelector('[data-act="raw"]');
    const refresh = document.querySelector('[data-act="refresh"]');
    const theme = document.querySelector('[data-act="theme"]');
    if (side) side.setAttribute("aria-pressed", String(!document.body.classList.contains("mdv-side-collapsed") && !document.body.classList.contains("mdv-toc-hidden")));
    if (raw) raw.setAttribute("aria-pressed", String(rawMode));
    if (refresh) refresh.setAttribute("aria-pressed", String(!!settings.autoRefresh));
    if (theme) theme.setAttribute("aria-pressed", String(document.documentElement.getAttribute("data-theme") === "dark"));
  }

  function setupReadingProgress() {
    const bar = document.getElementById("mdv-reading-progress");
    if (!bar) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      bar.style.transform = "scaleX(" + Math.min(1, Math.max(0, window.scrollY / max)) + ")";
    };
    const requestUpdate = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    window.addEventListener("scroll", requestUpdate, { passive: true });
    window.addEventListener("resize", requestUpdate, { passive: true });
    update();
  }

  function toggleSide() {
    document.body.classList.toggle("mdv-side-collapsed");
    if (document.body.classList.contains("mdv-toc-hidden")) {
      document.body.classList.remove("mdv-toc-hidden");
    }
    syncToolbarState();
  }

  function toggleRaw() {
    rawMode = !rawMode;
    const content = document.getElementById("mdv-content");
    const raw = document.getElementById("mdv-raw");
    if (content) content.hidden = rawMode;
    if (raw) raw.hidden = !rawMode;
    syncToolbarState();
    showToast(rawMode ? MDV.t("raw", settings.language) : MDV.t("rendered", settings.language));
  }

  function openSearch() {
    const bar = document.getElementById("mdv-searchbar");
    const input = document.getElementById("mdv-search-input");
    if (!bar || !input) return;
    bar.hidden = false;
    input.focus();
    input.select();
  }

  function closeSearch() {
    const bar = document.getElementById("mdv-searchbar");
    const count = document.getElementById("mdv-search-count");
    if (bar) bar.hidden = true;
    if (count) count.textContent = "";
    const content = document.getElementById("mdv-content");
    if (content) MDV.clearSearch(content);
    // 2.4.3：关闭后焦点不能掉回 <body>，送回触发它的工具栏按钮。
    const trigger = document.querySelector('[data-act="search"]');
    if (trigger) trigger.focus();
  }

  function doSearch(query) {
    const content = document.getElementById("mdv-content");
    const count = document.getElementById("mdv-search-count");
    if (!content) return 0;
    const n = MDV.searchIn(content, query);
    if (count) count.textContent = n ? n + " " + MDV.t("hits", settings.language) : MDV.t("noResult", settings.language);
    return n;
  }

  function bindToolbar(root) {
    const onSearchInput = MDV.debounce((e) => doSearch(e.target.value), 180);

    root.addEventListener("click", (e) => {
      const btn = e.target && e.target.closest && e.target.closest("[data-act]");
      if (!btn) return;
      const act = btn.getAttribute("data-act");
      switch (act) {
        case "side": toggleSide(); break;
        case "theme": MDV.toggleTheme().then(() => showToast(MDV.t("theme", settings.language))); break;
        case "raw": toggleRaw(); break;
        case "refresh":
          MDV.saveSettings({ autoRefresh: !settings.autoRefresh }).then((s) =>
            showToast(s.autoRefresh ? MDV.t("refreshOn", settings.language) : MDV.t("refreshOff", settings.language))
          );
          break;
        case "options":
          // 从 file:// 页面直接 window.open('chrome-extension://…') 会被 Chrome 以
          // ERR_BLOCKED_BY_CLIENT 拦掉；统一交给 service worker 用
          // chrome.runtime.openOptionsPage() 打开，走扩展内部通道。
          if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.sendMessage) {
            chrome.runtime.sendMessage({ type: MDV.MSG.OPEN_OPTIONS });
          }
          break;
        case "search": openSearch(); break;
        case "search-close": closeSearch(); break;
        case "search-prev":
        case "search-next":
          MDV.searchNext(act === "search-prev" ? -1 : 1);
          break;
        default: break;
      }
    });

    root.addEventListener("input", (e) => {
      if (e.target && e.target.id === "mdv-search-input") onSearchInput(e);
    });
    root.addEventListener("keydown", (e) => {
      if (e.target && e.target.id === "mdv-search-input") {
        if (e.key === "Enter") { e.preventDefault(); MDV.searchNext(e.shiftKey ? -1 : 1); }
        if (e.key === "Escape") closeSearch();
      }
    });
  }

  // -------------------------------------------------------------------------
  // 自动刷新 / 设置订阅 / 侧栏消息
  // -------------------------------------------------------------------------
  function setupRefresh() {
    if (refreshCtl) refreshCtl.stop();
    refreshCtl = null;
    if (!settings.autoRefresh) return;
    refreshCtl = MDV.startRefresh({
      url: location.href,
      charset: settings.charset,
      interval: settings.refreshInterval,
      initialText: currentText,
      onUpdate: async (text, cs) => {
        charsetUsed = cs || charsetUsed;
        await rerender(text);
      },
    });
  }

  const onSettingsChanged = MDV.debounce(async (next) => {
    settings = next;
    MDV.applyAppearance(next);
    syncToolbarState();
    await rerender(currentText);
    await renderSiblings();
    setupRefresh();
  }, 220);

  function listenMessages() {
    if (typeof chrome === "undefined" || !chrome.runtime || !chrome.runtime.onMessage) return;
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      (async () => {
        const type = msg && msg.type;
        switch (type) {
          case MDV.MSG.GET_OUTLINE:
            sendResponse({ ok: true, items: toc ? toc.items : [], title: document.title, url: location.href });
            break;
          case MDV.MSG.SCROLL_TO: {
            const h = document.getElementById(msg.id);
            if (h) h.scrollIntoView({ behavior: MDV.scrollBehavior(), block: "start" });
            sendResponse({ ok: !!h });
            break;
          }
          case MDV.MSG.SEARCH:
            openSearch();
            sendResponse({ ok: true, count: doSearch(msg.query) });
            break;
          case MDV.MSG.SEARCH_NEXT:
            sendResponse(Object.assign({ ok: true }, MDV.searchNext(msg.dir)));
            break;
          case MDV.MSG.CLEAR_SEARCH:
            closeSearch();
            sendResponse({ ok: true });
            break;
          case MDV.MSG.GET_INFO:
            sendResponse({
              ok: true,
              title: document.title,
              url: location.href,
              chars: currentText.length,
              charset: charsetUsed,
              renderMs: Date.now() - startedAt,
              pluginCount: Object.keys(settings.plugins).filter((k) => settings.plugins[k]).length,
            });
            break;
          case MDV.MSG.TOGGLE_SIDE:
            toggleSide();
            sendResponse({ ok: true });
            break;
          case MDV.MSG.TOGGLE_THEME:
            MDV.toggleTheme();
            sendResponse({ ok: true });
            break;
          case MDV.MSG.RERENDER:
            await rerender(currentText);
            sendResponse({ ok: true });
            break;
          default:
            sendResponse({ ok: false, error: "unknown message type" });
        }
      })();
      return true; // 异步 sendResponse 必须返回 true，保持消息通道
    });
  }

  // -------------------------------------------------------------------------
  // 大文件保护
  // -------------------------------------------------------------------------
  function showBigFileNotice(text, onForce) {
    const lang = settings.language;
    const wrap = document.createElement("div");
    wrap.id = "mdv-bigfile";
    wrap.innerHTML =
      "<h1>" + MDV.t("bigFile", lang) + "</h1>" +
      "<p>" + MDV.t("bigFileTip", lang) + "</p>" +
      '<p class="mdv-bigfile-meta">' + text.length.toLocaleString() + " chars / " + settings.maxRenderChars.toLocaleString() + " limit</p>" +
      '<button type="button" class="mdv-btn mdv-btn-primary" id="mdv-force">' + MDV.t("forceRender", lang) + "</button>";
    const pre = document.createElement("pre");
    pre.className = "mdv-bigfile-raw";
    pre.textContent = text.slice(0, 200000);
    document.body.innerHTML = "";
    document.body.appendChild(wrap);
    document.body.appendChild(pre);
    MDV.applyAppearance(settings);
    // 2.4.3：整块重建 DOM 后焦点会丢失，落到唯一的主操作按钮上。
    const forceBtn = document.getElementById("mdv-force");
    if (forceBtn) {
      forceBtn.addEventListener("click", onForce);
      forceBtn.focus();
    }
  }

  // -------------------------------------------------------------------------
  // 启动
  // -------------------------------------------------------------------------
  async function boot(text, force) {
    window.__mdvActivated = true;
    startedAt = Date.now();
    settings = await MDV.getSettings();

    let source = text;
    if (!force) {
      const read = await MDV.readSource(location.href, settings.charset);
      if (read) {
        source = read.text;
        charsetUsed = read.charsetUsed;
      }
    }
    currentText = String(source || "");

    if (!force && currentText.length > settings.maxRenderChars) {
      showBigFileNotice(currentText, () => boot(currentText, true));
      return;
    }

    buildLayout();
    MDV.applyAppearance(settings);
    syncToolbarState();
    await rerender(currentText);
    renderSiblings();
    setupRefresh();
    listenMessages();
    MDV.onSettingsChange(onSettingsChanged);

    if (charsetUsed === "gbk") showToast(MDV.t("charsetGbk", settings.language));
  }

  (async () => {
    await waitForBody();
    // 目录页优先：Chrome 原生 file:///dir/ 列表 → 主题化卡片视图。
    if (MDV.isDirectoryListing()) {
      try {
        if (await MDV.tryBuildDirView()) return;
      } catch (e) {
        /* 失败则保留原生目录页 */
      }
    }
    const plain = extractPlainText();
    if (plain == null) return; // 普通网页，放行
    await boot(plain, false);
  })();
})();
