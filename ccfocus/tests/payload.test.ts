import { describe, it, expect } from 'vitest';
import { parsePayload, sanitize, buildNotification } from '../src/lib/payload';

describe('sanitize', () => {
  it('剥离控制字符,防止 OSC 注入', () => {
    expect(sanitize('hi\x1b]777;notify;x;y\x1b\\there')).toBe('hi ]777,notify,x,y \\there');
  });
  it('分号替换为逗号(分号是 OSC 字段分隔符)', () => {
    expect(sanitize('a;b')).toBe('a,b');
  });
  it('换行折叠为空格并 trim', () => {
    expect(sanitize('  a\n\nb  ')).toBe('a b');
  });
  it('剥离 C1 控制字符(单字节 OSC/ST/CSI 介入符)', () => {
    expect(sanitize('a\x9db\x9cc')).toBe('a b c');
  });
  it('剥离 BEL', () => {
    expect(sanitize('done\x07now')).toBe('done now');
  });
  it('保留 CJK 与 emoji', () => {
    expect(sanitize('项目😀')).toBe('项目😀');
  });
});

describe('parsePayload', () => {
  it('提取 message 与 cwd', () => {
    expect(parsePayload('{"message":"hi","cwd":"/tmp/x"}')).toEqual({ message: 'hi', cwd: '/tmp/x' });
  });
  it('非法 JSON 返回空对象而不抛错', () => {
    expect(parsePayload('not json')).toEqual({});
  });
  it('忽略非字符串字段', () => {
    expect(parsePayload('{"message":42,"cwd":null}')).toEqual({});
  });
});

describe('buildNotification', () => {
  it('stop 事件:含项目名、Glass 音', () => {
    const n = buildNotification('stop', { cwd: '/Users/x/api-server' });
    expect(n.body).toBe('✅ [api-server] 任务已完成,等待下一步指令');
    expect(n.title).toBe('Claude Code');
    expect(n.sound).toBe('/System/Library/Sounds/Glass.aiff');
  });
  it('notification 事件:带净化后的 message、Ping 音', () => {
    const n = buildNotification('notification', { message: 'need;input', cwd: '/tmp/proj' });
    expect(n.body).toBe('❓ [proj] need,input');
    expect(n.sound).toBe('/System/Library/Sounds/Ping.aiff');
  });
  it('无 message 时用默认文案,无 cwd 时不带项目名', () => {
    const n = buildNotification('notification', {});
    expect(n.body).toBe('❓ Claude 需要你的确认或输入');
  });
  it('超长 message 截断到 200 字符并加省略号', () => {
    const n = buildNotification('notification', { message: 'x'.repeat(500) });
    expect(n.body).toBe('❓ ' + 'x'.repeat(200) + '…');
  });
});
