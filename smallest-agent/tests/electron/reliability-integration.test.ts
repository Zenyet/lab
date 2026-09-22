import { afterEach, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { createAgentRunner, makeDefaultRunnerDeps, type AgentEmitter } from '../../electron/main/agent-runner'
import { loadConfig } from '../../src/config'
import { createJsonSessionStore } from '../../src/memory/store'
import { estimateTokens } from '../../src/memory/compact'
import type { Message } from '../../src/types'

const dirs: string[] = []
afterEach(async () => { await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))) })
async function setup() { const dir = await mkdtemp(join(tmpdir(), 'sa-wire-')); dirs.push(dir); return dir }
function emitter() {
  const errors: unknown[] = []; const chunks: unknown[] = []; const completed: unknown[] = []
  const emit: AgentEmitter = { chunk: (e) => chunks.push(e), toolCall: () => {}, complete: (e) => completed.push(e), verdict: () => {}, cacheHit: () => {}, error: (e) => errors.push(e), approvalRequest: () => {}, cancelled: () => {} }
  return { emit, errors, chunks, completed }
}
function response(message: object, finish_reason = 'stop') {
  return new Response(JSON.stringify({ id: 'test', created: 1, model: 'test', object: 'chat.completion',
    choices: [{ index: 0, message: { role: 'assistant', ...message }, finish_reason }],
    usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
  }), { headers: { 'content-type': 'application/json' } })
}

it('reuses equivalent real SDK requests across sessions and isolates changed configuration', async () => {
  const dir = await setup(); const { emit, errors, completed } = emitter()
  const fetch = vi.fn(async () => response({ content: 'a cached answer' }))
  const config = { ...loadConfig({ DEEPSEEK_API_KEY: 'fixture', SESSIONS_DIR: dir, LLM_CACHE_DIR: join(dir, 'cache'), STREAM: '0', AUTO_EXTRACT_FACTS: '0' }), fetch }
  const runner = createAgentRunner(makeDefaultRunnerDeps({}, emit, () => config))
  await runner.run('a', 'Explain binary search')
  await runner.run('b', 'Explain binary search')
  expect(errors).toEqual([])
  expect(completed).toHaveLength(2)
  expect(fetch).toHaveBeenCalledTimes(1)
  const store = createJsonSessionStore(dir)
  expect((await store.load('b')).at(-1)?.usage).toMatchObject({ localCacheHit: true, totalTokens: 0 })
  config.temperature = 1
  await runner.run('c', 'Explain binary search')
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('sends bounded tool observations through the SDK while saving the original output', async () => {
  const dir = await setup(); const { emit, errors, chunks } = emitter()
  const bodies: any[] = []
  const fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)); bodies.push(body)
    return bodies.length === 1
      ? response({ content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{}' } }] }, 'tool_calls')
      : response({ content: '完成' })
  })
  const full = '文'.repeat(20000)
  const tools = { read_file: { name: 'read_file', description: 'read fixture', parameters: z.object({}), run: async () => full } }
  const config = { ...loadConfig({ DEEPSEEK_API_KEY: 'fixture', SESSIONS_DIR: dir, STREAM: '0', LLM_CACHE: '0', MAX_CONTEXT_TOKENS: '2000' }), fetch }
  const runner = createAgentRunner({ ...makeDefaultRunnerDeps(tools, emit, () => config), verify: async () => ({ grounded: true, issues: [] }) })
  await runner.run('s', '读取并总结')
  expect(errors).toEqual([])
  expect(bodies).toHaveLength(2)
  expect(bodies[1].messages.find((m: any) => m.role === 'tool').content).toContain('结果已截断')
  expect(bodies[1].max_tokens).toBe(500)
  // The adapter's final payload, including tool schemas, stays comfortably within the test budget.
  const wireMessages = bodies[1].messages.map((m: any) => ({ role: m.role, content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? ''), ...(m.tool_calls ? { toolCalls: m.tool_calls } : {}) })) as Message[]
  expect(estimateTokens(wireMessages) + estimateTokens([{ role: 'system', content: JSON.stringify(bodies[1].tools) }]) + 500).toBeLessThan(2000)
  expect((await createJsonSessionStore(dir).load('s')).find((m) => m.role === 'tool')?.content).toContain(full)
  expect(chunks.some((c: any) => c.notice?.includes('完整记录已保留'))).toBe(true)
})

it('stops a real persisted run and lets a replacement finish before the orphan returns', async () => {
  const dir = await setup(); const { emit, errors } = emitter()
  let began!: () => void; let release!: () => void
  const started = new Promise<void>((r) => { began = r })
  const blocked = new Promise<void>((r) => { release = r })
  const store = createJsonSessionStore(dir)
  const runner = createAgentRunner({
    ...makeDefaultRunnerDeps({}, emit, () => loadConfig({ DEEPSEEK_API_KEY: 'fixture', SESSIONS_DIR: dir })),
    resolveProvider: () => ({ id: 'fixture', runTurn: async (req) => {
      if (req.question === 'first') { req.emit({ kind: 'delta', text: 'partial first' }); began(); await blocked }
      await req.onComplete([...req.history, req.user!, { role: 'assistant', content: `${req.question} answer` }])
      return { answer: `${req.question} answer`, evidence: [] }
    } }),
  })
  const first = runner.run('s', 'first'); await started
  expect(runner.cancel('s')).toBe(true)
  await runner.run('s', 'second')
  release(); await first
  const history = await store.load('s')
  expect(history.some((m) => m.content.includes('partial first'))).toBe(true)
  expect(history.at(-1)?.content).toBe('second answer')
  expect(history.some((m) => m.content === 'first answer')).toBe(false)
  expect(errors).toEqual([])
})

it('retains summary usage at a tool checkpoint even when the next model request fails', async () => {
  const dir = await setup(); const { emit, errors } = emitter()
  const store = createJsonSessionStore(dir)
  await store.save('s', [{ role: 'user', content: '旧'.repeat(3200) }, { role: 'assistant', content: 'old answer' }])
  const tools = { read_file: { name: 'read_file', description: 'read', parameters: z.object({}), run: () => 'content' } }
  const config = { ...loadConfig({ DEEPSEEK_API_KEY: 'fixture', SESSIONS_DIR: dir, MAX_CONTEXT_TOKENS: '4000', KEEP_RECENT: '1' }), systemPrompt: 'sys' }
  const model = vi.fn()
    .mockResolvedValueOnce({ text: '', toolCalls: [{ id: 't', name: 'read_file', args: {} }], usage: { model: 'answer', totalTokens: 20 } })
    .mockRejectedValueOnce(new Error('model unavailable'))
  const runner = createAgentRunner({
    ...makeDefaultRunnerDeps(tools, emit, () => config),
    buildCallModel: () => model,
    makeSummarize: (_config, onUsage) => async () => {
      onUsage?.({ model: 'summary', totalTokens: 100 })
      return 'old task summary'
    },
  })
  await runner.run('s', 'read')
  expect(errors).toHaveLength(1)
  const history = await store.load('s')
  const usages = history.flatMap((m) => m.usages ?? (m.usage ? [m.usage] : []))
  expect(usages.filter((u) => u.model === 'summary')).toEqual([{ model: 'summary', totalTokens: 100 }])
  expect(history.some((m) => m.role === 'tool')).toBe(true)
})
