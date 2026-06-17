import { describe, it, expect } from 'vitest';
import { parseBundleId, isTerminalFrontmost } from '../src/lib/frontmost';
import type { Exec } from '../src/lib/tty';

describe('parseBundleId', () => {
  it('解析 lsappinfo info 输出', () => {
    expect(parseBundleId('"CFBundleIdentifier"="com.mitchellh.ghostty"')).toBe(
      'com.mitchellh.ghostty'
    );
  });
  it('解析不出 → null', () => {
    expect(parseBundleId('garbage')).toBeNull();
  });
});

describe('isTerminalFrontmost', () => {
  const exec: Exec = (_cmd, args) =>
    args[0] === 'front' ? 'ASN:0x0-0xc0bc0:\n' : '"CFBundleIdentifier"="com.mitchellh.ghostty"\n';
  it('前台 bundleID 与终端一致 → true', () => {
    expect(isTerminalFrontmost({ __CFBundleIdentifier: 'com.mitchellh.ghostty' }, exec)).toBe(true);
  });
  it('不一致 → false', () => {
    expect(isTerminalFrontmost({ __CFBundleIdentifier: 'dev.warp.Warp' }, exec)).toBe(false);
  });
  it('lsappinfo 失败 → false(降级为照常响铃,不静默丢提醒)', () => {
    const bad: Exec = () => { throw new Error('boom'); };
    expect(isTerminalFrontmost({ __CFBundleIdentifier: 'x' }, bad)).toBe(false);
  });
  it('终端 bundleID 未知 → false(无从比较,降级为照常响铃)', () => {
    expect(isTerminalFrontmost({}, exec)).toBe(false);
  });
});
