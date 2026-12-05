/*
 * 50-appearance.js — 主题、排版、自定义 CSS 的应用层
 *
 * 【决策】
 *  - 主题用 html[data-theme="light|dark"]，与 lib/github-markdown-theme-override.css
 *    和 lib/hljs-themes.css 的选择器一致，直接复用 vendored 样式，不重复造轮子。
 *  - 字体只用系统字体栈（不打包任何网络字体），换字体不产生额外体积与网络请求。
 *  - 自定义 CSS 由用户自己写在设置页，注入 <style id="mdv-custom-css">；
 *    这是用户对本机的显式配置，不属于第三方内容。
 *  - 所有状态从 chrome.storage.local 读取，service worker 快捷键改配置后
 *    content 通过 storage.onChanged 自动生效，无需消息转发。
 */
(function () {
  "use strict";

  const MDV = window.MDV;

  const FONTS = {
    default: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
    serif: '"Noto Serif SC", "Songti SC", "SimSun", Georgia, "Times New Roman", serif',
    sans: '"PingFang SC", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif',
    mono: '"Cascadia Code", "JetBrains Mono", Consolas, "Courier New", monospace',
  };

  function resolveTheme(mode) {
    if (mode === "light" || mode === "dark") return mode;
    try {
      return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    } catch (e) {
      return "light";
    }
  }

  /** 应用全部外观配置。可重复调用（主题切换 / 设置变更 / 重渲染后）。 */
  function applyAppearance(settings) {
    const s = MDV.normalize(settings);
    const html = document.documentElement;
    const body = document.body;
    const theme = resolveTheme(s.theme);
    html.setAttribute("data-theme", theme);
    html.setAttribute("data-mdv-theme", theme);
    html.setAttribute("data-mdv-code-theme", resolveTheme(s.codeTheme === "auto" ? s.theme : s.codeTheme));
    html.setAttribute("data-mdv-palette", s.palette || "moss");
    // 3.1.1：content script 接管的是 Chrome 原生纯文本页，<html> 上没有 lang。
    html.setAttribute("lang", s.language === "en" ? "en" : "zh-CN");

    html.style.setProperty("--mdv-content-width", s.enableCustomWidth && s.contentWidth > 0 ? s.contentWidth + "px" : "100%");
    html.style.setProperty("--mdv-side-width", s.sideWidth + "px");
    html.style.setProperty("--mdv-font-family", FONTS[s.textFont] || FONTS.default);
    html.style.setProperty("--mdv-text-size", s.textSize + "px");
    html.style.fontSize = s.textSize + "px";

    if (body) {
      body.classList.toggle("mdv-centered", !!s.centered);
      body.classList.toggle("mdv-code-wrap", !!s.codeWrap);
      body.classList.toggle("mdv-wide-tables", !!s.wideTables);
      body.classList.toggle("mdv-toc-hidden", !s.tocVisible);
    }

    let style = document.getElementById("mdv-custom-css");
    if (s.enableCustomCSS && s.customCSS) {
      if (!style) {
        style = document.createElement("style");
        style.id = "mdv-custom-css";
        document.head.appendChild(style);
      }
      style.textContent = s.customCSS;
    } else if (style) {
      style.remove();
    }

    // 主题变化需要重渲 Mermaid（SVG 配色跟随主题）。
    const content = document.getElementById("mdv-content");
    if (content && content.querySelector(".mdv-mermaid")) {
      MDV.enhanceAfterInsert(content, s);
    }
    // 写同步镜像，供 src/shared/boot-theme.js 下次首帧直接读（chrome.storage 只有异步 API）。
    if (MDV.mirrorBoot) MDV.mirrorBoot(s);
    return theme;
  }

  async function toggleTheme() {
    const s = await MDV.getSettings();
    const next = resolveTheme(s.theme) === "dark" ? "light" : "dark";
    return MDV.saveSettings({ theme: next });
  }

  function currentTheme(settings) {
    return resolveTheme((settings || {}).theme);
  }

  MDV.applyAppearance = applyAppearance;
  MDV.toggleTheme = toggleTheme;
  MDV.currentTheme = currentTheme;
  MDV.FONTS = FONTS;
})();
