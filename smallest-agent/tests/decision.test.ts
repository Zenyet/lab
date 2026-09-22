import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createBudget, RESERVATION } from '../src/decision/budget'
import { loadDecisionConfig } from '../src/decision/config'
import { createDecisionService } from '../src/decision/service'
import { verificationQuestion, memoryQuestion, SCHEMA_VERSION } from '../src/decision/questions'
import { shouldExtractWithDecision, verifyWithDecision } from '../src/decision/policy'
import { decisionCases } from '../src/decision/eval-cases'
import { metrics, selectThresholds } from '../src/decision/evaluation'
import { decisionEnv } from '../src/decision/settings'
import { JEV_SCENARIOS, JEV_PLAYGROUND_MAX_LENGTH } from '../src/decision/playground'
import { runDecisionPlayground } from '../src/decision/status'

const directories: string[] = []
async function setup() {
  const directory = await mkdtemp(join(tmpdir(), 'jev-test-')); directories.push(directory)
  return { ...loadDecisionConfig({ TYPESAFE_API_KEY: 'test-secret' }), directory }
}
const input = { question: '颜色？', answer: '蓝色', evidence: ['颜色是蓝色'] }
const request = verificationQuestion(input)
function response(choice = 'supported', confidence = .98, tokens = 100) {
  const labels = Object.keys(request.questions.decision.criteria)
  return { model: 'jev-1.13.0', usage: { input_tokens: tokens, output_tokens: 0 }, answers: { decision: { type: 'choice', choice, confidence,
    probabilities: Object.fromEntries(labels.map(k => [k, k === choice ? .99 : .01 / 3])) } } }
}
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllGlobals(); await Promise.all(directories.splice(0).map(d => rm(d, { recursive: true, force: true }))) })

describe('Jev everyday playground', () => {
  it.each(JEV_SCENARIOS)('sends only the typed text and $label criteria, even with both modes off', async scenario => {
    const config = await setup()
    const labels = scenario.options.map(option => option.value)
    const send = vi.fn(async () => ({ model: config.model, usage: { input_tokens: 60 }, answers: { decision: {
      type: 'choice', choice: labels[0], confidence: .95,
      probabilities: Object.fromEntries(labels.map((label, i) => [label, i === 0 ? .97 : .03 / (labels.length - 1)])),
    } } }))
    const result = await runDecisionPlayground(config, { scenarioId: scenario.id, text: scenario.example, history: 'must not be sent', apiKey: 'must not be used' }, send)
    expect(send).toHaveBeenCalledTimes(1)
    const sent = (send.mock.calls[0] as unknown as [any])[0]
    expect(sent.state).toEqual({ text: scenario.example })
    expect(Object.keys(sent.questions.decision.criteria)).toEqual(labels)
    expect(result).toMatchObject({ configured: true, message: '判断完成', lastCheck: { ok: true, purpose: `playground-${scenario.id}`, choice: labels[0], inputTokens: 60 } })
    expect(result.budget!.spentUsd).toBeCloseTo(.00000252)
    const audit = await readFile(join(config.directory, 'decisions.jsonl'), 'utf8')
    expect(audit).not.toContain(scenario.example); expect(audit).not.toContain(config.apiKey)
  })
  it('rejects invalid scenarios and text before spending any budget', async () => {
    const config = await setup(), send = vi.fn()
    for (const input of [null, {}, { scenarioId: 'other', text: 'hello' }, { scenarioId: 'review', text: ' ' }, { scenarioId: 'review', text: 12 }, { scenarioId: 'review', text: 'a'.repeat(JEV_PLAYGROUND_MAX_LENGTH + 1) }]) {
      await expect(runDecisionPlayground(config, input, send)).rejects.toThrow()
    }
    expect(send).not.toHaveBeenCalled()
    expect((await createBudget(config).snapshot()).spentUsd).toBe(0)
  })
  it('shares the existing budget and reports a blocked request without retrying', async () => {
    const config = { ...await setup(), totalBudgetUsd: .001, runBudgetUsd: .001 }, send = vi.fn()
    expect(await runDecisionPlayground(config, { scenarioId: 'review', text: '不错' }, send)).toMatchObject({ lastCheck: { ok: false, reason: 'budget' } })
    expect(send).not.toHaveBeenCalled()
  })
})

