import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDiskCache, withCache, cacheKey, type ResultCache } from '../src/cache'
import type { Message, ModelResult } from '../src/types'

const msgsA: Message[] = [{ role: 'user', content: 'A' }]
const msgsB: Message[] = [{ role: 'user', content: 'B' }]
const ok: ModelResult = { text: 'ok', toolCalls: [] }

function memCache(): ResultCache {
  const store = new Map<string, ModelResult>()
  return { get: async (k) => store.get(k), set: async (k, v) => { store.set(k, v) } }
}

describe('cacheKey', () => {
  it('is stable for the same input and differs across messages', () => {
    expect(cacheKey('m', msgsA)).toBe(cacheKey('m', msgsA))
    expect(cacheKey('m', msgsA)).not.toBe(cacheKey('m', msgsB))
  })
})

let dir: string
describe('createDiskCache', () => {
  beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), 'sa-cache-')) })
  afterAll(async () => { await rm(dir, { recursive: true, force: true }) })

  it('returns undefined on miss and round-trips on set', async () => {
    const cache = createDiskCache(dir)
    expect(await cache.get('k1')).toBeUndefined()
    await cache.set('k1', ok)
    expect(await cache.get('k1')).toEqual(ok)
  })

  it('treats a corrupt cache file as a miss instead of throwing', async () => {
    const cache = createDiskCache(dir)
    await writeFile(join(dir, 'corrupt.json'), '{ not valid json', 'utf8')
    expect(await cache.get('corrupt')).toBeUndefined()
  })
})

describe('withCache', () => {
  it('calls the model on miss and serves the repeat from cache (no 2nd call)', async () => {
    const fn = vi.fn(async () => ok)
    const onHit = vi.fn()
    const cached = withCache(fn, memCache(), 'model-x', onHit)
    const a1 = await cached(msgsA)
    const a2 = await cached(msgsA)
    expect(a1).toEqual(ok)
    expect(a2).toMatchObject(ok)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(onHit).toHaveBeenCalledTimes(1)
  })

  it('misses for different messages', async () => {
    const fn = vi.fn(async () => ok)
    const cached = withCache(fn, memCache(), 'model-x')
    await cached(msgsA)
    await cached(msgsB)
    expect(fn).toHaveBeenCalledTimes(2)
  })
})

describe('semantic request caching', () => {
  it('ignores timestamps while preserving request content', async () => {
    const { userMessage } = await import('../src/attachments')
    const fn = vi.fn(async () => ok)
    const cached = withCache(fn, memCache(), 'model')
    await cached([userMessage('same question', undefined, 1)])
    const hit = await cached([userMessage('same question', undefined, 2)])
    expect(fn).toHaveBeenCalledTimes(1)
    expect(hit.usage).toMatchObject({ totalTokens: 0, localCacheHit: true })
  })

  it('separates all response-affecting configuration and tool schemas', async () => {
    const { requestFingerprint } = await import('../src/model-request')
    const { loadConfig } = await import('../src/config')
    const { z } = await import('zod')
    const config = loadConfig({ DEEPSEEK_API_KEY: 'secret' })
    const tools = { t: { name: 't', description: 'tool', parameters: z.object({ a: z.string() }), run: () => '' } }
    const base = requestFingerprint(config, tools)
    expect(base).not.toContain('secret')
    for (const patch of [{ temperature: 1 }, { baseURL: 'https://other/v1' }, { apiKey: 'other' }, { model: 'other' }, { protocol: 'responses' as const }, { maxOutputTokens: 12 }, { nativeSearch: { kind: 'enable-flag' as const } }]) {
      expect(requestFingerprint({ ...config, ...patch }, tools)).not.toBe(base)
    }
    expect(requestFingerprint(config, { t: { ...tools.t, parameters: z.object({ b: z.number() }) } })).not.toBe(base)
  })

  it('does not cache tools, time-sensitive inputs, or disabled requests', async () => {
    const result = { text: '', toolCalls: [{ id: '1', name: 'write_file', args: {} }] }
    const fn = vi.fn(async () => result)
    const cached = withCache(fn, memCache(), 'm')
    await cached(msgsA); await cached(msgsA)
    expect(fn).toHaveBeenCalledTimes(2)
    const text = vi.fn(async () => ok)
    const current = withCache(text, memCache(), 'm')
    await current([{ role: 'user', content: '今天的天气' }]); await current([{ role: 'user', content: '今天的天气' }])
    const disabled = withCache(text, memCache(), 'm', undefined, { enabled: false })
    await disabled(msgsA); await disabled(msgsA)
    expect(text).toHaveBeenCalledTimes(4)
  })

  it('expires disk entries and preserves successful answers on write failure', async () => {
    let time = 100
    const ttlDir = await mkdtemp(join(tmpdir(), 'sa-cache-ttl-'))
    const cache = createDiskCache(ttlDir, { ttlMs: 50, now: () => time })
    await cache.set('ttl', ok)
    expect(await cache.get('ttl')).toEqual(ok)
    time = 151
    expect(await cache.get('ttl')).toBeUndefined()
    await rm(ttlDir, { recursive: true, force: true })
    const report = vi.fn()
    const cached = withCache(async () => ok, { get: async () => undefined, set: async () => { throw new Error('disk full') } }, 'm', undefined, { onError: report })
    expect(await cached(msgsA)).toEqual(ok)
    expect(report).toHaveBeenCalledOnce()
  })
})
