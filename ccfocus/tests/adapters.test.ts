import { describe, it, expect } from 'vitest';
import { detectProtocol, buildSequence } from '../src/lib/adapters';
import { osc777, osc99, osc9, tmuxWrap } from '../src/lib/osc';

describe('detectProtocol', () => {
  it('Ghostty → osc777', () => {
    expect(detectProtocol({ TERM_PROGRAM: 'ghostty' })).toBe('osc777');
  });
  it('WezTerm → osc777', () => {
    expect(detectProtocol({ TERM_PROGRAM: 'WezTerm' })).toBe('osc777');
  });
  it('kitty(KITTY_WINDOW_ID)→ osc99', () => {
    expect(detectProtocol({ KITTY_WINDOW_ID: '1' })).toBe('osc99');
  });
  it('kitty(TERM=xterm-kitty)→ osc99', () => {
    expect(detectProtocol({ TERM: 'xterm-kitty' })).toBe('osc99');
  });
  it('iTerm2 → osc9', () => {
    expect(detectProtocol({ TERM_PROGRAM: 'iTerm.app' })).toBe('osc9');
  });
  it('未知终端 → null(走系统兜底)', () => {
    expect(detectProtocol({ TERM_PROGRAM: 'Apple_Terminal' })).toBeNull();
    expect(detectProtocol({})).toBeNull();
  });
  it('TERM 含 kitty 但非 xterm-kitty 结尾 → null(不做宽松子串匹配)', () => {
    expect(detectProtocol({ TERM: 'kittylike-256color' })).toBeNull();
  });
});

describe('buildSequence', () => {
  it('按协议生成序列', () => {
    expect(buildSequence('osc777', 'T', 'B', false)).toBe(osc777('T', 'B'));
    expect(buildSequence('osc9', 'T', 'B', false)).toBe(osc9('B'));
  });
  it('tmux 内自动 passthrough 包装', () => {
    expect(buildSequence('osc9', 'T', 'B', true)).toBe(tmuxWrap(osc9('B')));
  });
  it('osc99 组合路径(base64 两段式)', () => {
    expect(buildSequence('osc99', '✅', 'B', false)).toBe(osc99('✅', 'B'));
  });
  it('ghostty 序列在 tmux 内整体包装', () => {
    expect(buildSequence('osc777', 'T', 'B', true)).toBe(tmuxWrap(osc777('T', 'B')));
  });
});