describe('Jev transport and accounting', () => {
  it('defaults off, validates bad configuration without throwing, and merges independent settings', () => {
    expect(loadDecisionConfig({}).verifyMode).toBe('off')
    expect(loadDecisionConfig({ JEV_TIMEOUT_MS: '-2' }).error).toBeTruthy()
    expect(loadDecisionConfig({ JEV_RUN_BUDGET_USD: '3' }).error).toBeTruthy()
    expect(loadDecisionConfig({ TYPESAFE_BASE_URL: 'https://elsewhere.invalid' }).error).toBeTruthy()
    const env = decisionEnv({ TYPESAFE_API_KEY: 'environment' }, { TYPESAFE_API_KEY: '', ACTIVE_VENDOR: 'bad' })
    expect(loadDecisionConfig(env).apiKey).toBe('environment')
  })
  it('sends the official SDK wire request, settles usage, and never logs input or key', async () => {
    const c = await setup()
    const fetch = vi.fn(async () => new Response(JSON.stringify(response()), { headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetch)
    const result = await createDecisionService(c, 'run').decide(request, 'verify')
    expect(result).toMatchObject({ ok: true, inputTokens: 100, choice: 'supported' })
    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, options] = (fetch.mock.calls as unknown as [string, RequestInit][])[0]
    expect(url).toBe('https://api.typesafe.ai/v1/systemone')
    expect(JSON.parse(options.body as string)).toMatchObject({ model: 'jev-1.13.0', state: input })
    const audit = await readFile(join(c.directory, 'decisions.jsonl'), 'utf8')
    expect(audit).not.toContain(c.apiKey); expect(audit).not.toContain('蓝色')
    expect((await createBudget(c).snapshot()).spentUsd).toBeCloseTo(.0000042)
  })
  it('does not retry 429 and reserves uncertain billing', async () => {
    const c = await setup(), fetch = vi.fn(async () => new Response('{}', { status: 429 }))
    vi.stubGlobal('fetch', fetch)
    expect(await createDecisionService(c, 'run').decide(request, 'verify')).toMatchObject({ ok: false, reason: 'rate_limit' })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect((await createBudget(c).snapshot()).pendingUsd).toBe(RESERVATION / 1e9)
  })
  it.each([401, 403])('classifies authentication status %i without exposing server errors', async status => {
    const c = await setup()
    const r = await createDecisionService(c, 'run', async () => { throw Object.assign(new Error('test-secret'), { status }) }).decide(request, 'verify')
    expect(r.reason).toBe('authentication'); expect(JSON.stringify(r)).not.toContain('test-secret')
  })
  it('rejects invalid decisions but still accounts for valid usage', async () => {
    const c = await setup()
    const r = await createDecisionService(c, 'run', async () => response('made_up')).decide(request, 'verify')
    expect(r.reason).toBe('invalid_response')
    expect((await createBudget(c).snapshot()).pendingUsd).toBe(0)
  })
  it('keeps missing usage pending instead of claiming zero', async () => {
    const c = await setup(), raw: any = response(); delete raw.usage
    const r = await createDecisionService(c, 'run', async () => raw).decide(request, 'verify')
    expect(r.ok).toBe(true); expect(r.inputTokens).toBeUndefined()
    expect((await createBudget(c).snapshot()).pendingUsd).toBeGreaterThan(0)
  })
  it('stops oversized and unconfigured requests before transport', async () => {
    const c = await setup(), send = vi.fn(async () => response())
    expect((await createDecisionService({ ...c, apiKey: '' }, 'run', send).decide(request, 'verify')).reason).toBe('unconfigured')
    expect((await createDecisionService(c, 'run', send).decide(verificationQuestion({ ...input, answer: '字'.repeat(9000) }), 'verify')).reason).toBe('input_too_large')
    expect(send).not.toHaveBeenCalled()
  })
  it('cancels a request and preserves its pending charge', async () => {
    const c = await setup(), abort = new AbortController()
    const r = await createDecisionService(c, 'run', async (_body, signal) => {
      return new Promise((_resolve, reject) => { signal.addEventListener('abort', () => reject(signal.reason)); abort.abort() })
    }).decide(request, 'verify', abort.signal)
    expect(r.reason).toBe('cancelled')
    expect((await createBudget(c).snapshot()).pendingUsd).toBeGreaterThan(0)
  })
  it('times out the SDK call and does not run retries', async () => {
    const c = await setup()
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)))))
    const r = await createDecisionService({ ...c, timeoutMs: 50 }, 'run').decide(request, 'verify')
    expect(r.reason).toBe('timeout')
  })
  it('serializes simultaneous reservations across instances and persists over restart', async () => {
    const c = { ...await setup(), totalBudgetUsd: .004, runBudgetUsd: .004 }
    const attempts = await Promise.allSettled(Array.from({ length: 4 }, (_, i) => createBudget(c).reserve(`run-${i}`)))
    expect(attempts.filter(a => a.status === 'fulfilled')).toHaveLength(1)
    expect((await createBudget(c).snapshot()).requests).toBe(1)
  })
  it('enforces shared accounting across separate Node processes', async () => {
    const c = { ...await setup(), totalBudgetUsd: .004, runBudgetUsd: .004 }
    const modulePath = new URL('../src/decision/budget.ts', import.meta.url).href
    const code = `import { createBudget } from ${JSON.stringify(modulePath)}; try { await createBudget(${JSON.stringify(c)}).reserve('child'); console.log('reserved') } catch { console.log('blocked') }`
    const results = await Promise.all(Array.from({ length: 3 }, () => promisify(execFile)(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code])))
    expect(results.filter(r => r.stdout.trim() === 'reserved')).toHaveLength(1)
  })
  it('fails closed on a corrupt ledger without network traffic', async () => {
    const c = await setup(), send = vi.fn(async () => response())
    await writeFile(join(c.directory, 'ledger.json'), '{}')
    expect((await createDecisionService(c, 'run', send).decide(request, 'verify')).reason).toBe('budget')
    expect(send).not.toHaveBeenCalled()
  })
})

