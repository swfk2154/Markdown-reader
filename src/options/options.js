/*
 * src/options/options.js — 设置页逻辑
 *
 * 【决策】所有控件用 data-key 声明式绑定，新增设置项只改 options.html，
 * 这里零改动即可生效；插件开关则由 MDV.PLUGIN_META 动态生成，保证
 * 「设置项」与「渲染管线实际支持的插件」永远一一对应，不会出现假开关。
 */
(function () {
  "use strict";

  const MDV = window.MDV;
  const $ = (id) => document.getElementById(id);
  let settings = null;

  function status(text, ok) {
    const el = $("op-status");
    el.textContent = text;
    // 失败态用语义色令牌，不写裸色值
    el.style.color = ok === false ? "var(--op-danger)" : "";
  }

  // 「启用自定义 CSS」开关与它控制的 textarea 的 disabled 联动。
  // 弹窗（popup.html）里没有 #op-custom-css（fillForm 会给它生成 op-field-customCSS），
  // 所以这里必须判空——options.js 被两个页面共用。
  function syncCustomCSSDisabled() {
    const toggle = document.querySelector('[data-key="enableCustomCSS"]');
    const area = $("op-custom-css");
    if (toggle && area) area.disabled = !toggle.checked;
  }

  function applyTheme(s) {
    const dark = s.theme === "dark" ||
      (s.theme === "auto" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
    document.documentElement.setAttribute("data-mdv-palette", s.palette || "moss");
    // 同步写 localStorage 首帧镜像：<head> 里的 boot-theme.js 下次打开页面时就能
    // 同步读回，避免深色主题用户在弹窗 / 设置页首帧看到浅色闪白。
    // popup 复用本文件，boot-theme.js 在 head 里先执行，MDV.mirrorBoot 已存在；
    // 判空是为了兼容没引入 boot-theme.js 的页面。
    if (MDV.mirrorBoot) MDV.mirrorBoot(s);
    if (MDV.setUiLang) MDV.setUiLang(s.language);
  }

  function renderPlugins() {
    const box = $("op-plugins");
    const groups = {};
    MDV.PLUGIN_META.forEach((p) => {
      (groups[p.group] = groups[p.group] || []).push(p);
    });
    box.innerHTML = Object.keys(groups)
      .map((g) => {
        const list = groups[g]
          .map((p) => {
            const checked = settings.plugins[p.key] ? " checked" : "";
            return '<label><input type="checkbox" id="op-plugin-' + p.key + '" name="plugins.' + p.key + '" data-plugin="' + p.key + '"' + checked + "><span>" + MDV.escapeHtml(p.label) + "</span></label>";
          })
          .join("");
        return '<div class="op-plugin-group"><h3>' + MDV.escapeHtml(g) + '</h3><div class="op-plugin-list">' + list + "</div></div>";
      })
      .join("");

    box.querySelectorAll("[data-plugin]").forEach((cb) => {
      cb.addEventListener("change", async () => {
        settings = await MDV.saveSettings({ plugins: { [cb.getAttribute("data-plugin")]: cb.checked } });
        applyTheme(settings);
        status("已保存 · 插件设置已对已打开的页面即时生效");
      });
    });
  }

  function fillForm(s) {
    document.querySelectorAll("[data-key]").forEach((el) => {
      const key = el.getAttribute("data-key");
      if (!el.id) el.id = "op-field-" + key + (el.type === "radio" ? "-" + el.value : "");
      el.name = key;
      const val = s[key];
      if (el.type === "checkbox") el.checked = !!val;
      else if (el.type === "radio") el.checked = el.value === val;
      else el.value = val == null ? "" : val;
    });
    document.querySelectorAll("[data-val]").forEach((em) => {
      em.textContent = s[em.getAttribute("data-val")];
    });
    document.querySelectorAll('input[type="range"]').forEach((r) => {
      const em = document.querySelector('[data-val="' + r.getAttribute("data-key") + '"]');
      r.addEventListener("input", () => { if (em) em.textContent = r.value; });
    });
    // 导入配置 / 恢复默认后，textarea 的 disabled 必须跟着开关走
    syncCustomCSSDisabled();
  }

  async function bindFields() {
    document.querySelectorAll("[data-key]").forEach((el) => {
      const key = el.getAttribute("data-key");
      const handler = async () => {
        let value;
        if (el.type === "checkbox") value = el.checked;
        else if (el.type === "number" || el.type === "range") value = Number(el.value);
        else value = el.value;
        settings = await MDV.saveSettings({ [key]: value });
        applyTheme(settings);
        const em = document.querySelector('[data-val="' + key + '"]');
        if (em) em.textContent = value;
        status("已保存");
      };
      const evt = el.tagName === "TEXTAREA" || el.type === "range" ? "input" : "change";
      el.addEventListener(evt, MDV.debounce(handler, el.tagName === "TEXTAREA" ? 400 : 80));
      // O9：开关归位后，textarea 的可用状态由它实时决定
      if (key === "enableCustomCSS") el.addEventListener("change", syncCustomCSSDisabled);
    });
  }

  $("op-reset").addEventListener("click", async () => {
    settings = MDV.normalize(null);
    await chrome.storage.local.set({ [MDV.STORAGE_KEY]: MDV.DEFAULTS });
    fillForm(settings);
    renderPlugins();
    applyTheme(settings);
    status("已恢复默认设置");
  });

  $("op-export").addEventListener("click", async () => {
    const s = await MDV.getSettings();
    const blob = new Blob([JSON.stringify(s, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "mdv-settings.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    status("配置已导出");
  });

  $("op-import").addEventListener("click", () => $("op-file").click());
  $("op-file").addEventListener("change", (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(reader.result);
        settings = MDV.normalize(parsed);
        await chrome.storage.local.set({ [MDV.STORAGE_KEY]: settings });
        fillForm(settings);
        renderPlugins();
        applyTheme(settings);
        status("配置已导入");
      } catch (err) {
        status("导入失败：不是有效的配置 JSON", false);
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  });

  (async function init() {
    MDV.hydrateIcons(document);
    settings = await MDV.getSettings();
    applyTheme(settings);
    fillForm(settings);
    renderPlugins();
    await bindFields();
    MDV.onSettingsChange((s) => {
      settings = s;
      applyTheme(s);
    });
  })();
})();
