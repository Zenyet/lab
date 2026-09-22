import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, writeFile, rm, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createJsonSessionStore, decodeSession } from '../src/memory/store'
import { createRunRecorder } from '../electron/main/run-recorder'
import { runAgent } from '../src/agent'
import { userMessage } from '../src/attachments'
import { listSessions } from '../electron/main/sessions'
import { truncateAtUser } from '../electron/main/truncate'
import type { Message } from '../src/types'

const dirs: string[] = []
async function directory() { const dir = await mkdtemp(join(tmpdir(), 'sa-reliability-')); dirs.push(dir); return dir }
afterEach(async () => { await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))) })
const user = (text: string) => userMessage(text)

describe('versioned sessions', () => {
  it('migrates legacy arrays, preserving the original and stable message IDs', async () => {
    const dir = await directory()
    const old: Message[] = [{ role: 'user', content: 'old' }, { role: 'assistant', content: 'answer' }]
    await writeFile(join(dir, 's.json'), JSON.stringify(old))
    const store = createJsonSessionStore(dir)
    const input = user('new')
    const lease = await store.beginRun!('s', 'r1', input)
    expect(lease.history).toEqual(old)
    await lease.checkpoint([...old, input, { role: 'assistant', content: 'new answer' }], 'complete')
    expect(JSON.parse(await readFile(join(dir, 's.json.legacy.bak'), 'utf8'))).toEqual(old)
    const loaded = await createJsonSessionStore(dir).load('s')
    expect(loaded[2].id).toBe(input.id)
    expect(truncateAtUser(loaded, input.id!)).toEqual(old)
    expect((await listSessions(dir)).map((s) => s.id)).toEqual(['s'])
  })

  it('rejects a stale run after newer completion, editing or deletion', async () => {
    const dir = await directory()
    const store = createJsonSessionStore(dir)
    const a = await store.beginRun!('s', 'a', user('a'))
    const b = await createJsonSessionStore(dir).beginRun!('s', 'b', user('b'))
    const latest = [user('shorter but newer')]
    expect(await b.checkpoint(latest, 'complete')).toBe(true)
    expect(await a.checkpoint(Array.from({ length: 10 }, () => user('stale')), 'cancelled')).toBe(false)
    expect(await store.load('s')).toEqual(latest)
    await store.save('s', [])
    expect(await b.checkpoint(latest, 'complete')).toBe(false)
    const c = await store.beginRun!('s', 'c', user('c'))
    await store.remove!('s')
    expect(await c.checkpoint([user('revived')], 'complete')).toBe(false)
    expect(await store.load('s')).toEqual([])
  })

  it('recovers an interrupted process and does not silently hide corruption', async () => {
    const dir = await directory()
    const file = join(dir, 's.json')
    await writeFile(file, JSON.stringify({ version: 1, revision: 3, runId: 'dead-process', state: 'running', messages: [user('keep me')] }))
    const store = createJsonSessionStore(dir)
    expect((await store.load('s')).at(-1)?.content).toContain('上次运行已中断')
    expect(decodeSession(await readFile(file, 'utf8')).state).toBe('interrupted')
    await writeFile(file, '{broken')
    await expect(store.load('s')).rejects.toThrow('.bak')
    await expect(store.save('s', [])).rejects.toThrow()
    expect(await readFile(`${file}.bak`, 'utf8')).toContain('keep me')
  })

  it('leaves the current file readable if backup replacement fails', async () => {
    const dir = await directory()
    const store = createJsonSessionStore(dir)
    await store.save('s', [user('original')])
    await mkdir(join(dir, 's.json.bak'))
    await expect(store.save('s', [user('replacement')])).rejects.toThrow()
    expect((await store.load('s'))[0].content).toBe('original')
  })
})

