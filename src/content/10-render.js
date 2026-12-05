/*
 * 10-render.js — Markdown 渲染内核（content script 与扩展页 viewer 共用）
 *
 * 管线：源文本 → 抽离定义行 → marked(v12) 解析 → DOMPurify 消毒
 *      → DOM 后处理（插件） → 返回安全 HTML 字符串
 *
 * 【关键决策】
 *  1. 所有第三方库（marked / DOMPurify / hljs / mermaid）由 manifest 或
 *     <script> 提前注入为全局变量，全部来自本地 lib/，运行时零网络请求。
 *  2. 消毒放在 marked 之后、任何自定义 DOM 操作之前；DOMPurify 默认清除
 *     事件属性与 javascript: 协议，ADD_ATTR 只补 Markdown 产物必需的静态属性。
 *  3. 插件开关不是摆设：每个 key 都对应 postProcess 里一段真实分支。
 *     marked 自带的 GFM 子能力不拆假开关，统一由 plugins.gfm 控制。
 *  4. 交互一律走事件委托（bindDelegates），因为渲染结果是 innerHTML 字符串，
 *     逐元素 addEventListener 会在序列化时丢失。
 *  5. Mermaid 必须在节点已插入文档后运行（需要测量尺寸），故拆出
 *     enhanceAfterInsert，由 70-main.js / viewer.js 调用。
 */
