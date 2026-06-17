import { existsSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { removeHooks } from '../lib/settings';
import { atomicWriteFileSync } from '../lib/atomic';

export function uninstall(): number {
  const home = homedir();
  for (const settingsPath of [
    join(home, '.claude', 'settings.json'),
    join(process.cwd(), '.claude', 'settings.json'),
  ]) {
    if (!existsSync(settingsPath)) continue;
    try {
      const current = JSON.parse(readFileSync(settingsPath, 'utf8'));
      atomicWriteFileSync(settingsPath, JSON.stringify(removeHooks(current), null, 2) + '\n');
      console.log(`✔ 已从 ${settingsPath} 移除 ccfocus hooks`);
    } catch {
      console.error(`✘ ${settingsPath} 解析失败,跳过(未修改)。请手动从该文件移除 ccfocus hooks。`);
    }
  }
  rmSync(join(home, '.ccfocus'), { recursive: true, force: true });
  console.log('✔ 已删除 ~/.ccfocus');
  console.log('ℹ 已打开的 Claude Code 会话仍引用旧 hooks(静默失败,无影响),重启或执行 /hooks 后彻底清除');
  return 0;
}
