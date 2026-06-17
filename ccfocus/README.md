# ccfocus

Claude Code 通知路由器 —— 任务完成 / 需要你确认时,用**终端原生通知**精准提醒:

- 🎯 **多会话精准直达**:通知带项目名,点击直达发出通知的那个终端窗口
- 🪟 **原生图标**:通知来自你的终端(Ghostty/iTerm2/kitty/WezTerm),不是丑陋的第三方图标
- 🤫 **聪明静音**:盯着终端时不弹不响,切走了才提醒
- 🚀 **零运行时依赖**:hook 由 node 直接执行本地单文件,无 npx 网络延迟

## 安装

```bash
npx ccfocus init
```

完成。已打开的 Claude Code 会话执行 `/hooks` 或重启即可生效。

## 命令

| 命令 | 作用 |
|---|---|
| `npx ccfocus init` | 安装(`--project` 装到当前项目) |
| `npx ccfocus doctor` | 环境自检(✘ 表示安装坏了;⚠ 表示功能可用但体验降级) |
| `npx ccfocus test` | 手动发测试通知 |
| `npx ccfocus uninstall` | 干净移除 |

## 支持矩阵(macOS)

| 终端 | 协议 | 点击聚焦 |
|---|---|---|
| Ghostty | OSC 777 | ✔(直达窗口) |
| WezTerm | OSC 777 | ✔ |
| kitty | OSC 99(base64) | ✔ |
| iTerm2 | OSC 9 | ✔ |
| 其他终端 / 检测失败 | osascript 系统通知兜底 | ✘(仅通知,不可点击聚焦) |

**tmux 说明**:tmux 通常会把 `TERM_PROGRAM` 覆盖为 `tmux`,此时无法识别外层终端,通知自动走系统兜底(仍然可靠送达)。若你的环境保留了外层终端变量,ccfocus 会自动用 passthrough 转发原生通知(需 `set -g allow-passthrough on`)。

## 排错

跑 `npx ccfocus doctor`。常见问题:

- **看不到通知**:系统设置 → 通知,允许你的终端 App 发送通知
- **终端聚焦时没通知**:这是特性——支持原生协议的终端聚焦时自动不弹,切走才提醒
- 调试日志:`CCFOCUS_DEBUG=1`,日志在 `~/.ccfocus/debug.log`

## License

MIT