describe('run persistence', () => {
  it('keeps full history while the model receives a compacted view', async () => {
    const dir = await directory()
    const store = createJsonSessionStore(dir)
    const old = [user('original long question'), { role: 'assistant' as const, content: 'original long answer' }]
    await store.save('s', old)
    const recorder = await createRunRecorder(store, 's', user('next'), (e) => { throw e })
    await runAgent('next', {
      config: { systemPrompt: 'sys', maxTurns: 2 }, tools: {},
      history: recorder.history, user: recorder.user,
      compact: async (messages) => [messages[0], { role: 'user', content: 'summary' }, messages.at(-1)!],
      callModel: async (messages) => { expect(messages.some((m) => m.content === old[0].content)).toBe(false); return { text: 'done', toolCalls: [] } },
      onCheckpoint: (messages, context) => recorder.checkpoint(messages.filter((m) => m.role !== 'system'), context),
      onComplete: (messages, context) => recorder.complete(messages.filter((m) => m.role !== 'system'), context?.filter((m) => m.role !== 'system')),
    })
    await recorder.finish('complete')
    expect((await store.load('s')).map((m) => m.content)).toEqual(['original long question', 'original long answer', 'next', 'done'])
    const record = decodeSession(await readFile(join(dir, 's.json'), 'utf8'))
    expect(record.context?.some((m) => m.content === 'summary')).toBe(true)
    expect(record.messages.some((m) => m.content === 'summary')).toBe(false)
  })

  it('freezes cancelled content before the next run loads; late completion cannot overwrite it', async () => {
    const dir = await directory(); const store = createJsonSessionStore(dir)
    const report = vi.fn()
    const a = await createRunRecorder(store, 's', user('a'), report)
    a.delta('partial')
    const flush = a.finish('cancelled')
    a.delta('late')
    await flush
    const b = await createRunRecorder(store, 's', user('b'), report)
    expect(b.history.at(-1)?.content).toContain('partial')
    expect(b.history.at(-1)?.content).not.toContain('late')
    await b.complete([...b.history, b.user, { role: 'assistant', content: 'b complete' }])
    await a.complete([user('stale')])
    expect((await store.load('s')).at(-1)?.content).toBe('b complete')
    expect(report).not.toHaveBeenCalled()
  })

  it('stores failed streaming output and exposes persistence failures', async () => {
    const dir = await directory(); const store = createJsonSessionStore(dir)
    const report = vi.fn()
    const r = await createRunRecorder(store, 's', user('q'), report)
    r.delta('partial response')
    await r.finish('failed')
    expect((await store.load('s')).at(-1)?.content).toContain('partial response')
    expect(decodeSession(await readFile(join(dir, 's.json'), 'utf8')).state).toBe('failed')
    const broken = await createRunRecorder({ load: async () => [], save: async () => { throw new Error('disk full') } }, 's', user('q'), report)
    await expect(broken.finish('failed')).rejects.toThrow('disk full')
    expect(report).toHaveBeenCalled()
  })
})

it('writes a streaming checkpoint before the response finishes', async () => {
  const dir = await directory(); const store = createJsonSessionStore(dir)
  const recorder = await createRunRecorder(store, 's', user('question'), (e) => { throw e })
  vi.useFakeTimers()
  try {
    recorder.delta('unfinished text')
    await vi.advanceTimersByTimeAsync(750)
    // Reads share the writer queue, so this waits for the scheduled atomic checkpoint.
    expect((await store.load('s')).at(-1)?.content).toBe('unfinished text')
    expect(decodeSession(await readFile(join(dir, 's.json'), 'utf8')).state).toBe('running')
    await recorder.finish('cancelled')
  } finally { vi.useRealTimers() }
})

it('keeps external provider observations even when its final snapshot contains only text', async () => {
  const dir = await directory(); const store = createJsonSessionStore(dir)
  const r = await createRunRecorder(store, 'external', user('q'), (e) => { throw e })
  r.tool('external read', { path: 'file' }, 'observed content')
  r.usage({ inputTokens: 10, outputTokens: 2 })
  await r.complete([...r.history, r.user, { role: 'assistant', content: 'answer' }])
  await r.finish('complete')
  const saved = await store.load('external')
  expect(saved.find((m) => m.role === 'tool')?.content).toBe('observed content')
  expect(saved.at(-1)?.usages).toEqual([{ inputTokens: 10, outputTokens: 2 }])
})
