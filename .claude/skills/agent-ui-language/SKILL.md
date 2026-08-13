---
name: agent-ui-language
description: Design language and component system for building AI agent desktop apps (Electron/Tauri) — covers dark-first design tokens, typography, native window chrome, and a full pattern library for agent-native UI elements (thinking/reasoning traces, tool-call chips, human-in-the-loop approval cards, streaming answers with citations, task/run rows, diff & records tables, command palette, chat composer). Use this whenever the user is building an agent app, AI copilot desktop client, or any interface where an LLM/agent needs to show its work, ask for approval, stream output, or expose tool calls — even if they just say "做一个 agent 客户端" or "设计一个 AI 助手的界面" without naming these components explicitly.
---

# Agent UI Language

设计语言，服务于"AI 智能体桌面应用"这一类产品：一个运行在 Electron/Tauri 里的客户端，界面主要用来呈现智能体的"思考—行动—结果"过程，而不是传统的表单/仪表盘 CRUD 界面。

设计哲学一句话：**界面是智能体的透明度层**。用户看到的每个组件都在回答一个问题——它在想什么、它要做什么、它做完了什么、它需要我批准什么。这决定了整套语言的取舍：信息密度优先于装饰、状态变化优先于静态色块、单色克制优先于多彩渐变。

---

## 何时使用这个 skill

- 用户要做 agent 桌面客户端、AI copilot 工具、"类 Cursor / 类 Devin / 类 Manus"的产品
- 需要设计：思考态/推理展开、工具调用展示、人工审批卡片、流式回答带引用来源、任务执行状态列表、diff 对比、聊天输入框（带 @ 提及 / 斜杠命令 / 模型选择）
- 用户提到"agent"、"智能体"、"copilot"、"AI 助手界面"、"human-in-the-loop"，即使没有点名具体组件
- 需要 Electron 原生窗口相关设计决策（红绿灯按钮、可拖拽区域、暗色模式、毛玻璃材质）

不适用：普通的 marketing/落地页设计（那用 `frontend-design` skill）、纯数据看板（没有 agent 语境时用常规 dashboard 模式即可）。

---

## 设计原则

**1. 暗色是默认态，不是选项。** Agent 客户端大多数使用场景是长时间挂在后台盯着任务跑，暗色背景降低视觉疲劳，也让状态色（跑动中的黄、完成的绿、失败的红）更容易跳出来。浅色模式作为对等的第二套 token，而不是"反相"出来的将就版本。

**2. 一个克制的强调色，不用渐变堆砌。** 整套界面几乎是灰阶 + 一个品牌强调色（用于焦点态、进行中状态、CTA）。不要用彩虹色区分不同工具/组件类型——用形状、图标、排布区分类别，颜色只用来传递"状态"这一件事：进行中 / 成功 / 失败 / 需要你注意。

**3. 状态先于装饰，动效服务于"正在发生"。** 加载态、流式输出、任务进度这些不是 loading spinner 敷衍了事——它们本身就是内容。像素级 shimmer、逐字流式吐字、进度条上的微妙呼吸感，都是在传达"智能体正在工作"这个核心信息，而不是纯装饰性动画。反过来，静态内容不需要多余动效。

**4. 密度可调，但默认偏紧凑。** Agent 界面经常要在一屏里塞下：侧边导航 + 聊天/工作区 + 上下文/工具面板三栏。默认使用紧凑间距（见下方 spacing token），大留白留给"这是唯一重点内容"的空状态和引导页。

**5. 每个组件都要能表达"正在/已经/需要"三种时态。** 设计任何 agent 组件前先问：这个东西进行中长什么样？完成后长什么样？需要用户介入时长什么样？三态缺一个，这个组件在真实使用中就会显得没做完。

**6. 原生窗口感，不是网页套壳。** Electron 应用要主动利用系统能力（无边框窗口 + 自定义 titlebar、材质模糊、系统级快捷键、可能的菜单栏/托盘常驻），克制使用 web 味很重的模式（比如满屏的 box-shadow 卡片、Bootstrap 风格弹窗）。

---

## Design Tokens

完整 CSS 变量见 `assets/tokens.css`，可直接引入项目。核心概览：

### 颜色

暗色（默认）以近黑但不是纯黑的背景分层，配合一个克制强调色（示例用靛蓝，可按品牌替换，但保持"单一强调色 + 灰阶"的结构不变）：

```
--bg-canvas:      #0B0C0F   /* 最底层背景，窗口边缘 */
--bg-surface:     #131417   /* 面板/卡片背景 */
--bg-surface-2:   #1B1D22   /* 面板内再分层，如消息气泡、hover 态 */
--bg-overlay:     #202329   /* 弹层、下拉、tooltip */
--border-subtle:  #2A2D34   /* 默认分割线 */
--border-strong:  #383B44   /* 强调边框、focus ring 底色 */

--text-primary:   #EDEEF0
--text-secondary: #9A9DA6
--text-tertiary:  #62656E
--text-disabled:  #43454C

--accent:         #6C7BFF   /* 品牌强调色，可替换 */
--accent-muted:   #6C7BFF1A  /* 14% 透明度，用作强调色的浅底 */

--state-running:  #E8B339   /* 进行中 */
--state-success:  #3FBE6B   /* 成功/已完成 */
--state-error:    #E5544D   /* 失败/需要重试 */
--state-attention:#6C7BFF   /* 需要用户输入/审批，复用强调色 */
```