(function () {
  "use strict";

  const MDV = window.MDV;
  if (!MDV) throw new Error("[MDV] 00-core.js 必须先于 10-render.js 加载");

  // 常用 Emoji 短代码。未收录的短代码原样保留，不会被破坏。
  const EMOJI = {
    smile: "😄", grinning: "😀", joy: "😂", laugh: "😆", wink: "😉",
    blush: "😊", heart_eyes: "😍", thinking: "🤔", sob: "😭", cry: "😢",
    scream: "😱", angry: "😠", smile_cat: "😺", thumbsup: "👍", "+1": "👍",
    thumbsdown: "👎", "-1": "👎", clap: "👏", ok_hand: "👌", wave: "👋",
    muscle: "💪", pray: "🙏", point_right: "👉", fire: "🔥", star: "⭐",
    sparkles: "✨", zap: "⚡", check: "✅", white_check_mark: "✅",
    heavy_check_mark: "✔️", x: "❌", warning: "⚠️", bulb: "💡",
    bug: "🐛", rocket: "🚀", tada: "🎉", heart: "❤️", broken_heart: "💔",
    coffee: "☕", book: "📖", books: "📚", memo: "📝", pencil: "✏️",
    file_folder: "📁", link: "🔗", lock: "🔒", unlock: "🔓", key: "🔑",
    gear: "⚙️", wrench: "🔧", hammer: "🔨", package: "📦", chart: "📊",
    computer: "💻", phone: "📱", globe: "🌐", magnifying_glass: "🔍",
    hourglass: "⏳", clock: "🕐", calendar: "📅", pushpin: "📌",
    recycle: "♻️", info: "ℹ️", question: "❓", exclamation: "❗",
    construction: "🚧", shield: "🛡️", trophy: "🏆", target: "🎯",
    bulb2: "💡", sun: "☀️", moon: "🌙", cloud: "☁️", rainbow: "🌈",
  };

  const PURIFY_CONFIG = {
    ADD_TAGS: ["ins", "mark", "sup", "sub", "abbr", "dl", "dt", "dd", "input"],
    ADD_ATTR: [
      "target", "rel", "class", "id", "align", "start", "type", "checked",
      "disabled", "title", "data-mdv-abbr-def", "data-mdv-fn-def",
    ],
    FORBID_TAGS: ["style", "script", "iframe", "object", "embed", "form"],
    ALLOW_DATA_ATTR: true,
  };

  /**
   * 从源文本抽掉脚注/缩写定义行，换成占位标签，避免被 marked 当强调解析。
   *
   * 另外两件必须在 marked **之前** 做的事：
   *  1) 单波浪线下标 ~x~：marked v12 的 GFM 会把 ~x~ 直接解析成 <del>，
   *     与 ~~删除线~~ 输出完全相同，后处理阶段已无法区分，只能在这里先
   *     替换成内联 <sub>（marked 保留内联 HTML，DOMPurify 允许 sub 标签）。
   *  2) 定义列表：Term 与 ": 释义" 之间通常没有空行，marked 会把两行合成
   *     一个段落，后处理无法拆分，这里给释义行补一个前导空行使其独立成段。
   */
  function extractDefinitions(source, settings) {
    const s = MDV.normalize(settings);
    const defs = { footnotes: [], abbrs: [] };
    const lines = String(source).split(/\r?\n/);
    let inFence = false;
    const out = lines.map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence;
        return line;
      }
      if (inFence) return line;
      let m;
      if ((m = line.match(/^\s*\*\[([^\]]+)\]:\s*(.+)$/))) {
        defs.abbrs.push({ term: m[1].trim(), def: m[2].trim() });
        return `<p data-mdv-abbr-def="${defs.abbrs.length - 1}"></p>`;
      }
      if ((m = line.match(/^\s*\[\^([^\]\s]+)\]:\s*(.*)$/))) {
        defs.footnotes.push({ id: m[1], text: m[2].trim() });
        return `<p data-mdv-fn-def="${defs.footnotes.length - 1}"></p>`;
      }
      if (s.plugins.deflist && /^:\s+/.test(line)) return "\n" + line;
      if (s.plugins.supsub) {
        // (?<!~) / (?!~) 保证不碰 ~~删除线~~
        return line.replace(/(?<!~)~([^\s~][^~\n]*?)~(?!~)/g, "<sub>$1</sub>");
      }
      return line;
    });
    return { source: out.join("\n"), defs: defs };
  }

  function sanitize(html) {
    if (typeof DOMPurify !== "undefined") return DOMPurify.sanitize(html, PURIFY_CONFIG);
    // 理论上不会走到：manifest 保证 purify.min.js 先加载。
    return html;
  }

  /** 收集文本节点，跳过代码块 / 已生成的结构，供行内插件使用。 */
  function collectTextNodes(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        const p = node.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        if (p.closest("pre, code, script, style, svg, .mdv-ignore, .mdv-anchor, .mdv-copy, .mdv-hit")) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const list = [];
    while (walker.nextNode()) list.push(walker.currentNode);
    return list;
  }

  /** 行内插件：emoji / 上下标 / 插入 / 高亮 / 脚注引用 / 缩写。 */
  function applyInline(root, s, defs) {
    const p = s.plugins;
    if (!p.emoji && !p.supsub && !p.ins && !p.mark && !p.footnote && !p.abbr) return;

    const abbrUsed = {};
    collectTextNodes(root).forEach((node) => {
      let html = MDV.escapeHtml(node.nodeValue);

      if (p.footnote) {
        html = html.replace(/\[\^([^\]\s]+)\]/g, (all, id) => {
          const idx = defs.footnotes.findIndex((f) => f.id === id);
          if (idx < 0) return all;
          return `<sup class="mdv-fnref"><a href="#mdv-fn-${MDV.escapeHtml(id)}">[${idx + 1}]</a></sup>`;
        });
      }
      if (p.emoji) {
        html = html.replace(/:([a-z0-9_+\-]+):/gi, (all, name) => EMOJI[name.toLowerCase()] || all);
      }
      if (p.supsub) {
        // 上标在这里处理；下标 ~x~ 已在预处理阶段转成 <sub>（见 extractDefinitions）
        html = html.replace(/\^([^\s^][^\^\n]*?)\^/g, "<sup>$1</sup>");
      }
      if (p.ins) html = html.replace(/\+\+([^+\n]+)\+\+/g, "<ins>$1</ins>");
      if (p.mark) html = html.replace(/==([^=\n]+)==/g, "<mark>$1</mark>");
      if (p.abbr) {
        defs.abbrs.forEach((a) => {
          if (abbrUsed[a.term]) return;
          const term = MDV.escapeHtml(a.term);
          const re = new RegExp("(^|[^\\w])" + term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![\\w])");
          if (re.test(html)) {
            html = html.replace(re, (all, pre) => pre + `<abbr title="${MDV.escapeHtml(a.def)}">${term}</abbr>`);
            abbrUsed[a.term] = true;
          }
        });
      }

      if (html !== MDV.escapeHtml(node.nodeValue)) {
        const tpl = document.createElement("template");
        tpl.innerHTML = html;
        node.replaceWith(tpl.content);
      }
    });
  }

  /** 告警块：> [!NOTE] 等，取自 GitHub Alerts 语法。 */
  function applyAlerts(root) {
    const RE = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION|INFO)\]\s*/i;
    root.querySelectorAll("blockquote").forEach((bq) => {
      const first = bq.querySelector("p");
      if (!first) return;
      const m = (first.textContent || "").match(RE);
      if (!m) return;
      const tn = Array.prototype.find.call(first.childNodes, (n) => n.nodeType === 3);
      if (tn) tn.nodeValue = tn.nodeValue.replace(RE, "");
      bq.classList.add("mdv-alert", "mdv-alert-" + m[1].toLowerCase());
      const title = document.createElement("div");
      title.className = "mdv-alert-title";
      title.textContent = m[1].toUpperCase();
      bq.insertBefore(title, bq.firstChild);
    });
  }

  /** 定义列表：Term 段落 + 紧随的 ": 释义" 段落 → dl/dt/dd。 */
  function applyDefList(root) {
    Array.prototype.slice.call(root.querySelectorAll("p")).forEach((p) => {
      if (!/^:\s+/.test(p.textContent || "")) return;
      const prev = p.previousElementSibling;
      if (!prev || prev.tagName !== "P") return;
      const dl = document.createElement("dl");
      const dt = document.createElement("dt");
      dt.innerHTML = prev.innerHTML;
      const dd = document.createElement("dd");
      dd.innerHTML = p.innerHTML.replace(/^:\s+/, "");
      dl.appendChild(dt);
      dl.appendChild(dd);
      prev.replaceWith(dl);
      p.remove();
    });
  }

  function applyHeadingAnchors(root) {
    root.querySelectorAll("h1,h2,h3,h4,h5,h6").forEach((h, i) => {
      if (!h.id) h.id = "mdv-h-" + i;
      if (!h.querySelector("a.mdv-anchor")) {
        const a = document.createElement("a");
        a.className = "mdv-anchor";
        a.href = "#" + h.id;
        a.textContent = "#";
        a.setAttribute("aria-label", "anchor");
        h.appendChild(a);
      }
    });
  }

  function applyCodeBlocks(root, s) {
    root.querySelectorAll("pre > code").forEach((code) => {
      const pre = code.parentElement;
      const lang = (code.className.match(/(?:language|lang)-([^\s]+)/) || [])[1] || "";

      if (s.plugins.mermaid && /^mermaid$/i.test(lang)) {
        const div = document.createElement("div");
        div.className = "mdv-mermaid mdv-ignore";
        div.setAttribute("data-mdv-source", code.textContent);
        div.textContent = code.textContent;
        pre.replaceWith(div);
        return;
      }
      if (s.plugins.highlight && typeof hljs !== "undefined") {
        try {
          hljs.highlightElement(code);
        } catch (e) {
          console.warn("[MDV] highlight failed:", e);
        }
      }
      if (s.plugins.copyButton) {
        pre.classList.add("mdv-has-copy");
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "mdv-copy";
        btn.setAttribute("data-mdv-copy", "");
        // 4.1.3：按钮文字会在「复制 / 已复制 / 失败」之间变化，加 live region 让读屏播报。
        btn.setAttribute("aria-live", "polite");
        btn.textContent = "复制";
        btn.title = "复制代码";
        pre.appendChild(btn);
      }
    });
  }

  function applyExternalLinks(root) {
    root.querySelectorAll("a[href]").forEach((a) => {
      const href = a.getAttribute("href") || "";
      if (/^(https?:)?\/\//i.test(href) || /^mailto:/i.test(href)) {
        a.setAttribute("target", "_blank");
        a.setAttribute("rel", "noopener noreferrer nofollow");
      }
    });
  }

  function applyCheckboxes(root) {
    root.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
      cb.removeAttribute("disabled");
      cb.classList.add("mdv-checkbox");
      // 4.1.2：渲染出的复选框没有关联 <label>，用任务文本补可访问名称。
      if (!cb.getAttribute("aria-label")) {
        const li = cb.closest("li");
        const raw = (li ? li.textContent : cb.parentElement && cb.parentElement.textContent) || "";
        const text = raw.replace(/\s+/g, " ").trim();
        cb.setAttribute("aria-label", text || "任务项");
      }
    });
  }

  function appendFootnotes(root, s, defs) {
    if (!s.plugins.footnote || !defs.footnotes.length) return;
    const sec = document.createElement("section");
    sec.className = "mdv-footnotes mdv-ignore";
    const ol = document.createElement("ol");
    defs.footnotes.forEach((f) => {
      const li = document.createElement("li");
      li.id = "mdv-fn-" + f.id;
      let body = MDV.escapeHtml(f.text);
      if (typeof marked !== "undefined" && typeof marked.parseInline === "function") {
        try {
          body = sanitize(marked.parseInline(f.text));
        } catch (e) {
          /* 保留纯文本 */
        }
      }
      li.innerHTML = body;
      ol.appendChild(li);
    });
    const h = document.createElement("h2");
    h.textContent = "脚注";
    sec.appendChild(document.createElement("hr"));
    sec.appendChild(h);
    sec.appendChild(ol);
    root.appendChild(sec);
  }

  function postProcess(root, s, defs) {
    root.querySelectorAll("[data-mdv-abbr-def],[data-mdv-fn-def]").forEach((el) => el.remove());
    if (s.plugins.alert) applyAlerts(root);
    if (s.plugins.deflist) applyDefList(root);
    applyInline(root, s, defs);
    if (s.plugins.headingAnchor) applyHeadingAnchors(root);
    applyCodeBlocks(root, s);
    if (s.plugins.externalLink) applyExternalLinks(root);
    if (s.plugins.checkbox) applyCheckboxes(root);
    appendFootnotes(root, s, defs);
  }

  /**
   * 把 Markdown 源文本渲染成安全 HTML 字符串。
   * @param {string} source 原始 Markdown
   * @param {object} settings MDV.normalize() 后的配置
   * @returns {string} 可直接写入容器的 HTML
   */
  function renderDocument(source, settings) {
    const s = MDV.normalize(settings);
    if (typeof marked === "undefined") {
      return '<p class="mdv-error">marked 未加载，请检查 lib/marked.min.js</p>';
    }
    const extracted = extractDefinitions(String(source || ""), s);
    const opts = { gfm: !!s.plugins.gfm, breaks: false, pedantic: false };
    const rawHtml = marked.parse(extracted.source, opts);
    const holder = document.createElement("div");
    holder.innerHTML = sanitize(rawHtml);
    postProcess(holder, s, extracted.defs);
    return holder.innerHTML;
  }

  /** Mermaid 必须在节点已挂载后渲染；主题切换时也调用本函数重渲。 */
  function enhanceAfterInsert(container, settings) {
    const s = MDV.normalize(settings);
    if (!s.plugins.mermaid || typeof mermaid === "undefined" || !container) return;
    const nodes = Array.prototype.slice.call(container.querySelectorAll(".mdv-mermaid"));
    if (!nodes.length) return;
    const dark = document.documentElement.getAttribute("data-theme") === "dark";
    try {
      mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: dark ? "dark" : "default" });
      nodes.forEach((n) => {
        n.textContent = n.getAttribute("data-mdv-source") || "";
        n.removeAttribute("data-processed");
      });
      mermaid.run({ nodes: nodes });
    } catch (e) {
      console.warn("[MDV] mermaid render failed:", e);
    }
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) {
      /* file:// 页面常无 clipboard 权限，走兜底 */
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.cssText = "position:fixed;top:-9999px;opacity:0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch (e) {
      return false;
    }
  }

  /**
   * 事件委托：复制按钮、标题锚点。整页只绑两个监听器，
   * 因此 innerHTML 重渲染后交互依然有效（这是替代逐元素绑定丢失的关键）。
   */
  function bindDelegates(container) {
    if (!container || container.dataset.mdvBound) return;
    container.dataset.mdvBound = "1";
    container.addEventListener("click", (e) => {
      const target = e.target;
      if (!target || !target.closest) return;
      const copy = target.closest("[data-mdv-copy]");
      if (copy) {
        e.preventDefault();
        const pre = copy.closest("pre");
        const code = pre && pre.querySelector("code");
        copyText(code ? code.textContent : "").then((ok) => {
          const old = copy.textContent;
          copy.textContent = ok ? "已复制" : "失败";
          setTimeout(() => (copy.textContent = old), 1200);
        });
        return;
      }
      const anchor = target.closest("a.mdv-anchor");
      if (anchor) {
        e.preventDefault();
        const id = (anchor.getAttribute("href") || "").slice(1);
        const h = document.getElementById(id);
        if (h) h.scrollIntoView({ behavior: MDV.scrollBehavior(), block: "start" });
      }
    });
  }

  MDV.renderDocument = renderDocument;
  MDV.enhanceAfterInsert = enhanceAfterInsert;
  MDV.bindDelegates = bindDelegates;
  MDV.copyText = copyText;
})();
