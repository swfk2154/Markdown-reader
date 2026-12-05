/*
 * src/shared/boot-theme.js — 首帧防闪
 * 在 <head> 中同步执行：读取本机镜像，把主题 / 调色板 / 版式写进 <html>，
 * 使第一帧就是正确的样子。chrome.storage 只有异步 API，故用 localStorage 做同步镜像。
 * 扩展页与 content script 各自写自己 origin 的镜像（互不干扰）。
 * 同时暴露 MDV.mirrorBoot 供 applyAppearance / applyTheme 写入镜像。
 */
(function () {
  "use strict";
  var MDV = (window.MDV = window.MDV || {});
  var KEY = "mdv.boot";

  // 与 50-appearance.js 的 MDV.FONTS 保持一致（此处独立一份，避免加载顺序耦合）
  var FONTS = {
    default: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
    serif: '"Noto Serif SC", "Songti SC", "SimSun", Georgia, "Times New Roman", serif',
    sans: '"PingFang SC", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif',
    mono: '"Cascadia Code", "JetBrains Mono", Consolas, "Courier New", monospace'
  };

  function readMirror() {
    try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) { return null; }
  }

  function apply() {
    var html = document.documentElement;
    if (!html) return false;
    var d = readMirror();

    var dark;
    if (d && (d.theme === "light" || d.theme === "dark")) dark = d.theme === "dark";
    else {
      try { dark = window.matchMedia("(prefers-color-scheme: dark)").matches; }
      catch (e) { dark = false; }
    }
    html.setAttribute("data-theme", dark ? "dark" : "light");
    html.setAttribute("data-mdv-palette", (d && d.palette) || "moss");

    // 代码块主题必须在这里一起落定：content/style.css 里「页面主题 × 代码主题」的
    // 翻转规则是双属性门控（html[data-theme][data-mdv-code-theme]），属性缺席时
    // 首帧只会按页面主题上色。等 50-appearance.js 异步读回设置再翻转，就成了一帧
    // 错色（暗页白块 / 亮页黑块）。镜像里存的是已解析值（auto 在写入时就已解析），
    // 老镜像（v1，无该字段）退回跟随页面主题，与默认 auto 行为一致。
    var codeResolved = d && (d.codeTheme === "light" || d.codeTheme === "dark")
      ? d.codeTheme
      : (dark ? "dark" : "light");
    html.setAttribute("data-mdv-code-theme", codeResolved);

    if (d) {
      if (d.contentWidth) html.style.setProperty("--mdv-content-width", d.contentWidth);
      if (d.sideWidth) html.style.setProperty("--mdv-side-width", d.sideWidth);
      if (d.fontFamily) html.style.setProperty("--mdv-font-family", d.fontFamily);
      if (d.textSize) {
        html.style.setProperty("--mdv-text-size", d.textSize + "px");
        html.style.fontSize = d.textSize + "px";
      }
    }
    return true;
  }

  // document_start 时 <html> 理论上已存在；万一为空，退到 DOMContentLoaded 再补一次，
  // 宁可晚一帧也绝不抛异常打断后续 content script 的加载。
  if (!apply()) {
    document.addEventListener("DOMContentLoaded", apply, { once: true });
  }

  /** 把首帧需要的外观写进 localStorage 镜像，供下次同步读取。 */
  MDV.mirrorBoot = function (s) {
    try {
      var isDark = s.theme === "dark" ||
        (s.theme === "auto" && window.matchMedia("(prefers-color-scheme: dark)").matches);
      localStorage.setItem(KEY, JSON.stringify({
        v: 2,
        theme: isDark ? "dark" : "light",
        // 存解析后的值而非 "auto"：首帧没有额外上下文，只能直接上色
        codeTheme: s.codeTheme === "light" || s.codeTheme === "dark"
          ? s.codeTheme
          : (isDark ? "dark" : "light"),
        palette: s.palette || "moss",
        textSize: s.textSize,
        contentWidth: s.enableCustomWidth && s.contentWidth > 0 ? s.contentWidth + "px" : "100%",
        sideWidth: s.sideWidth + "px",
        fontFamily: FONTS[s.textFont] || FONTS.default
      }));
    } catch (e) { /* 无痕模式 / 存储被禁：静默降级，只是首帧可能闪一下 */ }
  };
})();
