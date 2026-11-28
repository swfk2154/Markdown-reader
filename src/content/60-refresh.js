/*
 * 60-refresh.js — 源文件读取（含编码自适应）与自动刷新
 *
 * 【优点来源 / 决策】
 *  - 官方 3.6.33 有"文档自动刷新"（Free），但直接读 DOM 的 <pre> 文本，
 *    中文 Windows 上 GBK 编码的 .md 会乱码。这里改为 fetch 原始字节 +
 *    TextDecoder 解码：默认 UTF-8，检测到替换字符 U+FFFD 时自动回退 GBK，
 *    并把实际使用的编码回传给 UI。对应设置项 charset: auto|utf-8|gbk。
 *  - 吸收 josepedrodiaz/pretty-markdown-navigator 的 live refresh，并补上它
 *    ROADMAP 里列为"待办"的改进：刷新后用「最近的标题锚点」而非像素偏移
 *    恢复位置，文档变短时不会跳位。
 *  - setInterval 只存在于 content script（service worker 会被回收，不能用
 *    常驻定时器，这是 MV3 红线）。
 */
(function () {
  "use strict";

  const MDV = window.MDV;

  function decodeBuffer(buf, charset) {
    const wanted = charset || "auto";
    if (wanted === "gbk") {
      try {
        return { text: new TextDecoder("gbk").decode(buf), charsetUsed: "gbk" };
      } catch (e) {
        /* 浏览器不支持 gbk 标签时回退 utf-8 */
      }
    }
    const utf8 = new TextDecoder("utf-8").decode(buf);
    if (wanted === "auto" && /\uFFFD/.test(utf8)) {
      try {
        const gbk = new TextDecoder("gbk").decode(buf);
        if (gbk && !/\uFFFD/.test(gbk)) return { text: gbk, charsetUsed: "gbk" };
      } catch (e) {
        /* 忽略，保留 utf-8 结果 */
      }
    }
    return { text: utf8, charsetUsed: "utf-8" };
  }

  /**
   * 读取 URL 的原始文本。
   *
   * 【实测修正】file:// 页面上下文里 fetch 任何 file:// URL 都会被 Chrome
   * 拒绝（TypeError: Failed to fetch），即使开了「允许访问文件网址」也一样，
   * 因为该开关只授予扩展自身上下文。因此本地文件统一交给 service worker
   * 代读并解码；在线 URL 仍走页面 fetch（扩展后台无对应 host 权限）。
   * 失败一律返回 null，由调用方回退到页面 <pre> 的文本（不阻断阅读）。
   */
  async function readSource(url, charset) {
    if (/^file:/i.test(url) && MDV.bgRequest) {
      const res = await MDV.bgRequest({ type: MDV.MSG.READ_FILE, url: url, charset: charset });
      if (res && res.ok) {
        return { text: res.text, charsetUsed: res.charsetUsed };
      }
      return null;
    }
    try {
      const resp = await fetch(url, { cache: "no-store", credentials: "omit" });
      if (!resp.ok) return null;
      const buf = await resp.arrayBuffer();
      return decodeBuffer(buf, charset);
    } catch (e) {
      return null;
    }
  }

  /** 记录当前阅读锚点：优先最近标题，其次滚动百分比。 */
  function captureAnchor() {
    const headings = Array.prototype.slice.call(document.querySelectorAll("#mdv-content h1,#mdv-content h2,#mdv-content h3,#mdv-content h4,#mdv-content h5,#mdv-content h6"));
    let nearest = null;
    for (let i = 0; i < headings.length; i++) {
      if (headings[i].getBoundingClientRect().top <= 120) nearest = headings[i];
      else break;
    }
    return {
      id: nearest ? nearest.id : null,
      ratio: window.scrollY / Math.max(1, document.documentElement.scrollHeight - window.innerHeight),
    };
  }

  function restoreAnchor(anchor) {
    if (!anchor) return;
    if (anchor.id) {
      const h = document.getElementById(anchor.id);
      if (h) {
        h.scrollIntoView({ block: "start" });
        return;
      }
    }
    const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    window.scrollTo(0, Math.round(max * (anchor.ratio || 0)));
  }

  /**
   * 启动自动刷新。
   * @param {object} opts { url, charset, interval, onUpdate(text, charsetUsed), onError }
   * @returns {{stop:Function, setInterval:Function}}
   */
  function startRefresh(opts) {
    let timer = null;
    let lastText = null;
    let running = false;
    let intervalMs = Math.max(200, (Number(opts.interval) || 1) * 1000);

    const tick = async () => {
      if (running) return;
      running = true;
      try {
        const res = await readSource(opts.url, opts.charset);
        if (res && res.text !== lastText) {
          lastText = res.text;
          const anchor = captureAnchor();
          await opts.onUpdate(res.text, res.charsetUsed);
          restoreAnchor(anchor);
        }
      } catch (e) {
        if (opts.onError) opts.onError(e);
      } finally {
        running = false;
      }
    };

    const start = () => {
      stop();
      timer = setInterval(tick, intervalMs);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };

    if (lastText === null && opts.initialText != null) lastText = opts.initialText;
    start();
    return {
      stop: stop,
      setInterval: (sec) => {
        intervalMs = Math.max(200, (Number(sec) || 1) * 1000);
        start();
      },
      resetBaseline: (text) => (lastText = text),
    };
  }

  MDV.readSource = readSource;
  MDV.decodeBuffer = decodeBuffer;
  MDV.startRefresh = startRefresh;
})();
