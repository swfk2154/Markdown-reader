/*
 * 30-search.js — 文内搜索（高亮 / 计数 / 上一条下一条 / 清除）
 *
 * 【决策】只遍历文本节点并用 <mark class="mdv-hit"> 包裹，跳过 pre/code/svg
 * 与已高亮节点，避免破坏 DOM 结构或重复包裹。清除时把 mark 还原成文本节点
 * 再 normalize() 合并，保证文档可反复搜索。
 * 不做跨文本节点匹配（命中率略低，但绝不会切坏标签）。
 */
(function () {
  "use strict";

  const MDV = window.MDV;

  let hits = [];
  let cursor = -1;

  function clearSearch(container) {
    if (!container) return 0;
    container.querySelectorAll("mark.mdv-hit").forEach((m) => {
      const tn = document.createTextNode(m.textContent || "");
      m.replaceWith(tn);
    });
    // 合并被拆开的相邻文本节点，恢复原文结构。
    container.querySelectorAll("h1,h2,h3,h4,h5,h6,p,li,td,th,dd,dt,span,a,strong,em,blockquote").forEach((el) => {
      el.normalize();
    });
    hits = [];
    cursor = -1;
    return 0;
  }

  function collect(container) {
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
        const p = node.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        if (p.closest("pre, code, script, style, svg, .mdv-ignore, mark.mdv-hit")) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const list = [];
    while (walker.nextNode()) list.push(walker.currentNode);
    return list;
  }

  /**
   * @returns {number} 命中数
   */
  function searchIn(container, query) {
    clearSearch(container);
    const q = String(query || "").trim();
    if (!q || !container) return 0;
    const lower = q.toLowerCase();

    collect(container).forEach((node) => {
      const text = node.nodeValue;
      const idx = text.toLowerCase().indexOf(lower);
      if (idx < 0) return;
      const frag = document.createDocumentFragment();
      let from = 0;
      let pos = idx;
      while (pos >= 0) {
        if (pos > from) frag.appendChild(document.createTextNode(text.slice(from, pos)));
        const mark = document.createElement("mark");
        mark.className = "mdv-hit";
        mark.textContent = text.slice(pos, pos + q.length);
        frag.appendChild(mark);
        hits.push(mark);
        from = pos + q.length;
        pos = text.toLowerCase().indexOf(lower, from);
      }
      if (from < text.length) frag.appendChild(document.createTextNode(text.slice(from)));
      node.replaceWith(frag);
    });

    cursor = hits.length ? 0 : -1;
    if (hits.length) markActive();
    return hits.length;
  }

  function markActive() {
    hits.forEach((m, i) => m.classList.toggle("mdv-hit-active", i === cursor));
    if (cursor >= 0 && hits[cursor]) {
      // 目标已在视口内时不做平滑滚动：连续按 Enter 时那 400ms 是纯等待。
      const r = hits[cursor].getBoundingClientRect();
      const inView = r.top >= 80 && r.bottom <= window.innerHeight - 40; // 80 = 工具栏 58 + 余量
      hits[cursor].scrollIntoView({ behavior: inView ? "auto" : MDV.scrollBehavior(), block: "center" });
    }
  }

  function searchNext(dir) {
    if (!hits.length) return { total: 0, index: -1 };
    cursor = (cursor + (dir < 0 ? -1 : 1) + hits.length) % hits.length;
    markActive();
    return { total: hits.length, index: cursor + 1 };
  }

  MDV.searchIn = searchIn;
  MDV.searchNext = searchNext;
  MDV.clearSearch = clearSearch;
})();
