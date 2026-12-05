# MDV — 本地 Markdown 阅读器

[English](README.md) · **简体中文**

[![最新版本](https://img.shields.io/github/v/release/swfk2154/Markdown-reader?label=release)](https://github.com/swfk2154/Markdown-reader/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/manifest-v3-informational.svg)](manifest.json)
[![无网络请求](https://img.shields.io/badge/network-none-brightgreen.svg)](#隐私)

一个**纯本地**的 Chrome / Edge Markdown 阅读器扩展。把 `file://` 本地文件和任意在线 `.md` 链接渲染成
GitHub 风格的阅读视图：目录大纲、文件夹树、文内搜索、自动刷新、代码高亮、Mermaid 一应俱全。
**零构建、无后端、无账号、无遥测**，所有依赖都打包在本地，运行时完全离线，不上传文档的任何一个字节。

---

## 功能一览

| | |
|---|---|
| **你现有的文件直接读** | `.md .markdown .mdx .mkd .mdown .mdc`（大小写不敏感、带 query 的链接也认）＋ 本地 `.txt`，`file://` 与 `http(s)://` 都支持 |
| **不抢真实网页** | 只有确认是纯文本页（body 是单个 `<pre>`）才接管；只是 URL 以 `.md` 结尾的 Web 应用不会被误伤 |
| **跟着滚动的目录** | 自动生成大纲、滚动高亮当前章节、点击跳转、层级上限可配 |
| **文件夹浏览** | 当前文档的同级文件列表；侧栏可通过 File System Access API 打开完整文件夹树 |
| **文内搜索** | 命中计数、上一条 / 下一条、全部高亮，大小写不敏感 |
| **自动刷新** | 监听正在编辑的文件，约 1 秒内重渲染，且滚动位置不跳 |
| **编码自适应** | 默认 UTF-8，GBK 老文件自动回退解码，不再乱码 |
| **大文件保护** | 超过阈值先按纯文本展示，可手动「仍要渲染」，避免卡死浏览器 |
| **16 个真实插件开关** | GFM、emoji、上下标、插入、高亮、脚注、缩写、定义列表、告警块、标题锚点、复制按钮、语法高亮、Mermaid、大纲、外链安全化、任务复选框 |
| **外观可调** | 明 / 暗 / 跟随系统、5 套强调色、内容宽度、字体、字号、代码换行、宽表格、自定义 CSS |
| **配置导入导出** | JSON 导出 / 导入，一键恢复默认 |
| **中英双语界面** | 简体中文 / English，运行时切换 |

---

## 截图

| 阅读视图 | 深色主题 |
|---|---|
| ![阅读视图](docs/screenshots/reader-light.png) | ![深色主题](docs/screenshots/reader-dark.png) |

| 快捷面板 | 设置页 |
|---|---|
| ![快捷面板](docs/screenshots/quick-panel.png) | ![设置页](docs/screenshots/settings.png) |

---

## 安装

### 方式一：下载发行包（推荐）

1. 到 [最新发行版](https://github.com/swfk2154/Markdown-reader/releases/latest) 下载
   `markdown-reader-1.1.0.zip` 并解压，解压后目录里应当直接能看到 `manifest.json`。
2. 打开 `chrome://extensions`（Edge 为 `edge://extensions`），右上角开启**开发者模式**。
3. 点**加载已解压的扩展程序**，选择解压出来的目录。
4. 进入扩展的**详细信息**，打开**允许访问文件网址 / 允许访问文件 URL**。
   不开这一项本地 `.md` 照样能渲染，但拿不到同级文件列表。
5. 可选：在 `chrome://extensions/shortcuts` 里改快捷键。

### 方式二：克隆源码加载

```bash
git clone https://github.com/swfk2154/Markdown-reader.git
```

同样用「加载已解压的扩展程序」选中仓库目录即可。没有构建步骤——源码就是运行代码，
改完在扩展页点**重新加载**就生效。

> 需要 Chrome 114+（Manifest V3 + Side Panel API）。Firefox 不支持，它没有 `side_panel`。
> 若已装其它 Markdown 扩展，请先停用：两个都匹配 `file://*.md` 会互相抢页面。

---

## 使用

| 操作 | 方式 |
|---|---|
| 打开文档 | 浏览器里直接打开 `.md` 文件，或访问在线 Markdown 链接 |
| 切换内容居中 | `Alt+Shift+C` |
| 切换明暗主题 | `Alt+Shift+T` |
| 切换自动刷新 | `Alt+Shift+R` |
| 切换页面内侧栏 | `Alt+Shift+B` |
| 打开文件夹 / 大纲 / 搜索侧栏 | 工具栏图标 → **打开文件侧栏**（MV3 的 `commands` 上限 4 个，所以侧栏不占快捷键） |
| 快捷设置 | 工具栏图标 → 面板内**外观 / 阅读 / 插件 / 信息**四个页签 |
| 完整设置 | 面板右上角**完整设置页** |

侧栏有三个视图：**文件**（文件夹树 + 已保存的文件夹）、**大纲**、**搜索**。
文件夹可跨重启记住；重启后 Chrome 会要求重新授权一次，这是浏览器的安全规则，
扩展无法自行保留权限。

---

## 隐私

| 权限 | 用途 |
|---|---|
| `storage` | 在本机保存设置与界面偏好 |
| `sidePanel` | 渲染文件夹 / 大纲 / 搜索侧栏 |
| `webNavigation` | 检测 `.md` 链接加载完成，修复被弄脏的文件路径 |
| `host_permissions: file:///*` | 读取本地 Markdown、列出同级文件 |

- 无统计、无崩溃上报、无远程配置、无更新检查。
- 无账号、无登录、无订阅、无付费墙。
- 唯一的网络请求指向文档自身 URL（用于刷新与编码识别）。
- 全部解析在页面内完成，不上传任何内容。
- 设置存在 `chrome.storage.local`，文件夹句柄存在 IndexedDB；卸载即清空。

---

## 工程结构

零构建是刻意的设计：发布出去的代码就是源码。

```
manifest.json                 # MV3 清单
icons/                        # 16 / 48 / 128 PNG
lib/                          # 本地 vendored 依赖（无 CDN、无网络）
  marked.min.js               # Markdown 解析
  purify.min.js               # DOMPurify 消毒
  highlight.min.js            # 代码高亮
  mermaid.min.js              # 图表
  github-markdown.css         # GitHub 排版
  hljs-themes.css
src/
  content/                    # content script，按数字顺序加载的 IIFE
    00-core.js                # 命名空间、默认配置、存储、i18n、插件清单
    10-render.js              # 渲染内核、插件管线、消毒、事件委托
    20-toc.js                 # 大纲 + 滚动高亮
    30-search.js              # 文内搜索
    40-tree.js                # 同级文件发现、目录页美化
    50-appearance.js          # 主题、排版、自定义 CSS
    60-refresh.js             # 编码识别、自动刷新
    70-main.js                # 编排入口
  background/service-worker.js
  shared/idb.js               # 文件夹句柄持久化
  options/                    # 完整设置页
  popup/                      # 工具栏快捷面板
  sidepanel/                  # 原生侧栏
  viewer/                     # 从文件夹树打开文件时的阅读页
tools/
  verify.mjs                  # 静态自检（manifest 引用 / JS 语法 / 图标 / MV3 红线 / 代码块色值一致性）
  pack.py                     # 校验后产出干净的发布包
  test-codetheme.mjs         # 真渲染回归：代码块主题 4 种组合（需 Chrome）
  make_icons.py               # 重新生成图标
docs/screenshots/
```

设计取舍：

- **content script 用经典 IIFE**：MV3 的 content script 不支持 ES 模块，加载顺序在
  `manifest.json` 里固定，共用一个 `window.MDV` 命名空间。
- **设置靠 `chrome.storage.onChanged` 广播**，不经 service worker 转发——少一跳，少一个故障点。
- **文件夹句柄存在 IndexedDB**：`FileSystemHandle` 无法被 `chrome.storage` 序列化。
- **阅读页复用 `10-render.js`**，两条入口路径的解析逻辑不会分叉。

### 自检

```bash
node tools/verify.mjs         # manifest / 引用 / JS 语法 / 图标 / MV3 红线 / 色值一致性
python tools/pack.py          # 复跑 verify.mjs，通过后产出 dist/MDV 与 zip
node tools/test-codetheme.mjs # 可选：真渲染检查，需要 Chrome
```

`verify.mjs` 当前覆盖 87 个文件、19 个脚本。`pack.py` 只要有一项校验失败就拒绝出包，
坏包不会被误发布。

代码块主题在 `src/shared/tokens.css` 里保留了 highlight.js 调色板的第二份副本（页面主题与代码主题不一致时
必须用更高特异度覆盖）。`verify.mjs` 会逐值比对这两份副本，vendored 的 `hljs-themes.css` 升级后不会静默漂移。
`tools/test-codetheme.mjs` 会用 headless Chrome 真实加载扩展，断言「页面浅/深 × 代码浅/深」四种组合的计算样式。

---

## 已知限制

- **只读**：这是查看器，不是编辑器。任务列表的勾选只改视觉状态，绝不写回磁盘。
- **不渲染数学公式**：没有内置 KaTeX，公式按普通文本显示。
- **从文件夹树打开的文件没有绝对路径**：File System Access API 不暴露绝对路径，
  因此这类文件走扩展页渲染，而不是 `file://` 地址。
- **`mermaid.min.js` 约 3.3 MB**，是唯一的重量级依赖。不画图就从 `manifest.json` 里删掉这一行，
  并在设置里关闭 Mermaid 插件，其余功能不受影响。
- **只支持 Chrome / Edge**，不提供 Firefox 版本。

## 许可

[MIT](LICENSE) © 2026 swfk2154
