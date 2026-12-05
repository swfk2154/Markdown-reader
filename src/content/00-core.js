/*
 * 00-core.js — 全局命名空间、默认配置、存储封装、消息契约、i18n、工具函数
 *
 * 【架构决策】本工程零构建（不引入 webpack / vite），因此：
 *  - content script 不支持 ES module，所有模块用 IIFE 挂到 window.MDV，
 *    由 manifest.json 的 content_scripts.js 数组顺序保证依赖先后。
 *  - 扩展页（options / sidepanel / viewer）用 <script src> 顺序加载同一份
 *    00-core.js 与 10-render.js，共享 DEFAULTS / PLUGIN_META / 渲染内核。
 *  - 配置统一落 chrome.storage.local；content 与扩展页都监听
 *    storage.onChanged 实时生效，不依赖 service worker 转发，少一层消息。
 *  - 跨世界（sidepanel <-> content）通信走 chrome.tabs.sendMessage，
 *    消息类型集中在 MDV.MSG，新增功能只加一个 case，旧代码零改动。
 *
 * 【为什么不用站点选择器适配层】本插件接管的是 Chrome 自带的纯文本查看页
 *  （body 内单个 <pre>），不是第三方站点 DOM，不存在 Vue scoped / React
 *  随机类名漂移问题，故无需适配层。
 */