浅色模式对等结构（不是简单反色，背景层级关系保持一致）：
```
--bg-canvas:      #FAFAFA
--bg-surface:     #FFFFFF
--bg-surface-2:   #F2F3F5
--border-subtle:  #E4E5E9
--text-primary:   #17181C
--text-secondary: #6B6E76
```

### 字体

- **界面文字**：系统字体优先（`-apple-system, "SF Pro Text", "Segoe UI", sans-serif`），agent 应用不需要自定义 display 字体来"立人设"，反而系统字体更贴合"这是我电脑上的工具"这种可信感。
- **代码/结构化数据**（工具调用参数、diff、JSON）：等宽字体，如 `"SF Mono", "JetBrains Mono", ui-monospace`。
- **智能体输出正文**：可以比界面文字大 1 级、行高更松（1.6），因为这是用户要精读的内容，其余 UI 文字行高 1.4 即可。
- 字号阶梯偏小：13px 是界面默认基准（不是网页常见的 16px），因为大量信息要在紧凑面板里共存；正文阅读区可以到 15px。

### 圆角、间距、阴影

```
--radius-sm: 6px    /* 芯片、tag、小按钮 */
--radius-md: 10px   /* 卡片、输入框 */
--radius-lg: 14px   /* 大面板、弹层 */
--space unit: 4px 基准，主要挡位 4/8/12/16/24/32

--shadow-sm: 0 1px 2px rgba(0,0,0,.24)
--shadow-md: 0 4px 16px rgba(0,0,0,.32)   /* 弹层/悬浮卡片 */
```

阴影只用在"悬浮于界面之上"的元素（下拉菜单、弹出卡片、拖拽中的元素），常驻面板之间用 1px 边框分隔，不用阴影——阴影意味着"层级"，滥用会让界面显得漂浮不稳。

---

## 组件模式库

以下每个都是一类"agent 原生"组件的设计要点，不是具体某个产品的实现细节，可按项目自由发挥视觉细节，但建议保留状态语义。详细的交互态/布局建议见 `references/components.md`，需要时再读。

| 分类 | 核心问题 | 关键状态 |
|---|---|---|
| 加载/思考态 | 智能体在想什么/在等什么 | 空闲→进行中→完成，含耗时 |
| 流式回答 | 内容如何边生成边可读，来源如何不喧宾夺主 | 生成中→完成→带来源/追问 |
| 审批卡片 | 需要人决策时怎么给出清晰选项而不打断心流 | 待决策→已选择→已执行 |
| 工具调用展示 | 一次对话里发生了什么操作，如何一眼扫过 | 折叠摘要→展开明细 |
| 任务/运行行 | 多步骤任务的整体进度 | 排队→运行中→完成/失败，可嵌套子任务 |
| Diff / 记录表格 | 智能体改了什么数据，人如何快速审阅 | 提议中（可编辑）→已应用 |
| 聊天输入框 | 高信息密度的输入体验（@引用、/命令、模型切换） | 空态→输入中→带附件/来源 |
| 侧边导航 | 工作区/任务列表如何常驻又不抢戏 | 默认→当前项高亮→有未读/运行中角标 |

设计任何新组件时，套用这张表的思路：先定义它在"进行中/完成/需要人"三态下的视觉差异，再决定具体样式。

---

## Electron 原生窗口要点

- **自定义 titlebar + 系统红绿灯**：`titleBarStyle: 'hiddenInset'`（macOS）保留系统交通灯，自绘 titlebar 区域要给左侧留出约 78px 安全距离；`-webkit-app-region: drag` 应用在整条 titlebar，交互元素（按钮、输入框）单独设 `no-drag`。
- **材质/毛玻璃**：macOS 上可用 `vibrancy: 'sidebar'` 或 `'under-window'` 让侧边栏/面板呈现原生毛玻璃质感，配合半透明背景色（不是纯色）会更"像本机应用"而非网页壳。Windows 上对应 Mica/Acrylic，需单独适配，没有则退化为纯色背景。
- **窗口尺寸与状态记忆**：agent 客户端常年开着，记住上次窗口位置/尺寸、支持画中画式小窗（仅显示当前任务状态）是加分项。
- **系统级存在感**：菜单栏图标/托盘展示任务运行状态（小圆点变色：运行中/完成/出错）、原生通知在任务完成或需要审批时唤起，是这类应用区别于网页版的核心价值点，设计时应该规划这条链路而不是当作后期附加功能。
- **快捷键**：命令面板（⌘K）、新建对话（⌘N）、聚焦输入框（⌘L 或 /）是这类产品的标配，注册为原生快捷键而非仅网页内监听，保证窗口非焦点时也能局部唤起。

---

## 使用方式建议

1. 先确认产品形态（单一对话流 / 多任务并行的工作台 / 两者兼有的三栏布局），这决定整体信息架构，比选色更优先。
2. 用 `assets/tokens.css` 里的变量起步，按品牌只换 `--accent`，尽量不动灰阶结构和状态色语义（状态色的语义一致性比好看更重要，用户要靠颜色秒判状态）。
3. 需要某个具体组件的详细交互建议时读 `references/components.md` 对应小节。
4. 涉及页面级视觉表达力（比如营销落地页、空状态插画风格）时，配合 `frontend-design` skill 一起使用；本 skill 专注"系统感"而非"个性表达"。
