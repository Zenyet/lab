const ESC = '\x1b';
const ST = `${ESC}\\`;

/** Ghostty / WezTerm(rxvt-unicode 起源的 777;notify),ST 终止 */
export function osc777(title: string, body: string): string {
  return `${ESC}]777;notify;${title};${body}${ST}`;
}

/**
 * kitty 桌面通知协议。载荷必含非 ASCII(emoji 等),按规范 e=1 + base64 编码;
 * 两条消息:先 title(d=0 表示未完)再 body(d=1 标记结束)。
 */
export function osc99(title: string, body: string): string {
  const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
  return `${ESC}]99;i=ccfocus:e=1:d=0:p=title;${b64(title)}${ST}${ESC}]99;i=ccfocus:e=1:d=1:p=body;${b64(body)}${ST}`;
}

/** iTerm2 growl 风格。终止符用 BEL:iTerm2 的 OSC 9 解析器期望 BEL,勿改为 ST */
export function osc9(body: string): string {
  return `${ESC}]9;${body}\x07`;
}

/** tmux passthrough:DCS 包装,内部 ESC 翻倍(需 tmux allow-passthrough on) */
export function tmuxWrap(seq: string): string {
  return `${ESC}Ptmux;${seq.replace(/\x1b/g, `${ESC}${ESC}`)}${ESC}\\`;
}