describe('Jev policy', () => {
  async function calibrated() {
    const c = { ...await setup(), verifyMode: 'active' as const, memoryMode: 'active' as const }
    await writeFile(join(c.directory, 'calibration.json'), JSON.stringify({ model: c.model, schemaVersion: SCHEMA_VERSION, holdoutPassed: true, verifyThreshold: .95, memoryThreshold: .95 }))
    return c
  }
  it('off makes no call and shadow preserves the existing verdict', async () => {
    const c = await setup(), send = vi.fn(async () => response())
    const baseline = { grounded: false, issues: ['baseline'] }, fallback = vi.fn(async () => baseline)
    expect(await verifyWithDecision(createDecisionService(c, 'run', send), input, fallback)).toBe(baseline)
    expect(send).not.toHaveBeenCalled()
    expect(await verifyWithDecision(createDecisionService({ ...c, verifyMode: 'shadow' }, 'run', send), input, fallback)).toBe(baseline)
    expect(send).toHaveBeenCalledTimes(1)
  })
  it('active without calibration remains on the original logic', async () => {
    const c = await setup(), send = vi.fn(async () => response()), fallback = vi.fn(async () => ({ grounded: false, issues: [] }))
    await verifyWithDecision(createDecisionService({ ...c, verifyMode: 'active' }, 'run', send), input, fallback)
    expect(send).not.toHaveBeenCalled(); expect(fallback).toHaveBeenCalledTimes(1)
  })
  it('only calibrated, confident support bypasses the LLM', async () => {
    const c = await calibrated(), fallback = vi.fn(async () => ({ grounded: false, issues: [] }))
    expect(await verifyWithDecision(createDecisionService(c, 'run', async () => response()), input, fallback)).toMatchObject({ grounded: true, source: 'jev' })
    expect(fallback).not.toHaveBeenCalled()
    await verifyWithDecision(createDecisionService(c, 'run', async () => response('supported', .6)), input, fallback)
    expect(fallback).toHaveBeenCalledTimes(1)
  })
  it('preserves short facts, skips only confident no-fact decisions and cancels without fallback', async () => {
    const c = await calibrated(), input = { userMessage: '我住深圳', answer: '', existing: [] }
    const raw = (choice: string) => ({ model: c.model, usage: { input_tokens: 5 }, answers: { decision: { type: 'choice', choice, confidence: .98, probabilities: { new_or_changed_fact: choice === 'new_or_changed_fact' ? 1 : 0, no_new_fact: choice === 'no_new_fact' ? 1 : 0, unclear: 0 } } } })
    expect(await shouldExtractWithDecision(createDecisionService(c, 'run', async () => raw('new_or_changed_fact')), input, false)).toBe(true)
    expect(await shouldExtractWithDecision(createDecisionService(c, 'run', async () => raw('no_new_fact')), input, true)).toBe(false)
    expect(await shouldExtractWithDecision(createDecisionService({ ...c, memoryMode: 'shadow' }, 'run', async () => raw('new_or_changed_fact')), input, false)).toBe(false)
    const signal = AbortSignal.abort(), fallback = vi.fn(async () => ({ grounded: true, issues: [] }))
    await expect(verifyWithDecision(createDecisionService(c, 'run'), { question: '', answer: '', evidence: [] }, fallback, signal)).rejects.toBeDefined()
    expect(fallback).not.toHaveBeenCalled()
    expect(memoryQuestion(input).state.existing).toEqual([])
  })
  it('keeps grouped cases in one split and reports false passes separately from agreement', () => {
    expect(decisionCases).toHaveLength(200)
    expect(new Set(decisionCases.map(c => c.id)).size).toBe(200)
    for (const group of new Set(decisionCases.map(c => c.group))) expect(new Set(decisionCases.filter(c => c.group === group).map(c => c.split)).size).toBe(1)
    const rows = decisionCases.filter(c => c.split === 'holdout').map(c => ({ id: c.id, kind: c.kind, expected: c.expected, result: { ok: true, choice: c.expected, confidence: .98, elapsedMs: 100, purpose: 'test', runId: 'r', at: '', model: '', schemaVersion: '', priceVersion: '' } }))
    const thresholds = selectThresholds(rows), report = metrics(rows, thresholds)
    expect(report.verification).toMatchObject({ supported: 30, negative: 30, falsePasses: 0 })
    expect(report.memory).toMatchObject({ keep: 20, discard: 20, missedFacts: 0 })
  })
})
