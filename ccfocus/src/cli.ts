import { init } from './commands/init';
import { doctor } from './commands/doctor';
import { testcmd } from './commands/testcmd';
import { uninstall } from './commands/uninstall';

const HELP = `ccfocus — Claude Code 通知路由器

用法:
  npx ccfocus init [--project]   安装(默认全局 ~/.claude/settings.json)
  npx ccfocus doctor             环境自检
  npx ccfocus test               手动发测试通知
  npx ccfocus uninstall          干净移除
`;

async function run(): Promise<number> {
  const [cmd, ...rest] = process.argv.slice(2);
  switch (cmd) {
    case 'init':
      return init(rest);
    case 'doctor':
      return doctor();
    case 'test':
      return testcmd();
    case 'uninstall':
      return uninstall();
    default:
      console.log(HELP);
      return cmd === undefined || cmd === '--help' || cmd === '-h' ? 0 : 1;
  }
}

run()
  .then((code) => process.exit(code))
  .catch((e) => {
    console.error('✘', e instanceof Error ? e.message : String(e));
    process.exit(1);
  });
