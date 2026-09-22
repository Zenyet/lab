import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { DecisionConfig } from './config'
export const PRICE_VERSION = 'jev-1.13.0:2026-09-22:0.042-per-Mtok'
export const NANOS_PER_TOKEN = 42
export const RESERVATION = 65_536 * NANOS_PER_TOKEN
interface Charge { id: string; runId: string; nanos: number; pending: boolean; createdAt: string }
interface Ledger { version: 1; price: string; charges: Charge[] }
export interface BudgetSnapshot { spentUsd: number; pendingUsd: number; remainingUsd: number; requests: number; path: string }
export class BudgetError extends Error {}
export function createBudget(config: DecisionConfig) {
  const path = join(config.directory, 'ledger.json')
  const lock = join(config.directory, 'ledger.lock')
  const read = async (): Promise<Ledger> => {
    let raw: string
    try { raw = await readFile(path, 'utf8') } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, price: PRICE_VERSION, charges: [] }
      throw e
    }
    const data = JSON.parse(raw) as Ledger
    if (data.version !== 1 || data.price !== PRICE_VERSION || !Array.isArray(data.charges)
      || data.charges.some(c => !c || typeof c.id !== 'string' || typeof c.runId !== 'string' || !Number.isSafeInteger(c.nanos) || c.nanos < 0 || typeof c.pending !== 'boolean')
      || new Set(data.charges.map(c => c.id)).size !== data.charges.length) throw new BudgetError('预算账本损坏或价格版本不匹配')
    return data
  }
  async function transaction<T>(fn: (data: Ledger) => T, signal?: AbortSignal): Promise<T> {
    await mkdir(config.directory, { recursive: true, mode: 0o700 })
    let handle
    for (let i = 0; i < 30; i++) {
      signal?.throwIfAborted()
      try { handle = await open(lock, 'wx', 0o600); break } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
        await delay(10, undefined, { signal })
      }
    }
    if (!handle) throw new BudgetError('预算账本正被占用；若进程异常退出，请按文档恢复锁文件')
    const temp = `${path}.${randomUUID()}.tmp`
    try {
      await handle.writeFile(JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() }))
      signal?.throwIfAborted()
      const data = await read()
      const result = fn(data)
      await writeFile(temp, JSON.stringify(data), { mode: 0o600 })
      await rename(temp, path)
      return result
    } finally { await handle.close(); await rm(lock, { force: true }); await rm(temp, { force: true }) }
  }
  return {
    async snapshot(): Promise<BudgetSnapshot> {
      const data = await read()
      const total = data.charges.reduce((n, c) => n + c.nanos, 0)
      return { spentUsd: total / 1e9, pendingUsd: data.charges.filter(c => c.pending).reduce((n, c) => n + c.nanos, 0) / 1e9,
        remainingUsd: Math.max(0, config.totalBudgetUsd - total / 1e9), requests: data.charges.length, path }
    },
    reserve: (runId: string, signal?: AbortSignal) => transaction(data => {
      const run = data.charges.filter(c => c.runId === runId)
      if (run.length >= 100 || run.reduce((n, c) => n + c.nanos, 0) + RESERVATION > Math.floor(config.runBudgetUsd * 1e9)
        || data.charges.reduce((n, c) => n + c.nanos, 0) + RESERVATION > Math.floor(config.totalBudgetUsd * 1e9)) throw new BudgetError('Jev 请求次数或预算已达上限')
      const id = randomUUID()
      data.charges.push({ id, runId, nanos: RESERVATION, pending: true, createdAt: new Date().toISOString() })
      return id
    }, signal),
    settle: (id: string, tokens: number) => transaction(data => {
      const charge = data.charges.find(c => c.id === id)
      if (!charge || !Number.isSafeInteger(tokens) || tokens < 0 || tokens > 65_536) throw new BudgetError('无法结算用量')
      charge.nanos = tokens * NANOS_PER_TOKEN; charge.pending = false
    }),
    release: (id: string) => transaction(data => { data.charges = data.charges.filter(c => c.id !== id) }),
  }
}
