import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { createContextManager, repairToolPairs } from '../src/memory/context'
import { estimateTokens } from '../src/memory/compact'
import { makeSummarizer } from '../src/memory/summarize'
import { loadConfig } from '../src/config'
import { runAgent } from '../src/agent'
import type { Message } from '../src/types'

const config = { ...loadConfig({ DEEPSEEK_API_KEY: 'test' }), maxContextTokens: 2000, keepRecent: 2 }

describe('per-call context budget', () => {
  it('budgets each model call, pages large results and preserves the full transcript', async () => {
    const original = '文'.repeat(20000)
    const tools = { read_file: { name: 'read_file', description: 'read', parameters: z.object({}), run: () => original } }
    const notify = vi.fn()
    const manager = createContextManager(config, tools, async () => 'summary', { onCompact: notify })
    let calls = 0
    let transcript: Message[] = []
    await runAgent('read and summarize', {
      config, tools: manager.registry, compact: manager.compact,
      callModel: async (messages) => {
        expect(manager.estimateRequestTokens(messages)).toBeLessThanOrEqual(manager.inputBudget)
        calls++
        if (calls === 1) return { text: '', toolCalls: [{ id: 't', name: 'read_file', args: {} }] }
        const text = messages.find((m) => m.role === 'tool')!.content
        expect(text).toContain('结果已截断')
        const id = text.match(/id:"([^"]+)"/)![1]
        const page = await manager.registry.read_context_result.run({ id, offset: 1000 }) as { text: string }
        expect(page.text).toBe(original.slice(1000, 1375))
        return { text: 'done', toolCalls: [] }
      },
      onComplete: (messages) => { transcript = messages },
    })
    expect(calls).toBe(2)
    expect(notify).toHaveBeenCalled()
    expect(transcript.find((m) => m.role === 'tool')?.content).toContain(original)
  })

  it('preserves the current question while summarizing older turns', async () => {
    const manager = createContextManager(config, {}, async () => '简短摘要')
    const messages: Message[] = [{ role: 'system', content: 'sys' }, { role: 'user', content: '旧'.repeat(3000) }, { role: 'assistant', content: 'old answer' }, { role: 'user', content: 'current question' }]
    const result = await manager.compact(messages)
    expect(result.at(-1)?.content).toBe('current question')
    expect(result.some((m) => m.content.includes('简短摘要'))).toBe(true)
    expect(messages[1].content).toHaveLength(3000)
  })

  it('rejects oversized input, empty summaries and ineffective summaries before a model call', async () => {
    const huge: Message[] = [{ role: 'user', content: '文'.repeat(10000) }]
    const model = vi.fn()
    const manager = createContextManager(config, {}, async () => '')
    await expect(runAgent(huge[0].content, { config, tools: {}, compact: manager.compact, callModel: model })).rejects.toThrow('预算不足')
    expect(model).not.toHaveBeenCalled()
    const history: Message[] = [{ role: 'user', content: '旧'.repeat(3000) }, { role: 'assistant', content: 'old' }, { role: 'user', content: 'new' }]
    await expect(manager.compact(history)).rejects.toThrow('摘要为空')
    await expect(createContextManager(config, {}, async () => '文'.repeat(10000)).compact(history)).rejects.toThrow('未能有效缩减')
  })

  it('counts text attachments and tool arguments, with explicit allowances for binary content', () => {
    const text = '文'.repeat(1000)
    expect(estimateTokens([{ role: 'user', content: '', contentParts: [{ type: 'file', mimeType: 'text/plain', filename: 'a.txt', data: `data:text/plain;base64,${Buffer.from(text).toString('base64')}` }] }])).toBeGreaterThan(1000)
    expect(estimateTokens([{ role: 'assistant', content: '', toolCalls: [{ id: 'a', name: 't', args: { text } }] }])).toBeGreaterThan(1000)
    expect(estimateTokens([{ role: 'user', content: '', contentParts: [{ type: 'file', mimeType: 'application/pdf', filename: 'a.pdf', data: 'data:application/pdf;base64,YQ==' }] }])).toBe(32768)
  })

  it('repairs interrupted tool groups without inventing successful results', () => {
    const messages: Message[] = [{ role: 'assistant', content: '', toolCalls: [{ id: 'a', name: 't', args: {} }, { id: 'b', name: 't', args: {} }] }, { role: 'tool', content: 'ok', name: 't', toolCallId: 'a' }, { role: 'user', content: 'continue' }]
    const repaired = repairToolPairs(messages)
    expect(repaired.map((m) => m.role)).toEqual(['assistant', 'tool', 'tool', 'user'])
    expect(repaired[2].content).toContain('结果未知')
  })

  it('cancels an in-flight summary and bounds its request size', async () => {
    const controller = new AbortController()
    let started!: () => void
    const ready = new Promise<void>((resolve) => { started = resolve })
    const summarize = makeSummarizer(async (_messages, signal) => {
      started()
      return new Promise((_resolve, reject) => signal!.addEventListener('abort', () => reject(signal!.reason), { once: true }))
    })
    const pending = summarize([{ role: 'user', content: 'old' }], controller.signal)
    await ready; controller.abort()
    await expect(pending).rejects.toThrow()
    const model = vi.fn()
    await expect(makeSummarizer(model, 100)([{ role: 'user', content: '文'.repeat(200) }])).rejects.toThrow('摘要输入超过预算')
    expect(model).not.toHaveBeenCalled()
  })
})
