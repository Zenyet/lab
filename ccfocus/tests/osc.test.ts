import { describe, it, expect } from 'vitest';
import { osc777, osc99, osc9, tmuxWrap } from '../src/lib/osc';

const ESC = '\x1b';
const ST = '\x1b\\';

describe('OSC 序列生成', () => {
  it('osc777:Ghostty/WezTerm 格式', () => {
    expect(osc777('T', 'B')).toBe(`${ESC}]777;notify;T;B${ST}`);
  });
  it('osc99:kitty 两段式,e=1 base64 编码(载荷含 emoji 等非 ASCII)', () => {
    expect(osc99('✅', '…')).toBe(
      `${ESC}]99;i=ccfocus:e=1:d=0:p=title;4pyF${ST}${ESC}]99;i=ccfocus:e=1:d=1:p=body;4oCm${ST}`
    );
  });
  it('osc9:iTerm2 growl 风格(BEL 结尾,无标题)', () => {
    expect(osc9('B')).toBe(`${ESC}]9;B\x07`);
  });
});

describe('tmuxWrap', () => {
  it('DCS 包装且内部 ESC 翻倍', () => {
    expect(tmuxWrap(`${ESC}]9;hi\x07`)).toBe(`${ESC}Ptmux;${ESC}${ESC}]9;hi\x07${ESC}\\`);
  });
});
