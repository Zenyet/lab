import { renameSync, writeFileSync } from 'node:fs';

/**
 * 原子写文件:先写同目录临时文件再 rename(同一文件系统内 rename 是原子的),
 * 避免进程崩溃/磁盘写满导致目标文件半写损坏。
 */
export function atomicWriteFileSync(path: string, data: string): void {
  const tmp = `${path}.ccfocus-tmp-${process.pid}`;
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}
