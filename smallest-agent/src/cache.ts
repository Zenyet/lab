import { createHash } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { CallModel, Message, ModelResult } from './types'
import { stableJson } from './model-request'
import { atomicWrite } from './memory/atomic-write'

export interface ResultCache {
  get(key: string): Promise<ModelResult | undefined>
  set(key: string, value: ModelResult): Promise<void>
}

export function cacheKey(prefix: string, messages: unknown): string {
  const request = Array.isArray(messages) ? messages.map((m: Message) => ({
    role: m.role, content: m.content, contentParts: m.contentParts,
    toolCalls: m.toolCalls, toolCallId: m.toolCallId, name: m.name,
  })) : messages
  return `v2-${createHash('sha256').update(`${prefix}\n${stableJson(request)}`).digest('hex')}`
}

export function createDiskCache(dir: string, options: { ttlMs?: number; now?: () => number } = {}): ResultCache {
  const base = resolve(dir)
  const now = options.now ?? Date.now
  const ttl = options.ttlMs ?? 15 * 60_000
  const fileFor = (key: string) => join(base, `${key}.json`)
  return {
    async get(key) {
      try {
        const entry = JSON.parse(await readFile(fileFor(key), 'utf8'))
        if (entry.version !== 2 || !Number.isFinite(entry.createdAt) || now() < entry.createdAt || now() - entry.createdAt >= ttl) return undefined
        return typeof entry.value?.text === 'string' && Array.isArray(entry.value.toolCalls) ? entry.value : undefined
      } catch { return undefined }
    },
    async set(key, value) {
      await mkdir(base, { recursive: true })
      await atomicWrite(fileFor(key), JSON.stringify({ version: 2, createdAt: now(), value }))
    },
  }
}

function reusable(messages: Message[]): boolean {
  // Tool observations and explicitly time-sensitive questions need fresh execution.
  return !messages.some((m) => m.role === 'tool' || m.toolCalls?.length ||
    (m.role === 'user' && /今天|现在|当前|最新|实时|天气|股价|汇率|today|latest|current|right now|weather|stock price/i.test(m.content)))
}

export function withCache(callModel: CallModel, cache: ResultCache, keyPrefix: string,
  onHit?: () => void, options: { enabled?: boolean; onError?: (error: unknown) => void } = {}): CallModel {
  const report = options.onError ?? (() => console.warn('[cache] 缓存读写失败，本次使用模型结果'))
  return async (messages, signal) => {
    signal?.throwIfAborted()
    if (options.enabled === false || !reusable(messages)) return callModel(messages, signal)
    const key = cacheKey(keyPrefix, messages)
    let hit: ModelResult | undefined
    try { hit = await cache.get(key) } catch (error) { report(error) }
    signal?.throwIfAborted()
    if (hit && !hit.toolCalls.length && !hit.serverToolCalls?.length) {
      onHit?.()
      return { ...hit, usage: { ...hit.usage, inputTokens: 0, outputTokens: 0, totalTokens: 0,
        cacheReadTokens: 0, reasoningTokens: 0, contextTokens: hit.usage?.contextTokens ?? hit.usage?.inputTokens, localCacheHit: true } }
    }
    const result = await callModel(messages, signal)
    signal?.throwIfAborted()
    if (!result.toolCalls.length && !result.serverToolCalls?.length) {
      try { await cache.set(key, result) } catch (error) { report(error) }
    }
    return result
  }
}
