# 桌面版架构

Main 进程装配共享 TypeScript Agent 核心，Renderer 用 React 展示对话，两端通过 preload 暴露的 IPC 协议通信。共享核心也由 CLI 使用，取消、完整历史与上下文压缩在共享接口中实现。

## 启动与请求

运行 `pnpm dev:electron`（开发）或 `pnpm preview:electron`（构建后预览）时，会先检查并准备 Electron 可执行文件。Electron 43 改为按需安装，electron-vite 5 直接读取 `path.txt` 不会触发这一步；因此启动脚本显式调用依赖自带的 `install-electron`，避免全新安装后报 `Electron uninstall`。

`main/agent-runtime.ts` 先提供基本聊天与能力状态，首次检索才加载 embedding 和笔记索引，自建 MCP 在后台连接。可选能力失败不阻塞设置与基础界面。

`main/agent-runner.ts` 每轮读取配置、装配项目工具和记忆，再选择内置 Provider 或外部 ACP Provider。模型回调绑定本次会话，避免 token 流跨会话。

每个会话同一时刻只运行一轮；不同会话可并发。取消立即停止向界面推送过期事件，模型请求和摘要请求收到 AbortSignal。已启动且不支持 signal 的工具可能继续完成，但其迟到结果不能覆盖新一轮。

## 历史与上下文

- `src/agent.ts` 同时维护完整 transcript 和用于模型请求的 messages；压缩只替换请求视图。
- `src/memory/context.ts` 每次模型调用前计算估算预算，包含工具定义、调用参数、附件与输出预留。工具结果过长时保留全文并提供 `read_context_result` 分页工具。
- `main/run-recorder.ts` 在用户输入、稳定工具边界、终止状态保存记录，并每 750ms 合并保存正在流出的文本。
- `src/memory/store.ts` 保存带版本、修订号、runId 和状态的会话；写入按会话排队，检查运行归属后原子替换。失败、取消和进程中断均有明确状态。
- `messages` 用于历史展示，`context` 用于下一轮模型请求；摘要不会替换聊天原文。编辑重发优先使用消息 ID，旧记录兼容按用户消息序号定位，同时清除旧上下文。

旧数组格式兼容读取。迁移会保留 `.legacy.bak`，每次覆盖前保留经校验的 `.bak`。损坏会话不会被悄悄当成空历史，恢复方法见 [可靠性交付说明](../docs/product/2026-09-18-reliability.md)。写入队列保护当前 Node 进程中的所有存储实例；不应让两个独立进程同时写同一个会话目录。

## 模型请求与缓存

`main/call-model.ts` 装配 retry → cache → fallback。请求指纹包含服务地址、模型、协议、工具定义与采样参数，认证信息只参与最终哈希，不明文写入缓存键。时间戳、消息 ID 与用量元数据不参与命中。

缓存有效期为 15 分钟，默认仅复用可缓存的纯文本回答。原生联网、明确时效问题、工具调用与带工具观察的请求不复用；写缓存失败不丢弃已经生成的答案。本地命中标记零新增用量。

默认总上下文预算为 16384；已知模型窗口会进一步限制预算。图片和 PDF 使用保守预留，数值是估算，不是服务端精确计数。摘要请求可取消，有 30 秒超时和输入上限；摘要无效时明确失败，不反复调用模型。

## Provider 与权限

内置 Provider 执行本仓库的循环；ACP Provider 只保存协议实际提供的文本、工具与用量，不读取或控制外部 CLI 的内部上下文。

文件工具按项目目录装配，写操作由注册表装饰器执行权限检查。`ask` 模式下的审批拒绝和超时不写入；`readonly` 不提供写入能力。某个会话等待审批不会锁住其他会话。子任务继承经过审批装饰的工具、取消信号和独立预算。

## 验证与打包

`pnpm check` 执行类型检查、全量测试及 Electron 生产构建。模型适配测试通过注入 fetch 检查最终请求载荷，不调用付费服务。原生窗口、真实 Provider 与安装包验证应单独记录。

打包保留主进程、preload、renderer 和 MCP server 入口。MCP server 通过 Electron 的 Node 模式运行，`skills` 与编译后的 server 一同进入 resources。官方文件工具仍需正确的子进程运行环境，连接失败时仅该能力不可用。

## 设计系统

UI 移植自 [beautifului.dev](https://beautifului.dev)。token 值从该站生产环境 CSS 提取（它同样用 Tailwind v4，MIT），取其 `.dark` 作用域那一套——本项目 v1 只做深色。

**两个要点**（`electron/renderer/src/styles.css:1-10`）：

1. **颜色按语义命名**（`page` / `canvas` / `surface` / `inset` / `field`），不是层级编号。各有用途：`page` 是窗口底色，`surface` 是抬起的卡片，`inset` 是凹陷区（代码块），`field` 是输入控件。别拿 `surface` 当边框用。

2. **边界用 hairline ring 而不是 border**——`shadow-card` 的第一层是 `0 0 0 1px var(--line)`，叠上柔和投影。用 `shadow-card` / `shadow-hairline`，而不是 `border border-line`。

**字号层级**：全在 13px 及以下（13 / 12.5 / 12 / 11.5 / 11）。`font-medium` 是默认字重，`font-semibold` 只用于标题。这个「小字号 + 中等字重 + 紧凑间距」的组合是精致感的主体（`styles.css:77-85`）。

**控件高度**：统一 `h-7`（28px），配 `rounded-control`（8px）。

**注意**：该站没有发布可复用的组件或授权许可——本项目只采用了其设计模式和实测的尺度 token，代码全部手写。

## 当前边界

- API Key 仍由 electron-store 明文保存，未在本轮迁移到系统凭据库。
- 工具是否能在执行中途终止取决于其实现；停止不会撤销已产生的文件或外部副作用。
- 知识库仍是顶层 Markdown 的按需索引，递归与刷新属于下一阶段。
- 审批界面仍展示参数，文件 diff 和工具实时开始事件属于下一阶段。
- 缓存文件暂不自动回收；完整历史和附件仍可能较大，会话元信息与附件独立存储属于下一阶段。

## 主要文件

| 位置 | 职责 |
| --- | --- |
| `main/index.ts` | 窗口、应用生命周期、运行时初始化 |
| `main/ipc-handlers.ts` | IPC 校验和接线 |
| `main/agent-runner.ts` | 会话运行、取消、Provider 装配 |
| `main/run-recorder.ts` | 运行检查点与终止状态保存 |
| `main/provider/` | 内置和 ACP 适配 |
| `main/approval.ts` | 权限与审批 |
| `renderer/src/chat-reducer.ts` | 会话事件状态 |
| `renderer/src/hydrate.ts` | 完整历史重建 |
| `shared/channels.ts` | IPC 类型 |
| `../src/memory/` | 会话存储、上下文与事实记忆 |

## Jev 辅助判断

在“设置 → Agent 与工具”自行配置 TypeSafe API Key，核查和记忆筛选分别支持关闭、影子测试、正式启用。默认关闭；正式快速路径需要本机评估文件。所有请求受持久化预算控制，当前限内置 Agent，原 LLM 回退另行计费。见 [配置与验证说明](../docs/product/2026-09-22-jev.md)。
