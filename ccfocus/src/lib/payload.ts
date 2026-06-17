import { basename } from 'node:path';

export interface HookPayload {
  message?: string;
  cwd?: string;
}

export interface Notification {
  title: string;
  body: string;
  sound: string;
}

/**
 * 剥离 C0/C1 控制字符与 DEL,防止 OSC/转义序列注入(0x9B/0x9C/0x9D 是单字节
 * CSI/ST/OSC 介入符);分号是 OSC 字段分隔符,替换为逗号。
 * 注意:\s 有意涵盖 Unicode 分隔符(U+2028/U+2029 等),不要"优化"成 [ \t\n]。
 */
export function sanitize(s: string): string {
  return s
    .replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')
    .replace(/;/g, ',')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parsePayload(raw: string): HookPayload {
  try {
    const j = JSON.parse(raw);
    return {
      message: typeof j.message === 'string' ? j.message : undefined,
      cwd: typeof j.cwd === 'string' ? j.cwd : undefined,
    };
  } catch {
    return {};
  }
}

/** 通知正文中 message 部分的最大长度(终端 OSC 载荷有实际上限) */
const MAX_MSG_LEN = 200;

export function buildNotification(event: 'stop' | 'notification', p: HookPayload): Notification {
  const tag = p.cwd ? `[${basename(p.cwd)}] ` : '';
  if (event === 'stop') {
    return {
      title: 'Claude Code',
      body: sanitize(`✅ ${tag}任务已完成,等待下一步指令`),
      sound: '/System/Library/Sounds/Glass.aiff',
    };
  }
  const raw = p.message ? sanitize(p.message) : 'Claude 需要你的确认或输入';
  const m = raw.length > MAX_MSG_LEN ? raw.slice(0, MAX_MSG_LEN) + '…' : raw;
  return {
    title: 'Claude Code',
    body: sanitize(`❓ ${tag}${m}`),
    sound: '/System/Library/Sounds/Ping.aiff',
  };
}
