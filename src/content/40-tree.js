/*
 * 40-tree.js — 同目录文件发现 + file:// 目录页美化
 *
 * 【重要修正（实测）】
 *  - Chrome 禁止在 file:// 文档页的上下文里 fetch 任何 file:// URL，即使扩展
 *    详情页已开启「允许访问文件网址」也一样（该开关只放开扩展自身上下文）。
 *    所以目录读取统一走 chrome.runtime.sendMessage → service worker 代读。
 *  - Chrome 自带目录列表页的链接不是 <a href>，而是脚本里的
 *      addRow("显示名","%E7%AC%94%E8%AE%B0.md",0,size,...)
 *    逐行调用，DOMParser 解析不到任何 <a>。必须单独解析 addRow。
 *  - 目录页本身由 Chrome 执行完脚本后 DOM 里已有真实的 <a href>，
 *    因此 tryBuildDirView() 优先直接读当前 DOM，最可靠。
 */
(function () {
  "use strict";

  const MDV = window.MDV;
  const MD_EXT = /\.(md|markdown|mdx|mkd|mdown|mdc)$/i;

  /** 反转义 addRow 字符串参数里的 \" \\ \n 等序列。 */
  function unescapeJs(s) {
    return String(s).replace(/\\(["'\\nrt])/g, function (_, c) {
      if (c === "n") return "\n";
      if (c === "r") return "\r";
      if (c === "t") return "\t";
      return c;
    });
  }

  /** 解析普通 HTML 目录索引页（<a href>）里的链接。 */
  function parseDirectoryLinks(html, baseUrl) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const out = [];
    const seen = {};
    doc.querySelectorAll("a[href]").forEach((a) => {
      const href = a.getAttribute("href") || "";
      if (!href || href === "../" || href === "./" || href.charAt(0) === "#") return;
      if (/^(javascript|data|mailto):/i.test(href)) return;
      let abs;
      try {
        abs = new URL(href, baseUrl).href;
      } catch (e) {
        return;
      }
      if (seen[abs]) return;
      seen[abs] = true;
      const isDir = /\/$/.test(href) || /\/$/.test(new URL(href, baseUrl).pathname);
      const name = (a.textContent || "").trim() ||
        decodeURIComponent(new URL(href, baseUrl).pathname.split("/").filter(Boolean).pop() || "");
      out.push({ name: name, href: abs, isDir: isDir, isMd: MD_EXT.test(name) });
    });
    return out;
  }

  /**
   * 解析 Chrome file:// 目录页：链接由 addRow(name, url, isdir, ...) 生成。
   * 第一个参数是显示名（中文已解码），第二个是 percent-encoded 相对路径。
   */
  function parseChromeDirListing(html, baseUrl) {
    const out = [];
    const re = /addRow\(\s*"((?:[^"\\]|\\.)*)"\s*,\s*"((?:[^"\\]|\\.)*)"\s*,\s*([01])\s*[,)]/g;
    let m;
    while ((m = re.exec(html)) !== null) {
      const name = unescapeJs(m[1]);
      const href = unescapeJs(m[2]);
      if (!href || href === "../" || /^(javascript|data|mailto):/i.test(href)) continue;
      let abs;
      try {
        abs = new URL(href, baseUrl).href;
      } catch (e) {
        continue;
      }
      out.push({ name: name, href: abs, isDir: m[3] !== "0", isMd: MD_EXT.test(name) });
    }
    return out;
  }

  /** 让扩展后台代读目录 HTML；后台不可用时回退到页面内 fetch（扩展页上下文可用）。 */
  async function readDirHtml(dirUrl) {
    if (MDV.bgRequest) {
      const res = await MDV.bgRequest({ type: MDV.MSG.READ_DIR, url: dirUrl });
      if (res && res.ok && typeof res.html === "string" && res.html.length) return res.html;
    }
    try {
      const resp = await fetch(dirUrl, { cache: "no-store", credentials: "omit" });
      return await resp.text();
    } catch (e) {
      return "";
    }
  }

  /** 合并两套解析结果并按绝对 URL 去重。 */
  function collectLinks(html, baseUrl) {
    const all = parseDirectoryLinks(html, baseUrl).concat(parseChromeDirListing(html, baseUrl));
    const seen = {};
    return all.filter((x) => {
      if (!x || !x.href || seen[x.href]) return false;
      seen[x.href] = true;
      return true;
    });
  }

  /** 读取当前文档所在目录，返回同目录 Markdown 文件列表。 */
  async function discoverSiblings() {
    if (location.protocol !== "file:") return [];
    let dirUrl;
    try {
      dirUrl = new URL(".", location.href).href;
    } catch (e) {
      return [];
    }
    const html = await readDirHtml(dirUrl);
    if (!html) return [];
    // 当前 URL 常被标题锚点改写（#mdv-h-N），比较时要剥掉 hash/query。
    const selfHref = location.href.split(/[?#]/)[0];
    return collectLinks(html, dirUrl).filter(
      (x) => !x.isDir && x.isMd && x.href.split(/[?#]/)[0] !== selfHref
    );
  }

  /** 判断当前页是否为 Chrome 生成的 file:// 目录列表。 */
  function isDirectoryListing() {
    if (location.protocol !== "file:") return false;
    if (!/\/$/.test(location.pathname)) return false;
    if (document.getElementById("mdv-root") || document.getElementById("mdv-dirview")) return false;
    const body = document.body;
    if (!body) return false;
    // Chrome 目录页特征：上级目录链接 + 由脚本生成的表格行。
    if (document.getElementById("parentDirLink") || document.getElementById("parentDirLinkBox")) return true;
    if (body.querySelector("article, main, nav, header, section")) return false;
    return body.querySelectorAll("a[href]").length > 0;
  }

  /** 把原生目录列表重排成主题化卡片视图。 */
  async function tryBuildDirView() {
    if (!isDirectoryListing()) return false;
    // 目录页脚本已执行完，DOM 里的 <a href> 是最完整、最可靠的来源。
    let links = parseDirectoryLinks(document.documentElement.outerHTML, location.href);
    if (!links.length) {
      const html = await readDirHtml(location.href);
      links = collectLinks(html, location.href);
    }

    const title = decodeURIComponent(location.pathname) || location.href;
    const parent = new URL("..", location.href).href;
    const settings = await MDV.getSettings();
    const lang = settings.language;

    const root = document.createElement("div");
    root.id = "mdv-dirview";
    const head = document.createElement("header");
    head.className = "mdv-dirview-head";
    head.innerHTML =
      '<a class="mdv-dirview-up" href="' + MDV.escapeHtml(parent) + '">↑ ' + MDV.t("parent", lang) + "</a>" +
      "<h1>" + MDV.escapeHtml(title) + "</h1>";
    root.appendChild(head);

    const grid = document.createElement("div");
    grid.className = "mdv-dirview-grid";
    const sorted = links.slice().sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name, "zh-CN");
    });
    sorted.forEach((item) => {
      if (item.name === "../" || item.href === parent) return;
      const a = document.createElement("a");
      a.className = "mdv-dirview-item" + (item.isMd ? " mdv-dirview-md" : "");
      a.href = item.href;
      a.innerHTML =
        '<span class="mdv-dirview-icon">' + MDV.icon(item.isDir ? "folder" : "file") + "</span>" +
        '<span class="mdv-dirview-name">' + MDV.escapeHtml(item.name) + "</span>";
      grid.appendChild(a);
    });
    if (!sorted.length) {
      const empty = document.createElement("p");
      empty.className = "mdv-dirview-empty";
      empty.textContent = MDV.t("emptyDir", lang);
      grid.appendChild(empty);
    }
    root.appendChild(grid);

    document.body.innerHTML = "";
    document.body.appendChild(root);
    if (MDV.applyAppearance) MDV.applyAppearance(settings);
    return true;
  }

  MDV.discoverSiblings = discoverSiblings;
  MDV.tryBuildDirView = tryBuildDirView;
  MDV.isDirectoryListing = isDirectoryListing;
  MDV.parseChromeDirListing = parseChromeDirListing;
})();
