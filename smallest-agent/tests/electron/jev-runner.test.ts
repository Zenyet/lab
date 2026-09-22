import { describe, expect, it, vi } from 'vitest'
import { createAgentRunner, type RunnerDeps } from '../../electron/main/agent-runner'
import { createApprovalGate } from '../../electron/main/approval'
import { loadConfig } from '../../src/config'
import { loadDecisionConfig } from '../../src/decision/config'
import type { DecisionService, DecisionRecord } from '../../src/decision/service'
import { chatReducer, emptySession } from '../../electron/renderer/src/chat-reducer'
const deferred = <T,>() => { let resolve!: (t: T) => void; const promise = new Promise<T>(r => { resolve = r }); return { promise, resolve } }
const record: DecisionRecord = { ok: true, choice: 'supported', confidence: .99, model: 'jev-1.13.0', schemaVersion: '', priceVersion: '', runId: '', purpose: '', at: '', elapsedMs: 1 }
function harness(service: DecisionService) {
  const remembered = vi.fn(), extract = vi.fn(async () => [{ key: 'location', value: '深圳', scope: 'global' as const }]), verdict = vi.fn()
  const deps: RunnerDeps = {
    loadConfig: () => loadConfig({ DEEPSEEK_API_KEY: 'offline-test' }), makeSessionStore: () => ({ load: async () => [], save: async () => {} }),
    buildCallModel: () => async () => ({ text: '', toolCalls: [] }), makeSummarize: () => async () => '', verify: async () => ({ grounded: true, issues: [] }),
    registry: {}, gate: createApprovalGate(), makeDecision: () => service,
    runAgent: async (_input, d) => { d.onTurn?.({ turn: 1, result: { text: '', toolCalls: [] }, toolResults: [{ name: 'read_file', args: {}, output: 'evidence' }] }); await d.onComplete?.([{ role: 'assistant', id: 'answer', content: 'answer' }]); return 'answer' },
    emit: { chunk: () => {}, toolCall: () => {}, complete: () => {}, verdict, error: () => {}, cancelled: () => {}, cacheHit: () => {}, approvalRequest: () => {} },
    facts: { getAll: () => [{ key: 'private', value: 'another-project', scope: 'project:/other', updatedAt: 1 }, { key: 'name', value: 'local', scope: 'global', updatedAt: 1 }], remember: remembered, forget: () => {} },
    makeExtract: () => extract,
  }
  return { deps, runner: createAgentRunner(deps), extract, remembered, verdict }
}
describe('Jev postprocessing integration', () => {
  it('shadow includes short input without newly writing memory and isolates project facts', async () => {
    const decide = vi.fn(async () => record)
    const h = harness({ config: { ...loadDecisionConfig({}), verifyMode: 'off', memoryMode: 'shadow' }, decide })
    await h.runner.run('s', '我住深圳')
    expect(decide).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(decide.mock.calls)).not.toContain('another-project')
    expect(h.extract).not.toHaveBeenCalled(); expect(h.remembered).not.toHaveBeenCalled()
  })
  it('cancels background work after the foreground lock has been released', async () => {
    const entered = deferred<void>(), finish = deferred<DecisionRecord>()
    let signal: AbortSignal | undefined
    const h = harness({ config: { ...loadDecisionConfig({}), verifyMode: 'shadow' }, decide: async (_r, _p, s) => { signal = s; entered.resolve(); return finish.promise } })
    const pending = h.runner.run('s', '这是一段足够长的用户请求内容')
    await entered.promise
    expect(h.runner.isBusy('s')).toBe(false)
    expect(h.runner.cancel('s')).toBe(true); expect(signal?.aborted).toBe(true)
    finish.resolve(record); await pending
    expect(h.verdict).not.toHaveBeenCalled(); expect(h.extract).not.toHaveBeenCalled(); expect(h.remembered).not.toHaveBeenCalled()
  })
  it('starting a newer turn aborts the previous background job', async () => {
    const entered = deferred<void>(), finish = deferred<DecisionRecord>()
    let signal: AbortSignal | undefined, calls = 0
    const h = harness({ config: { ...loadDecisionConfig({}), verifyMode: 'shadow' }, decide: async (_r, _p, s) => { if (++calls === 1) { signal = s; entered.resolve(); return finish.promise } return record } })
    const first = h.runner.run('s', '第一轮'); await entered.promise
    await h.runner.run('s', '第二轮'); expect(signal?.aborted).toBe(true)
    finish.resolve(record); await first
    expect(h.verdict).toHaveBeenCalledTimes(1)
  })
  it('does not apply a late verdict to a different assistant message', () => {
    const state = { s: { ...emptySession(), messages: [{ id: 'new', role: 'assistant' as const, content: 'new', streaming: false, tools: [] }] } }
    const next = chatReducer(state, { type: 'verdict', event: { sessionId: 's', messageId: 'old', grounded: true, issues: [], source: 'jev' } })
    expect(next.s.messages[0].verdict).toBeUndefined()
    const empty = { s: emptySession() }
    const stale = chatReducer(empty, { type: 'verdict', event: { sessionId: 's', messageId: 'old', grounded: true, issues: [] } })
    expect(stale.s.messages).toHaveLength(0)
  })
})
