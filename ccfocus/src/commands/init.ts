import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawn } from 'node:child_process';
import { addHooks } from '../lib/settings';
import { atomicWriteFileSync } from '../lib/atomic';

export function init(args: string[]): number {
  const project = args.includes('--project');
  const home = homedir();
  const ccDir = join(home, '.ccfocus');

  // 1. 先读取并校验 settings.json(解析失败必须中止,绝不覆盖用户文件)
  const settingsPath = project
    ? join(process.cwd(), '.claude', 'settings.json')
    : join(home, '.claude', 'settings.json');
  let current: Record<string, unknown> = {};
  if (existsSync(settingsPath)) {
    try {
      current = JSON.parse(readFileSync(settingsPath, 'utf8'));
    } catch {
      console.error(`✘ ${settingsPath} 不是合法 JSON,已中止(未做任何修改)。请先手动修复该文件。`);
      return 1;
    }
  }

  // 2. 安装 hook 运行时(dist/cli.js 与 dist/hook.js 同目录)
  try {
    mkdirSync(ccDir, { recursive: true });
    copyFileSync(join(__dirname, 'hook.js'), join(ccDir, 'hook.js'));
  } catch (e) {
    console.error(`✘ hook 运行时安装失败:${e instanceof Error ? e.message : String(e)}(请尝试重装 ccfocus)`);
    return 1;
  }
  console.log(`✔ hook 运行时已安装到 ${join(ccDir, 'hook.js')}`);

  // 3. merge 写入(原子写,杜绝半写损坏)
  mkdirSync(dirname(settingsPath), { recursive: true });
  atomicWriteFileSync(settingsPath, JSON.stringify(addHooks(current), null, 2) + '\n');
  console.log(`✔ hooks 已写入 ${settingsPath}(已有配置原样保留)`);
  if (project) {
    console.log('ℹ 项目级 .claude/settings.json 通常会被提交;队友需各自运行 npx ccfocus init 安装本机运行时');
  }

  // 4. 发测试通知(error 事件异步逃逸 try/catch,必须吞掉)
  const child = spawn(process.execPath, [join(ccDir, 'hook.js'), 'stop'], {
    stdio: ['pipe', 'ignore', 'ignore'],
    detached: true,
  });
  child.on('error', () => {});
  child.stdin.end(JSON.stringify({ cwd: process.cwd() }));
  child.unref();
  console.log('✔ 测试通知已发送(终端聚焦时部分终端会自动隐藏,切到其他 App 可见)');
  console.log('ℹ 已打开的 Claude Code 会话需执行 /hooks 或重启以加载新 hooks');
  console.log('ℹ 若未看到通知:系统设置 → 通知,允许你的终端 App 发送通知');
  return 0;
}
