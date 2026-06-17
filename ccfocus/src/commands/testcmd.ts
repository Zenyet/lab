import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

/** 调用已安装的 hook 运行时各发一条通知,完整复现真实链路 */
export function testcmd(): number {
  const hookJs = join(homedir(), '.ccfocus', 'hook.js');
  if (!existsSync(hookJs)) {
    console.error('✘ 未安装,请先运行 npx ccfocus init');
    return 1;
  }
  for (const [event, payload] of [
    ['stop', { cwd: process.cwd() }],
    ['notification', { message: '这是一条测试确认提醒', cwd: process.cwd() }],
  ] as const) {
    const child = spawn(process.execPath, [hookJs, event], {
      stdio: ['pipe', 'ignore', 'ignore'],
      detached: true,
    });
    child.on('error', () => {});
    child.stdin.end(JSON.stringify(payload));
    child.unref();
  }
  console.log('✔ 已发送 stop 与 notification 两条测试通知');
  console.log('ℹ 切到其他 App 查看(终端聚焦时部分终端自动隐藏通知)');
  return 0;
}
