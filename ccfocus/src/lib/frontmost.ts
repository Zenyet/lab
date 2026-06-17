import { execFileSync, spawn } from 'node:child_process';
import type { Exec } from './tty';

const defaultExec: Exec = (cmd, args) =>
  execFileSync(cmd, args, { encoding: 'utf8', timeout: 2000 });

export function parseBundleId(lsappinfoOutput: string): string | null {
  const m = lsappinfoOutput.match(/"CFBundleIdentifier"\s*=\s*"([^"]+)"/);
  return m ? m[1] : null;
}

/**
 * 当前前台 App 是否就是运行 Claude Code 的终端。
 * 检测失败或终端 bundleID 未知时返回 false(降级为照常响铃,不静默丢提醒)。
 */
export function isTerminalFrontmost(
  env: Record<string, string | undefined>,
  exec: Exec = defaultExec
): boolean {
  const terminalId = env.__CFBundleIdentifier;
  if (!terminalId) return false;
  try {
    const asn = exec('lsappinfo', ['front']).trim();
    const info = exec('lsappinfo', ['info', '-only', 'bundleID', asn]);
    return parseBundleId(info) === terminalId;
  } catch {
    return false;
  }
}

/** 异步播放提示音,不等待、不抛错 */
export function playSound(path: string): void {
  try {
    const p = spawn('afplay', [path], { detached: true, stdio: 'ignore' });
    p.on('error', () => {}); // ENOENT 等以异步 error 事件抛出,逃逸 try/catch,必须吞掉
    p.unref();
  } catch {
    /* 静默 */
  }
}
