/*
 * 20-toc.js — 目录大纲生成、折叠、滚动高亮
 *
 * 【决策】大纲直接由渲染后 DOM 的 h1~h6 生成，不依赖 marked 生成 id，
 * 因此与 10-render.js 的 headingAnchor 插件互不冲突：id 一定存在，
 * 插件只控制可见的 "#" 锚点链接。
 * 滚动高亮用 scroll 事件 + throttle，不用 IntersectionObserver——后者在
 * 长文档快速滚动时容易漏掉中间标题，scroll 顶部锚定判定更稳定。
 */
(function () {
  "use strict";

  const MDV = window.MDV;

  /**
   * @param {HTMLElement} content 正文容器
   * @param {HTMLElement} tocEl 大纲容器
   * @param {object} settings 配置
   * @returns {{items:Array, refresh:Function, destroy:Function}|null}
   */
  function buildToc(content, tocEl, settings) {
    if (!content || !tocEl) return null;
    const s = settings || MDV.DEFAULTS;
    const headings = Array.prototype.slice.call(content.querySelectorAll("h1,h2,h3,h4,h5,h6"));
    if (!s.plugins.toc || !headings.length) {
      tocEl.innerHTML = "";
      return null;
    }

    const items = headings.map((h, i) => {
      if (!h.id) h.id = "mdv-h-" + i;
      return {
        id: h.id,
        level: Number(h.tagName.charAt(1)),
        text: (h.textContent || "").replace(/#$/, "").trim() || "(无标题)",
        el: h,
      };
    });

    // 只生成到 maxOutlineLevel 的层级；更深的标题不进大纲，但正文仍保留。
    const visible = items.filter((it) => it.level <= s.maxOutlineLevel);
    const list = document.createElement("ul");
    list.className = "mdv-toc-list";
    const nodeById = {};

    visible.forEach((it) => {
      const li = document.createElement("li");
      li.className = "mdv-toc-item mdv-toc-lv" + it.level;
      const a = document.createElement("a");
      a.href = "#" + it.id;
      // 文本包一层 span：链接是 flex 容器，text-overflow 只能落在内层块上才生效。
      const label = document.createElement("span");
      label.textContent = it.text;
      a.appendChild(label);
      a.title = it.text;
      a.addEventListener("click", (e) => {
        e.preventDefault();
        it.el.scrollIntoView({ behavior: MDV.scrollBehavior(), block: "start" });
        history.replaceState(null, "", "#" + it.id);
      });
      li.appendChild(a);

      if (s.outlineExpandable && it.level > 1) {
        li.classList.add("mdv-toc-collapsible");
      }
      list.appendChild(li);
      nodeById[it.id] = li;
    });

    tocEl.innerHTML = "";
    tocEl.appendChild(list);

    const onScroll = MDV.throttle(() => {
      const top = window.scrollY + 90;
      let current = visible[0];
      for (let i = 0; i < visible.length; i++) {
        if (visible[i].el.getBoundingClientRect().top + window.scrollY <= top) current = visible[i];
        else break;
      }
      // 当前章节不只靠 class 表达：同步写 aria-current，读屏才能播报「当前位置」。
      Object.keys(nodeById).forEach((id) => {
        const li = nodeById[id];
        li.classList.remove("mdv-toc-active");
        const a = li.firstElementChild;
        if (a) a.removeAttribute("aria-current");
      });
      if (current && nodeById[current.id]) {
        const li = nodeById[current.id];
        li.classList.add("mdv-toc-active");
        const a = li.firstElementChild;
        if (a) a.setAttribute("aria-current", "location");
      }
    }, 120);

    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();

    return {
      items: items.map((it) => ({ id: it.id, level: it.level, text: it.text })),
      scrollTo: (id) => {
        const h = document.getElementById(id);
        if (h) h.scrollIntoView({ behavior: MDV.scrollBehavior(), block: "start" });
      },
      refresh: onScroll,
      destroy: () => window.removeEventListener("scroll", onScroll),
    };
  }

  MDV.buildToc = buildToc;
})();
