import { describe, it, expect } from 'vitest';
import { addHooks, removeHooks, MARKER } from '../src/lib/settings';

const ccfocusStop = `node "$HOME/.ccfocus/hook.js" stop || true`;

describe('addHooks', () => {
  it('空 settings:写入 Stop 与 Notification 两组 hooks', () => {
    const out = addHooks({});
    expect(out.hooks.Stop[0].hooks[0]).toEqual({
      type: 'command',
      command: ccfocusStop,
      async: true,
    });
    expect(out.hooks.Notification[0].hooks[0].command).toBe(
      `node "$HOME/.ccfocus/hook.js" notification || true`
    );
  });
  it('保留无关已有配置与他人 hooks', () => {
    const existing = {
      model: 'opus',
      hooks: {
        Stop: [{ hooks: [{ type: 'command', command: 'echo other' }] }],
        PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo pre' }] }],
      },
    };
    const out = addHooks(existing);
    expect(out.model).toBe('opus');
    expect(out.hooks.PreToolUse).toEqual(existing.hooks.PreToolUse);
    expect(out.hooks.Stop).toHaveLength(2);
    expect(out.hooks.Stop[0].hooks[0].command).toBe('echo other');
  });
  it('幂等:重复 init 不产生重复条目(旧 ccfocus 条目被替换)', () => {
    const once = addHooks({});
    const twice = addHooks(once);
    expect(twice.hooks.Stop).toHaveLength(1);
    expect(twice.hooks.Notification).toHaveLength(1);
  });
  it('不修改入参(返回新对象)', () => {
    const input = {};
    addHooks(input);
    expect(input).toEqual({});
  });
  it('空 hooks 数组的他人 group 不会被当成我们的(every 空真陷阱)', () => {
    const out = addHooks({ hooks: { Stop: [{ hooks: [] }] } });
    expect(out.hooks.Stop).toHaveLength(2);
    expect(out.hooks.Stop[0]).toEqual({ hooks: [] });
  });
  it('非字符串 command 不抛错,该 group 视为他人的并保留', () => {
    const weird: any = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 42 }] }] } };
    const out = addHooks(weird);
    expect(out.hooks.Stop).toHaveLength(2);
    expect(out.hooks.Stop[0].hooks[0].command).toBe(42);
  });
  it('事件值为非数组(手改坏的 schema):原样保留,跳过该事件不安装', () => {
    const out = addHooks({ hooks: { Stop: { broken: true } } } as any);
    expect(out.hooks.Stop).toEqual({ broken: true });
    expect(out.hooks.Notification).toHaveLength(1);
  });
});

describe('removeHooks', () => {
  it('只移除含 MARKER 的条目,他人 hooks 保留', () => {
    const s = addHooks({
      hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo other' }] }] },
    });
    const out = removeHooks(s);
    expect(out.hooks.Stop).toHaveLength(1);
    expect(out.hooks.Stop[0].hooks[0].command).toBe('echo other');
    expect(out.hooks.Notification).toBeUndefined();
  });
  it('全部移除后清理空容器(hooks 键消失)', () => {
    const out = removeHooks(addHooks({}));
    expect(out.hooks).toBeUndefined();
  });
  it('MARKER 常量指向 hook.js 路径片段', () => {
    expect(MARKER).toBe('.ccfocus/hook.js');
  });
  it('空 hooks 数组的他人 group 在 remove 时也保留', () => {
    const out = removeHooks(addHooks({ hooks: { Stop: [{ hooks: [] }] } }));
    expect(out.hooks.Stop).toEqual([{ hooks: [] }]);
  });
  it('非字符串 command 的 group 在 remove 时不抛错且保留', () => {
    const weird: any = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 42 }] }] } };
    const out = removeHooks(addHooks(weird));
    expect(out.hooks.Stop).toEqual([{ hooks: [{ type: 'command', command: 42 }] }]);
  });
});
