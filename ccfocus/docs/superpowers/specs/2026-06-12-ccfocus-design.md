# ccfocus 设计文档

> 日期:2026-06-12
> 状态:已确认(用户批准的 brainstorming 结论)
> 包名 `ccfocus` 为工作名,发布前可再议

## 一句话定位

Claude Code 的通知路由器:任务完成 / 需要你确认时,用**你终端自己的原生通知**精准提醒你,点击直达对应会话窗口,盯着终端时自动静音。

## 背景与差异化

npm 上已有 6+ 个 Claude Code 通知包(`claude-code-desktop-notify`、`@daik0z/claude-notify`、`claude-notify-sounds` 等),它们的共同形态是「包一层 node-notifier / terminal-notifier 弹个通知」。实测发现这条路线的固有缺陷:

- terminal-notifier 图标丑(灰色终端图标),`-sender` 伪装在新版 macOS 上会无限挂死
- osascript 通知无法点击聚焦
- 通知不分场合,盯着终端时也弹也响

本项目的差异化:**让终端自己发通知**(OSC 777/9/99 协议)。一次解决三个问题:

1. **原生图标**——通知来自 Ghostty/iTerm2 本身,样式即原生
2. **多会话精准直达**——OSC 通知天然归属发出它的窗口,点击聚焦的就是那个会话的窗口;通知标题带项目名(如 `❓ [api-server] 需要确认`),N 个并行会话时一眼定位
3. **聪明静音**——终端聚焦时,支持 OSC 的终端自动不弹;响铃另做前台检测

Ghostty/iTerm2/kitty/WezTerm 都支持终端通知协议,但没有任何同类轮子把它做成 Claude Code 的开箱即用方案。

## 已确认的关键决策

| 决策点 | 结论 |
|---|---|
| 定位 | 认真做开源产品,发布 npm |
| 核心差异化 | 多会话精准直达 + 极致开箱即用 |
| 平台 | macOS 优先,架构预留跨平台接口 |
| 技术栈 | TypeScript + npx(Swift app 路线已评估,见「未来方向」) |
| 架构 | 智能路由 CLI(运行时按会话检测终端,协议路由) |

## 安装与分发

`npx ccfocus init` 负责安装,但 **hook 运行时不依赖 npx**(npx 缓存不稳定、有网络延迟):

- init 时把打包好的单文件 JS(esbuild bundle,零 node_modules)复制到 `~/.ccfocus/hook.js`
- 写入 settings.json 的 hook 命令为 `node ~/.ccfocus/hook.js <event>`,快、稳定、离线可用
- 升级 = 重跑 `npx ccfocus@latest init`,幂等,自动替换旧版本
- init 流程:检测环境(终端、tmux、Node)→ **merge** 写入 settings.json(绝不覆盖已有 hooks;同事件已有他人 hook 时静默共存——非破坏 merge 比交互提示更符合零摩擦安装,实现时确认的决策)→ 发测试通知 → 引导确认通知权限
- 默认写入 `~/.claude/settings.json`(全局);`--project` 写入 `.claude/settings.json`

## 运行时架构

```
Claude Code 事件 (Stop / Notification)
  └→ node ~/.ccfocus/hook.js <event>   (async hook,静默失败)
       ├─ 解析 stdin JSON(message、cwd → 提取项目名进通知标题)
       ├─ TTY 定位器:沿进程树向上找 claude 进程的 TTY 设备(已实测验证)
       ├─ 终端适配层(按继承的 env 检测:TERM_PROGRAM / __CFBundleIdentifier)
       │    ├─ Ghostty / WezTerm  → OSC 777
       │    ├─ kitty              → OSC 99
       │    ├─ iTerm2             → OSC 9
       │    ├─ tmux 内            → passthrough 包装转发(检测 allow-passthrough,
       │    │                       未开启时引导 doctor 提示)
       │    └─ 都不支持           → osascript 兜底通知
       └─ 聪明静音:lsappinfo 检测前台 App;终端在前台时不响铃
            ├─ Stop 事件     → Glass 音
            └─ Notification  → Ping 音
```

适配器统一接口:`detect(env): boolean` + `notify(title, body, ttyDev): void`。新增终端/平台/渠道 = 新增一个 adapter,不动主流程。

## 命令面

| 命令 | 作用 |
|---|---|
| `npx ccfocus init` | 一条命令完成安装;`--project` 装到项目级 |
| `npx ccfocus doctor` | 自检:hooks 是否在位、终端协议支持、TTY 可达性、tmux passthrough、通知权限 |
| `npx ccfocus test` | 手动发一条测试通知(stop 与 input 两种样式) |
| `npx ccfocus uninstall` | 干净移除 hooks 与 `~/.ccfocus` |

## 错误处理

- **铁律:绝不影响 Claude Code**。hook.js 顶层 try/catch,所有路径 exit 0,settings.json 中再以 `|| true` 双保险,hook 标记 `async: true`
- 平时零输出;`CCFOCUS_DEBUG=1` 时写日志到 `~/.ccfocus/debug.log`
- OSC 写入失败(TTY 不可写等)→ 自动降级 osascript 兜底

## 测试策略

- 单元测试:adapter 选择逻辑、OSC 序列生成(含 tmux passthrough 包装)、settings.json merge 逻辑(最高风险点:不得破坏用户已有配置)、消息净化(换行/控制字符剥离)
- 集成测试:伪 TTY 验证写入路径
- `doctor` 兼作手动 smoke test

## 一期不做(YAGNI)

Linux / Windows、手机推送(ntfy/Bark)、菜单栏会话面板、自定义 .app 图标与通知按钮——全部二期,adapter 接口已预留扩展位。

## 未来方向(已评估,暂缓)

**Swift 伴侣 app**:`UNUserNotificationCenter` 可解锁品牌图标、通知操作按钮(配合 `tmux send-keys` 实现「通知上直接点允许」)、通知内回复、按会话分组、时效性通知,并支撑菜单栏面板。代价是 $99/年开发者账号 + 签名公证 + 构建管线复杂化,与 npx 开箱即用体验冲突。结论:作为 v2 的最高优先级 adapter(装了走 app,没装走 OSC),v1 不做。
