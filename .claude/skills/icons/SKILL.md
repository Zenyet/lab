---
name: icons
description: 本项目所有图标的画法与用法。任何时候要在 UI 里加图标、状态标记、按钮里的小符号、或者看到代码里有 emoji 当图标用，都读这个。
---

# 图标规范

## 铁律：不用 emoji 当图标

emoji 不是图标。它们跨平台渲染不一致（同一个 ⚠️ 在 macOS / Windows / Linux 上是三种画风）、
尺寸和基线不受控、颜色不能继承 `currentColor`、`stroke-width` 无从谈起，
和一套线性图标语言放在一起永远像贴上去的。

本项目的设计语言取自 beautifului.dev，那个站 45 个图标**零 emoji**，全部手绘 inline SVG。
我们照它做。

emoji 只允许出现在一种地方：**用户可见的文案里**（比如提示语「🟢 缓存命中」这种，
如果它是句子的一部分而不是图标位）。图标位一律 SVG。

## 画法

从那个站的真实实现里量出来的，逐条照做：

```tsx
<svg
  width="13" height="13"          // px，不用 Tailwind 的 size-* —— 图标要跟着字号走，
  viewBox="0 0 24 24"             // 永远 24×24 网格，无论最终渲染多大
  fill="none"                     // 线性图标，不填充
  stroke="currentColor"           // 关键：继承文字颜色，不写死颜色
  strokeWidth="2.2"               // 2 / 2.2 / 2.4 / 2.5，13px 上 2.2 最稳
  strokeLinecap="round"           // 圆头
  strokeLinejoin="round"          // 圆角连接
>
  <path d="M6 9l6 6 6-6" />
</svg>
```

要点：

- **`viewBox` 恒为 `0 0 24 24`**，所有路径在 24 网格里画。改尺寸只改 `width`/`height`。
- **`stroke="currentColor"` + `fill="none"`**。图标的颜色由父元素的 `text-*` 决定，
  所以 `text-ink-2` 的一行里图标自动是次要色，`text-red` 的错误行里自动变红。
  绝对不要在 SVG 里写颜色值或 `text-*` class。
- **尺寸跟字号**：正文 13px 配 `13`，次要 12px 配 `12`，密集行 11.5px 配 `11`。
  图标比它旁边的字号大就会显得脏。
- **实心例外**：极少数图标（如「思考中」的星芒）用实心更清楚，
  那就 `fill="currentColor"` 且不设 stroke。整套里这种不超过一两个。
- **不要 `<title>`**。图标是装饰性的，语义由旁边的文字或 `aria-label` 承担；
  纯图标按钮必须自己带 `aria-label`，图标上加 `aria-hidden`。

## 集合怎么组织

单个 `<path>`（或 `<g>`）存进一个 record，按名字取，`<svg>` 外壳只写一次：

```tsx
const Icons: Record<string, React.ReactNode> = {
  think: <path d="M12 2l2.4 7.2L22 12l-7.6 2.8L12 22l-2.4-7.2L2 12l7.6-2.8z" />,
  read: (
    <>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
    </>
  ),
}
```

这样加图标只加一行路径，`<svg>` 的属性不会在各处漂移。

本项目的图标集在 **`electron/renderer/src/components/Icon.tsx`**。
加新图标就往那个 record 里加一条，不要在组件里散写 `<svg>`。

## 引库还是自己画

自己画。理由：

- 我们需要的图标是**十几个**，不是几百个。装 `lucide-react` 之类会为十几个图标
  引入整个包（即使 tree-shake，也多一层依赖和版本维护）。
- 图标库的视觉重量（stroke 宽度、圆角、留白）不一定和这套 13px 密集排版对得上，
  混用两套画风比自己画丑。
- 这是个教学项目，`Icon.tsx` 里一眼能看完的 SVG 路径比一个黑盒依赖更有教学价值。

如果哪天真需要上百个图标，再考虑 `iconoir-react`（那个站在个别地方用了它），
但届时要统一 stroke 宽度和尺寸到本文的规范。

## 自查

写完 UI 后过一遍：

```bash
# 图标位有没有残留 emoji（正文里的不算）
grep -rn '[🔧⚠️✅❌🟢👤🤖📄▸▾●○✓]' electron/renderer/src --include=*.tsx

# 有没有绕过 Icon.tsx 散写的 svg
grep -rn '<svg' electron/renderer/src --include=*.tsx | grep -v 'Icon.tsx'

# 有没有在 SVG 里写死颜色
grep -rn 'stroke="#\|fill="#' electron/renderer/src --include=*.tsx
```

三条都应该是空的（第二条只允许 `Icon.tsx` 出现）。
