import { describe, it, expect } from 'vitest';
import { findSessionTty, type Exec } from '../src/lib/tty';

/** 伪进程表:pid → { tty, ppid } */
function fakeExec(table: Record<number, { tty: string; ppid: number }>): Exec {
  return (_cmd, args) => {
    const pid = Number(args[args.length - 1]);
    const row = table[pid];
    if (!row) throw new Error('no such process');
    return args.includes('tty=') ? `${row.tty}\n` : `${row.ppid}\n`;
  };
}

describe('findSessionTty', () => {
  it('父进程链上找到第一个有 TTY 的进程(claude)', () => {
    const exec = fakeExec({
      300: { tty: '??', ppid: 200 },      // zsh -c (hook shell)
      200: { tty: 'ttys011', ppid: 100 }, // claude
    });
    expect(findSessionTty(300, exec)).toBe('/dev/ttys011');
  });
  it('整条链都无 TTY → null', () => {
    const exec = fakeExec({
      300: { tty: '??', ppid: 200 },
      200: { tty: '??', ppid: 1 },
      1: { tty: '??', ppid: 0 },
    });
    expect(findSessionTty(300, exec)).toBeNull();
  });
  it('ps 报错(进程消失)→ null 而不抛', () => {
    expect(findSessionTty(999, fakeExec({}))).toBeNull();
  });
});
