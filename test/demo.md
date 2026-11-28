# 本地 Markdown 阅读器 · 端到端验证

这份文档用于验证插件在真实浏览器里接管本地 `.md` 渲染的完整链路。

## 一、基础语法

**加粗**、*斜体*、~~删除线~~、`行内代码`，以及自动链接 https://example.com 。

Emoji :fire: :rocket: ，上标 x^2^ ，下标 H~2~O，++插入文本++，==高亮文本==。

## 二、表格

| 功能 | 状态 | 说明 |
| --- | --- | --- |
| 目录大纲 | 已实现 | 自动生成并滚动高亮 |
| 文内搜索 | 已实现 | 高亮与上下跳转 |
| 自动刷新 | 已实现 | 锚点恢复阅读位置 |
| 自定义 CSS | 已实现 | 即时生效 |

## 三、任务列表与告警

- [x] 已完成任务
- [ ] 待完成任务

> [!WARNING]
> 这是告警块，用于验证渲染后处理插件。

## 四、代码与图表

```js
const answer = 42;
console.log(`答案：${answer}`);
```

```mermaid
graph TD;
  A[打开 .md] --> B[注入 content script];
  B --> C[消毒并渲染];
  C --> D[生成目录大纲];
```

## 五、脚注、缩写与定义列表

脚注示例[^note]。

[^note]: 脚注正文含 **加粗** 与 `代码`。

*[HTML]: Hyper Text Markup Language

HTML 是缩写示例。

术语
: 这是定义列表的释义。

外部链接：[GitHub](https://github.com)。

## 六、XSS 防护

<script>window.__MDV_E2E_XSS = true;</script>
<img src=x onerror="window.__MDV_E2E_XSS = true">
