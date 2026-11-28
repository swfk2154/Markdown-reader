/*
 * popup.js — 工具栏弹出设置面板的壳层逻辑。
 *
 * 设置项本身沿用 options.js 的声明式 data-key 绑定（同一个文件、同一套存储），
 * 这里只负责：左侧图标导航、打开完整设置页、打开原生文件侧栏。
 */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const TITLES = { appearance: "外观", reading: "阅读", plugins: "插件", info: "信息与配置" };
  const buttons = Array.from(document.querySelectorAll("[data-pp]"));

  function activate(name, focus) {
    buttons.forEach((b) => {
      const on = b.getAttribute("data-pp") === name;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-pressed", String(on));
      b.tabIndex = on ? 0 : -1;
      if (on && focus) b.focus();
    });
    document.querySelectorAll("[data-pp-panel]").forEach((p) => {
      p.hidden = p.getAttribute("data-pp-panel") !== name;
    });
    $("pp-title").textContent = MDV.tr(TITLES[name] || name);
    const scroll = document.querySelector(".pp-scroll");
    if (scroll) scroll.scrollTop = 0;
  }

  buttons.forEach((btn, index) => {
    btn.setAttribute("aria-pressed", String(btn.classList.contains("is-active")));
    btn.addEventListener("click", () => activate(btn.getAttribute("data-pp"), false));
    btn.addEventListener("keydown", (e) => {
      if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
      e.preventDefault();
      let next = index;
      if (e.key === "ArrowUp") next = (index + buttons.length - 1) % buttons.length;
      if (e.key === "ArrowDown") next = (index + 1) % buttons.length;
      if (e.key === "Home") next = 0;
      if (e.key === "End") next = buttons.length - 1;
      activate(buttons[next].getAttribute("data-pp"), true);
    });
  });

  function openFullOptions() {
    if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.openOptionsPage) chrome.runtime.openOptionsPage();
  }

  $("op-expand").addEventListener("click", openFullOptions);

  $("pp-sidepanel").addEventListener("click", async () => {
    try {
      const win = await chrome.windows.getCurrent();
      await chrome.sidePanel.open({ windowId: win.id });
    } catch (e) {
      // 当前页面不允许开侧栏（chrome:// 等）时退回完整设置页，保证按钮有反馈。
      openFullOptions();
    }
  });

    try {
      $("pp-version").textContent = "v" + chrome.runtime.getManifest().version + " · " + MDV.tr("完全本地");
    } catch (e) {
      $("pp-version").textContent = MDV.tr("完全本地");
    }
})();
