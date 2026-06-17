import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { detectProtocol } from '../lib/adapters';
import { findSessionTty } from '../lib/tty';
import { MARKER } from '../lib/settings';

/** 硬性检查:失败 = 安装坏了,影响 exit code */
function check(ok: boolean, label: string, hint = ''): boolean {
  console.log(`${ok ? '✔' : '✘'} ${label}${ok || !hint ? '' : `\n    → ${hint}`}`);
  return ok;
}

/** 降级检查:失败 = 功能可用但体验降级(走系统兜底),只警告不影响 exit code */
function warn(ok: boolean, label: string, hint = ''): void {
  console.log(`${ok ? '✔' : '⚠'} ${label}${ok || !hint ? '' : `\n    → ${hint}`}`);
}

export function doctor(): number {
  const home = homedir();
  let allOk = true;

  allOk = check(
    existsSync(join(home, '.ccfocus', 'hook.js')),
    'hook 运行时已安装 (~/.ccfocus/hook.js)',
    '运行 npx ccfocus init'
  ) && allOk;

  let hooksInstalled = false;
  const settingsPath = join(home, '.claude', 'settings.json');
  try {
    hooksInstalled = readFileSync(settingsPath, 'utf8').includes(MARKER);
  } catch {
    /* 文件不存在或不可读 */
  }
  allOk = check(hooksInstalled, `hooks 已写入 ${settingsPath}`, '运行 npx ccfocus init') && allOk;

  const proto = detectProtocol(process.env);
  warn(
    proto !== null,
    `终端原生通知协议:${proto ?? '不支持'}(TERM_PROGRAM=${process.env.TERM_PROGRAM ?? '未知'})`,
    '将使用 osascript 系统通知兜底(无点击聚焦,功能仍可用)'
  );

  const tty = findSessionTty(process.pid);
  warn(tty !== null, `会话 TTY 可定位:${tty ?? '未找到'}`, '通知将走系统兜底(功能仍可用)');

  if (process.env.TMUX) {
    let passthrough = '';
    try {
      passthrough = execFileSync('tmux', ['show', '-gv', 'allow-passthrough'], {
        encoding: 'utf8',
        timeout: 2000,
      }).trim();
    } catch {
      /* tmux 不可用 */
    }
    warn(
      passthrough === 'on' || passthrough === 'all',
      `tmux allow-passthrough = ${passthrough || '未开启'}`,
      '在 ~/.tmux.conf 加入: set -g allow-passthrough on'
    );
  }

  console.log(allOk ? '\n一切就绪。' : '\n存在问题,请按提示修复后重新运行 doctor。');
  return allOk ? 0 : 1;
}
