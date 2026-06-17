import { appendFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** CCFOCUS_DEBUG=1 时追加日志到 ~/.ccfocus/debug.log,平时零开销零输出 */
export function debug(...args: unknown[]): void {
  if (process.env.CCFOCUS_DEBUG !== '1') return;
  try {
    const dir = join(homedir(), '.ccfocus');
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, 'debug.log'), `${new Date().toISOString()} ${args.map(String).join(' ')}\n`);
  } catch {
    /* 静默 */
  }
}