(function () {
  "use strict";

  const MDV = (window.MDV = window.MDV || {});

  // 统一的内联 SVG 图标：零外部资源，颜色继承 currentColor。
  const ICON_PATHS = {
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>',
    file: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
    theme: '<path d="M20 15.2A8 8 0 0 1 8.8 4 8.2 8.2 0 1 0 20 15.2Z"/>',
    refresh: '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M6.1 8a7 7 0 0 1 11.7-1L20 12M4 12l2.2 5a7 7 0 0 0 11.7-1"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.6v-.2h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z"/>',
    up: '<path d="m6 14 6-6 6 6"/>',
    down: '<path d="m6 10 6 6 6-6"/>',
    close: '<path d="m7 7 10 10M17 7 7 17"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M7 7l1 14h8l1-14M10 11v6M14 11v6"/>',
    lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
    arrowLeft: '<path d="m14 6-6 6 6 6M8 12h12"/>',
    book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H11v17H6.5A2.5 2.5 0 0 0 4 22zM20 5.5A2.5 2.5 0 0 0 17.5 3H13v17h4.5A2.5 2.5 0 0 1 20 22z"/>',
  };

  MDV.icon = function (name, className) {
    const paths = ICON_PATHS[name] || ICON_PATHS.file;
    return '<svg class="mdv-icon' + (className ? " " + className : "") + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + paths + "</svg>";
  };

  MDV.hydrateIcons = function (root) {
    (root || document).querySelectorAll("[data-icon]").forEach((el) => {
      el.innerHTML = MDV.icon(el.getAttribute("data-icon"));
    });
  };

  // ---------------------------------------------------------------------------
  // 消息契约：sidepanel / viewer / service worker <-> content script
  // ---------------------------------------------------------------------------
  MDV.MSG = {
    GET_OUTLINE: "mdv/get-outline",
    SCROLL_TO: "mdv/scroll-to",
    SEARCH: "mdv/search",
    SEARCH_NEXT: "mdv/search-next",
    CLEAR_SEARCH: "mdv/clear-search",
    GET_INFO: "mdv/get-info",
    TOGGLE_SIDE: "mdv/toggle-side",
    TOGGLE_THEME: "mdv/toggle-theme",
    RERENDER: "mdv/rerender",
    READ_FILE: "mdv/read-file",     // 代读单个 file:// 文件（原始字节）
    READ_DIR: "mdv/read-dir",       // 代读 file:// 目录列表 HTML
    OPEN_OPTIONS: "mdv/open-options",
  };

  /**
   * 向 service worker 发消息并等待回复（Promise 包装）。
   * MV3 content script 跑在页面上下文，file:// 页面里 fetch 任何 file:// URL
   * 都会被 Chrome 以 opaque origin 拒绝（实测 TypeError: Failed to fetch），
   * 即使扩展详情页开了「允许访问文件网址」也一样 —— 那个开关只放开扩展
   * 自身的上下文。所有本地文件读取必须走这里交给 service worker 代理。
   * 后台不可用/超时一律返回 null，调用方自己降级，绝不抛异常。
   */
  function bgRequest(payload) {
    return new Promise((resolve) => {
      if (typeof chrome === "undefined" || !chrome.runtime || !chrome.runtime.sendMessage) {
        resolve(null);
        return;
      }
      let done = false;
      const finish = (v) => {
        if (done) return;
        done = true;
        resolve(v || null);
      };
      // 后台可能被回收，给一个超时避免调用方永久挂起。
      const timer = setTimeout(() => finish(null), 8000);
      try {
        chrome.runtime.sendMessage(payload, (res) => {
          clearTimeout(timer);
          finish(res);
        });
      } catch (e) {
        clearTimeout(timer);
        finish(null);
      }
    });
  }
  MDV.bgRequest = bgRequest;

  // ---------------------------------------------------------------------------
  // Markdown 插件清单
  // 每一项都对应 10-render.js / 20-toc.js 里一段真实生效的处理逻辑。
  // options 页直接遍历这份清单生成开关，不存在"摆设开关"。
  // ---------------------------------------------------------------------------
  MDV.PLUGIN_META = [
    { key: "gfm", label: "GFM 基础（表格 / 删除线 / 任务列表 / 自动链接）", group: "解析" },
    { key: "emoji", label: "Emoji 短代码 :smile:", group: "行内扩展" },
    { key: "supsub", label: "上标 ^x^ / 下标 ~x~", group: "行内扩展" },
    { key: "ins", label: "插入 ++x++", group: "行内扩展" },
    { key: "mark", label: "高亮 ==x==", group: "行内扩展" },
    { key: "footnote", label: "脚注 [^1]", group: "块级扩展" },
    { key: "abbr", label: "缩写 *[HTML]: 释义", group: "块级扩展" },
    { key: "deflist", label: "定义列表（Term 下一行 : 释义）", group: "块级扩展" },
    { key: "alert", label: "告警块 > [!NOTE] / [!WARNING]", group: "块级扩展" },
    { key: "headingAnchor", label: "标题锚点（可点击 #）", group: "阅读增强" },
    { key: "copyButton", label: "代码块复制按钮", group: "阅读增强" },
    { key: "highlight", label: "代码语法高亮（highlight.js）", group: "阅读增强" },
    { key: "mermaid", label: "Mermaid 流程图 / 时序图", group: "阅读增强" },
    { key: "toc", label: "自动生成目录大纲", group: "阅读增强" },
    { key: "externalLink", label: "外链安全化（noopener / 新窗口）", group: "阅读增强" },
    { key: "checkbox", label: "任务列表复选框可点选", group: "阅读增强" },
  ];

  // ---------------------------------------------------------------------------
  // 默认设置
  // 字段命名保持稳定，避免配置迁移时错位；自建项已补齐。
  // ---------------------------------------------------------------------------
  MDV.DEFAULTS = {
    theme: "auto", // auto | light | dark
    palette: "moss", // 强调色方案，见 MDV.PALETTES
    codeTheme: "auto", // auto | light | dark（跟随 theme，可单独指定）
    centered: true,
    enableCustomWidth: true,
    contentWidth: 900, // px；0 表示不限制
    textFont: "default", // default | serif | sans | mono
    textSize: 16, // px
    customCSS: "",
    enableCustomCSS: false,
    codeWrap: false,
    wideTables: false,
    autoRefresh: false,
    refreshInterval: 1.0, // 秒
    tocVisible: true,
    outlineExpandable: false,
    maxOutlineLevel: 6,
    sideWidth: 280, // px
    charset: "auto", // auto | utf-8 | gbk
    maxRenderChars: 2 * 1024 * 1024, // 大文件安全模式阈值
    showSiblingFiles: true,
    language: "zh", // zh | en
    plugins: {
      gfm: true,
      emoji: true,
      supsub: true,
      ins: true,
      mark: true,
      footnote: true,
      abbr: true,
      deflist: true,
      alert: true,
      headingAnchor: true,
      copyButton: true,
      highlight: true,
      mermaid: true,
      toc: true,
      externalLink: true,
      checkbox: true,
    },
  };

  const STORAGE_KEY = "mdv.settings";

  // 强调色方案：五种经典配色，各页面按 data-mdv-palette 切换令牌。
  MDV.PALETTES = [
    { key: "moss", label: "苔绿" },
    { key: "ink", label: "黛蓝" },
    { key: "rose", label: "绛红" },
    { key: "amber", label: "琥珀" },
    { key: "graphite", label: "墨灰" },
  ];

  /** 深合并 plugins，且丢弃未知 key，避免旧配置残留导致 undefined 分支。 */
  function normalize(raw) {
    const base = MDV.DEFAULTS;
    const s = Object.assign({}, base, raw || {});
    const p = Object.assign({}, base.plugins, (raw && raw.plugins) || {});
    const allowed = MDV.PLUGIN_META.map((x) => x.key);
    Object.keys(p).forEach((k) => {
      if (allowed.indexOf(k) < 0) delete p[k];
      else p[k] = !!p[k];
    });
    s.plugins = p;
    // 数值型做钳制，防止手工写坏配置导致布局炸掉。
    s.contentWidth = Math.max(0, Math.min(4000, Number(s.contentWidth) || 0));
    s.textSize = Math.max(10, Math.min(32, Number(s.textSize) || 16));
    s.sideWidth = Math.max(180, Math.min(600, Number(s.sideWidth) || 280));
    s.refreshInterval = Math.max(0.2, Math.min(60, Number(s.refreshInterval) || 1));
    s.maxOutlineLevel = Math.max(1, Math.min(6, Number(s.maxOutlineLevel) || 6));
    s.maxRenderChars = Math.max(64 * 1024, Number(s.maxRenderChars) || base.maxRenderChars);
    s.palette = MDV.PALETTES.some((p) => p.key === s.palette) ? s.palette : base.palette;
    return s;
  }

  function hasStorage() {
    return typeof chrome !== "undefined" && chrome.storage && chrome.storage.local;
  }

  async function getSettings() {
    if (!hasStorage()) return normalize(null);
    try {
      const raw = await chrome.storage.local.get(STORAGE_KEY);
      return normalize(raw[STORAGE_KEY]);
    } catch (e) {
      return normalize(null);
    }
  }

  async function saveSettings(patch) {
    const cur = await getSettings();
    const next = normalize(
      Object.assign({}, cur, patch || {}, {
        plugins: Object.assign({}, cur.plugins, (patch && patch.plugins) || {}),
      })
    );
    if (hasStorage()) await chrome.storage.local.set({ [STORAGE_KEY]: next });
    return next;
  }

  /**
   * 订阅设置变更。content / options / sidepanel / viewer 都可用。
   * 直接依赖 chrome.storage.onChanged，不需要 service worker 广播。
   */
  function onSettingsChange(cb) {
    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes[STORAGE_KEY]) {
          cb(normalize(changes[STORAGE_KEY].newValue));
        }
      });
    }
  }

  async function initDefaults() {
    if (!hasStorage()) return;
    const raw = await chrome.storage.local.get(STORAGE_KEY);
    if (!raw[STORAGE_KEY]) await chrome.storage.local.set({ [STORAGE_KEY]: MDV.DEFAULTS });
  }

  // ---------------------------------------------------------------------------
  // i18n：只覆盖 UI 文案，文档内容不做任何翻译
  // ---------------------------------------------------------------------------
  const I18N = {
    zh: {
      toc: "目录大纲",
      files: "同目录文件",
      search: "文内搜索",
      searchPlaceholder: "输入关键词…",
      prev: "上一个",
      next: "下一个",
      clear: "清除",
      noResult: "无匹配",
      hits: "处匹配",
      theme: "切换主题",
      centered: "切换居中",
      refresh: "自动刷新",
      side: "切换侧栏",
      options: "设置",
      panel: "阅读侧栏",
      raw: "查看原文",
      rendered: "返回渲染",
      parent: "上一级",
      bigFile: "文件较大，已暂停渲染",
      bigFileTip: "超过阈值时显示纯文本，避免卡死浏览器。可在设置里调整阈值，或强制渲染。",
      forceRender: "仍要渲染",
      copy: "复制",
      copied: "已复制",
      charsetGbk: "已按 GBK 解码",
      refreshOn: "自动刷新已开启",
      refreshOff: "自动刷新已关闭",
      emptyToc: "本文档没有标题",
      emptyFiles: "未发现同目录 Markdown 文件",
      fileAccessTip: "同目录读取由扩展后台完成；若仍为空，可在侧栏「选择文件夹」获得完整文件树。",
      emptyDir: "（空目录）",
      skip: "跳到正文",
    },
    en: {
      toc: "Outline",
      files: "Sibling files",
      search: "Find in document",
      searchPlaceholder: "Search…",
      prev: "Prev",
      next: "Next",
      clear: "Clear",
      noResult: "No matches",
      hits: "matches",
      theme: "Toggle theme",
      centered: "Toggle centered",
      refresh: "Auto refresh",
      side: "Toggle sidebar",
      options: "Options",
      panel: "Reader panel",
      raw: "View source",
      rendered: "Back to rendered",
      parent: "Parent",
      bigFile: "Large file — rendering paused",
      bigFileTip: "Shown as plain text to avoid freezing the browser. Adjust the limit in Options or force render.",
      forceRender: "Render anyway",
      copy: "Copy",
      copied: "Copied",
      charsetGbk: "Decoded as GBK",
      refreshOn: "Auto refresh on",
      refreshOff: "Auto refresh off",
      emptyToc: "No headings in this document",
      emptyFiles: "No sibling Markdown files found",
      fileAccessTip: "Directory listing is read by the extension background; if still empty, pick a folder in the side panel.",
      emptyDir: "(empty folder)",
      skip: "Skip to content",
    },
  };

  function t(key, lang) {
    const dict = I18N[lang || "zh"] || I18N.zh;
    return dict[key] || key;
  }

  // ---------------------------------------------------------------------------
  // 扩展界面（设置页 / 弹出面板 / 侧栏 / viewer）的 i18n
  // 以中文原文为键做精确替换：静态文案由 MDV.localize 扫描文字节点与 title /
  // aria-label / placeholder 自动处理；动态生成或带数字的串走 MDV.tr。
  // ---------------------------------------------------------------------------
  const UI_EN = {
    "完全本地": "Fully local",
    "阅读器设置": "Reader settings",
    "调整一次，所有阅读页即时生效。配置仅保存在本机，不需要账号，也不会上传文档。": "Change once, applies to every open document instantly. Settings stay on this device — no account, no uploads.",
    "导出配置": "Export", "导入配置": "Import", "恢复默认": "Reset to default",
    "外观与排版": "Appearance & typography",
    "让主题、字体与版心适应你的阅读习惯。": "Make the theme, font and measure fit the way you read.",
    "主题": "Theme", "跟随系统": "System", "浅色": "Light", "深色": "Dark", "自动": "Auto",
    "代码块主题": "Code theme", "跟随主题": "Match theme",
    "正文字体": "Font", "系统默认": "System default",
    "衬线（宋体 / Noto Serif）": "Serif (Songti / Noto Serif)",
    "无衬线（苹方 / 雅黑）": "Sans-serif (PingFang / YaHei)",
    "等宽": "Monospace", "界面语言": "Language",
    "正文字号": "Font size", "内容宽度": "Content width", "侧栏宽度": "Sidebar width",
    "px · 0 为不限制": "px · 0 = unlimited", "px · 0 不限制": "px · 0 = unlimited", "秒": "s",
    "文档内容居中": "Center content", "内容居中": "Center content",
    "自定义内容宽度": "Custom content width", "代码块自动换行": "Wrap code blocks", "代码块换行": "Wrap code",
    "宽表格模式": "Wide tables", "启用自定义 CSS": "Enable custom CSS",
    "主题色": "Accent color", "强调色方案，阅读页、侧栏与设置页同步": "Applies to the reader, side panel and settings",
    "苔绿": "Moss", "黛蓝": "Ink", "绛红": "Rose", "琥珀": "Amber", "墨灰": "Graphite",
    "自定义 CSS": "Custom CSS", "仅作用于本机阅读视图": "Reader view on this device only",
    "仅作用于阅读视图，开启后才生效": "Reader view only; enable below to apply",
    "阅读与文件": "Reading & files",
    "控制文档导航、刷新行为与本地文件兼容性。": "Control navigation, auto-refresh and local file compatibility.",
    "大纲最大层级": "Outline depth", "自动刷新间隔": "Refresh interval", "刷新间隔": "Refresh interval",
    "秒 · 最小 0.2": "s · min 0.2", "文本编码": "Encoding",
    "自动（UTF-8，乱码时回退 GBK）": "Auto (UTF-8, falls back to GBK)",
    "强制 UTF-8": "Force UTF-8", "强制 GBK": "Force GBK",
    "大文件阈值": "Large file limit", "字符数": "characters",
    "显示页面内侧栏": "Show in-page sidebar", "允许折叠大纲层级": "Allow collapsing outline levels",
    "列出同目录文档": "List sibling documents", "文档自动刷新": "Auto refresh",
    "「同目录文件」需在扩展详情页开启「允许访问文件网址」。也可以使用原生侧栏选择文件夹，获得完整目录树与书签。": "\"Sibling files\" requires \"Allow access to file URLs\" on the extension details page. You can also pick a folder in the side panel for a full tree and bookmarks.",
    "Markdown 渲染插件": "Markdown plugins",
    "每个开关都直接控制渲染管线，变更会即时应用到已打开的页面。": "Every switch controls a real part of the rendering pipeline and applies to open pages instantly.",
    "解析": "Parsing", "行内扩展": "Inline", "块级扩展": "Block", "阅读增强": "Reading",
    "GFM 基础（表格 / 删除线 / 任务列表 / 自动链接）": "GFM (tables / strikethrough / task lists / autolinks)",
    "Emoji 短代码 :smile:": "Emoji shortcodes :smile:",
    "上标 ^x^ / 下标 ~x~": "Superscript ^x^ / subscript ~x~",
    "插入 ++x++": "Insert ++x++", "高亮 ==x==": "Highlight ==x==", "脚注 [^1]": "Footnotes [^1]",
    "缩写 *[HTML]: 释义": "Abbreviations *[HTML]: definition",
    "定义列表（Term 下一行 : 释义）": "Definition lists (Term / : definition)",
    "告警块 > [!NOTE] / [!WARNING]": "Alerts > [!NOTE] / [!WARNING]",
    "标题锚点（可点击 #）": "Heading anchors (clickable #)",
    "代码块复制按钮": "Code copy button",
    "代码语法高亮（highlight.js）": "Syntax highlighting (highlight.js)",
    "Mermaid 流程图 / 时序图": "Mermaid diagrams",
    "自动生成目录大纲": "Table of contents",
    "外链安全化（noopener / 新窗口）": "Safe external links (noopener / new tab)",
    "任务列表复选框可点选": "Clickable task checkboxes",
    "配置已保存": "Saved", "已保存": "Saved",
    "已保存 · 插件设置已对已打开的页面即时生效": "Saved · plugins applied to open pages",
    "已恢复默认设置": "Restored defaults", "配置已导出": "Settings exported", "配置已导入": "Settings imported",
    "导入失败：不是有效的配置 JSON": "Import failed: not a valid settings JSON",
    "居中": "Center", "刷新": "Refresh", "侧栏": "Sidebar",
    "自动刷新": "Auto refresh", "页面内侧栏": "In-page sidebar",
    "配置管理": "Configuration", "设置分类": "Settings sections", "明暗主题": "Theme", "阅读侧栏视图": "Reader panel views",
    "设置 · 本地 Markdown 阅读器": "Settings · Local Markdown Reader",
    // 弹出面板
    "MDV 设置": "MDV Settings", "外观": "Appearance", "阅读": "Reading", "插件": "Plugins",
    "信息与配置": "Info & config", "完整设置页": "Full settings page",
    "MDV 本地 Markdown 阅读器": "MDV Local Markdown Reader",
    "纯本地渲染：无后端、无账号、无遥测，文档不会离开本机。配置保存在本机扩展存储中。": "Fully local rendering: no backend, no account, no telemetry. Documents never leave this device; settings are stored in the extension's local storage.",
    "打开文件侧栏": "Open file side panel",
    // 原生侧栏
    "阅读侧栏": "Reader side panel", "打开设置": "Open settings",
    "文件夹": "Files", "大纲": "Outline", "搜索": "Search",
    "选择文件夹": "Choose folder", "重新扫描": "Rescan",
    "文件只在本机读取。文件夹书签保存在 IndexedDB，重启后可重新授权。": "Files are read locally only. Folder bookmarks are stored in IndexedDB and can be re-authorized after a restart.",
    "当前文档": "Current document", "刷新大纲": "Refresh outline",
    "在当前文档中查找": "Find in current document", "在当前文档中查找…": "Find in current document…",
    "上一个匹配": "Previous match", "下一个匹配": "Next match",
    "在文档里找一句话": "Find a phrase in the document",
    "输入关键词，命中处会在当前阅读页高亮。按上下按钮跳转。": "Type a keyword; matches are highlighted in the open document. Use the arrows to jump between them.",
    "未检测到阅读页面": "No reader page detected", "当前标签页不是 Markdown 阅读页": "This tab is not a Markdown reader page",
    "从本地文件夹开始": "Start with a local folder",
    "选择一个文档目录，即可在这里浏览其中的 Markdown 和 txt 文件。": "Pick a document folder to browse its Markdown and txt files here.",
    "正在扫描本地文件…": "Scanning local files…",
    "没有找到可读文档": "No readable documents",
    "该文件夹及其子目录中没有 Markdown / txt 文件。": "No Markdown / txt files in this folder or its subfolders.",
    "文件夹权限未授予": "Folder permission not granted", "请先选择一个文件夹书签": "Choose a folder bookmark first",
    "当前没有目录大纲": "No outline for this page",
    "打开一个由 MDV 渲染的 Markdown 页面后，这里会显示文档结构。": "Open a Markdown page rendered by MDV to see its structure here.",
    "无匹配": "No matches",
    // viewer
    "阅读器": "Reader", "切换大纲": "Toggle outline", "查看原文": "View source", "切换主题": "Toggle theme",
    "重新读取文件": "Reload file", "目录大纲": "Outline", "输入关键词…": "Search…",
    "上一个": "Previous", "下一个": "Next", "关闭搜索": "Close search",
    "需要重新授权文件夹": "Folder access required",
    "浏览器重启后会收回文件夹读取权限。点击下方按钮重新授权即可继续阅读，文件始终留在本机。": "Folder access is revoked after a browser restart. Click below to re-authorize and keep reading; files stay on this device.",
    "重新授权": "Re-authorize", "权限未授予": "Permission not granted",
    "本文档没有标题": "No headings in this document", "返回渲染": "Back to rendered",
    "跳到正文": "Skip to content",
    "已重新读取": "Reloaded", "文件已更新": "File updated",
    "没有指定文件": "No file specified",
    "请从阅读侧栏的文件夹树中点击一个 Markdown 文件。": "Pick a Markdown file from the folder tree in the side panel.",
    "无法读取文件": "Cannot read file", " · 本地 Markdown 阅读器": " · Local Markdown Reader",
  };
  const UI_ZH = {};
  Object.keys(UI_EN).forEach((k) => { UI_ZH[UI_EN[k]] = k; });
  // 带冒号的前缀：后面拼接运行时错误信息
  const UI_PREFIX = {
    "重新授权失败：": "Re-authorization failed: ",
    "选择文件夹失败：": "Could not choose folder: ",
    "授权失败：": "Authorization failed: ",
  };
  // 带数字的统计串（只做 zh → en；切回中文时由各页面重新生成）
  const UI_DYN = [
    [/^已扫描 (\d+) 个文件 · ([\s\S]*)$/, "Scanned $1 files · $2"],
    [/^大纲 (\d+) 项 · ([\s\S]*)$/, "$1 outline items · $2"],
    [/^(\d+) 处匹配$/, "$1 matches"],
    [/^(\d+) \/ (\d+) 处匹配$/, "$1 / $2 matches"],
    [/^([\s\S]+) · ([\d,]+) 字符 · (\S+) · (\d+) 个插件 · (\d+)ms$/, "$1 · $2 chars · $3 · $4 plugins · $5ms"],
  ];

  MDV.tr = function (text) {
    const lang = MDV._uiLang || "zh";
    const s = text == null ? "" : String(text);
    if (!s) return s;
    const map = lang === "en" ? UI_EN : UI_ZH;
    if (map[s]) return map[s];
    const prefixes = lang === "en" ? UI_PREFIX : null;
    if (prefixes) {
      for (const p in prefixes) {
        if (s.indexOf(p) === 0) return prefixes[p] + s.slice(p.length);
      }
    }
    if (lang === "en") {
      for (const [re, out] of UI_DYN) {
        if (re.test(s)) return s.replace(re, out);
      }
    }
    return s;
  };

  function localizeTextNode(node) {
    const v = node.nodeValue;
    if (!v || !v.trim()) return;
    const lead = v.match(/^\s*/)[0];
    const tail = v.match(/\s*$/)[0];
    const core = v.slice(lead.length, v.length - tail.length);
    const next = MDV.tr(core);
    if (next !== core) node.nodeValue = lead + next + tail;
  }

  MDV.localize = function (root) {
    const top = root || document.body;
    if (!top) return;
    if (top.nodeType === Node.TEXT_NODE) return localizeTextNode(top);
    const walker = document.createTreeWalker(top, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (/^(SCRIPT|STYLE|CODE|PRE|TEXTAREA)$/).test(n.parentNode.nodeName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
    });
    while (walker.nextNode()) localizeTextNode(walker.currentNode);
    const elements = top.nodeType === Node.ELEMENT_NODE ? top.querySelectorAll("[title], [aria-label], [placeholder]") : [];
    elements.forEach((el) => {
      ["title", "aria-label", "placeholder"].forEach((attr) => {
        const v = el.getAttribute(attr);
        if (v) {
          const next = MDV.tr(v);
          if (next !== v) el.setAttribute(attr, next);
        }
      });
    });
    if (top === document.body || top === document.documentElement) {
      const title = MDV.tr(document.title);
      if (title !== document.title) document.title = title;
    }
  };

  /** 设置界面语言并本地化当前文档；之后由 MutationObserver 自动处理新增的文案。 */
  MDV.setUiLang = function (lang) {
    MDV._uiLang = lang === "en" ? "en" : "zh";
    document.documentElement.setAttribute("lang", MDV._uiLang === "en" ? "en" : "zh-CN");
    MDV.localize(document.documentElement);
    if (!MDV._uiObserver) {
      MDV._uiObserver = new MutationObserver((list) => {
        for (const m of list) {
          if (m.type === "characterData") localizeTextNode(m.target);
          else m.addedNodes.forEach((n) => MDV.localize(n));
        }
      });
      MDV._uiObserver.observe(document.documentElement, { subtree: true, childList: true, characterData: true });
    }
  };

  // ---------------------------------------------------------------------------
  // 工具
  // ---------------------------------------------------------------------------
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function throttle(fn, ms) {
    let last = 0;
    let timer = null;
    return function () {
      const now = Date.now();
      const rest = ms - (now - last);
      const args = arguments;
      const self = this;
      if (rest <= 0) {
        clearTimeout(timer);
        timer = null;
        last = now;
        fn.apply(self, args);
      } else if (!timer) {
        timer = setTimeout(() => {
          last = Date.now();
          timer = null;
          fn.apply(self, args);
        }, rest);
      }
    };
  }

  function debounce(fn, ms) {
    let timer = null;
    return function () {
      const args = arguments;
      const self = this;
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(self, args), ms);
    };
  }

  /**
   * 滚动行为：尊重系统「减少动态效果」。
   * CSS 的 prefers-reduced-motion 只能关掉 CSS 侧的平滑滚动，
   * JS 里显式传的 behavior:"smooth" 不受影响，故所有滚动点统一走这里。
   */
  MDV.scrollBehavior = function () {
    try {
      return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    } catch (e) {
      return "smooth";
    }
  };

  function isMarkdownUrl(url) {
    const clean = String(url || "").split(/[?#]/)[0];
    return /\.(md|markdown|mdx|mkd|mdown|mdc)$/i.test(clean);
  }

  function isTextUrl(url) {
    const clean = String(url || "").split(/[?#]/)[0];
    return /\.(md|markdown|mdx|mkd|mdown|mdc|txt)$/i.test(clean);
  }

  function basename(url) {
    try {
      return decodeURIComponent(new URL(url).pathname.split("/").pop() || "");
    } catch (e) {
      return String(url).split("/").pop() || "document";
    }
  }

  MDV.STORAGE_KEY = STORAGE_KEY;
  MDV.normalize = normalize;
  MDV.getSettings = getSettings;
  MDV.saveSettings = saveSettings;
  MDV.onSettingsChange = onSettingsChange;
  MDV.initDefaults = initDefaults;
  MDV.t = t;
  MDV.escapeHtml = escapeHtml;
  MDV.throttle = throttle;
  MDV.debounce = debounce;
  MDV.isMarkdownUrl = isMarkdownUrl;
  MDV.isTextUrl = isTextUrl;
  MDV.basename = basename;
})();
