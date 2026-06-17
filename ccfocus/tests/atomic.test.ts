import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { atomicWriteFileSync } from '../src/lib/atomic';

describe('atomicWriteFileSync', () => {
  it('写入内容正确且不留临时文件', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ccfocus-'));
    const file = join(dir, 'settings.json');
    atomicWriteFileSync(file, '{"a":1}\n');
    expect(readFileSync(file, 'utf8')).toBe('{"a":1}\n');
    expect(readdirSync(dir)).toEqual(['settings.json']);
    rmSync(dir, { recursive: true, force: true });
  });
  it('覆盖已有文件', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ccfocus-'));
    const file = join(dir, 'settings.json');
    atomicWriteFileSync(file, 'old');
    atomicWriteFileSync(file, 'new');
    expect(readFileSync(file, 'utf8')).toBe('new');
    rmSync(dir, { recursive: true, force: true });
  });
});
