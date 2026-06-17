import { execFileSync } from 'node:child_process';

export type Exec = (cmd: string, args: string[]) => string;

const defaultExec: Exec = (cmd, args) =>
  execFileSync(cmd, args, { encoding: 'utf8', timeout: 2000 });

/**
 * 沿进程树向上(最多 10 层)找第一个持有 TTY 的祖先进程(即本会话的 claude 进程),
 * 返回其 TTY 设备路径。找不到返回 null,绝不抛错。
 */
export function findSessionTty(startPid: number, exec: Exec = defaultExec): string | null {
  let pid = startPid;
  for (let i = 0; i < 10 && pid > 0; i++) {
    try {
      const tty = exec('ps', ['-o', 'tty=', '-p', String(pid)]).trim();
      if (tty && tty !== '??') return `/dev/${tty}`;
      pid = parseInt(exec('ps', ['-o', 'ppid=', '-p', String(pid)]).trim(), 10) || 0;
    } catch {
      return null;
    }
  }
  return null;
}
