import { osc777, osc99, osc9, tmuxWrap } from './osc';

export type Protocol = 'osc777' | 'osc99' | 'osc9';

type Env = Record<string, string | undefined>;

/** 按环境变量检测当前终端支持的通知协议;null = 不支持,走系统兜底 */
export function detectProtocol(env: Env): Protocol | null {
  const tp = (env.TERM_PROGRAM ?? '').toLowerCase();
  if (tp === 'ghostty' || tp === 'wezterm') return 'osc777';
  // KITTY_WINDOW_ID 是权威信号;TERM 仅认 *kitty 结尾(如 xterm-kitty),避免子串误判
  if (env.KITTY_WINDOW_ID || (env.TERM ?? '').endsWith('kitty')) return 'osc99';
  if (tp === 'iterm.app') return 'osc9';
  return null;
}

export function buildSequence(proto: Protocol, title: string, body: string, inTmux: boolean): string {
  let seq: string;
  switch (proto) {
    case 'osc777':
      seq = osc777(title, body);
      break;
    case 'osc99':
      seq = osc99(title, body);
      break;
    case 'osc9':
      seq = osc9(body);
      break;
  }
  return inTmux ? tmuxWrap(seq) : seq;
}
