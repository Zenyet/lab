import { TypeSafeClient, type SystemOneRequest } from '@typesafe-ai/sdk'
import { appendFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createBudget, NANOS_PER_TOKEN, PRICE_VERSION } from './budget'
import type { DecisionConfig } from './config'
import { SCHEMA_VERSION } from './questions'
export type FailureReason = 'disabled' | 'unconfigured' | 'configuration' | 'input_too_large' | 'cancelled' | 'timeout' | 'authentication' | 'rate_limit' | 'transport' | 'invalid_response' | 'budget'
export interface DecisionRecord {
  ok: boolean; reason?: FailureReason; purpose: string; runId: string; model: string; actualModel?: string
  schemaVersion: string; priceVersion: string; elapsedMs: number; at: string
  choice?: string; confidence?: number; probabilities?: Record<string, number>; inputTokens?: number; estimatedUsd?: number
}
export interface DecisionService { config: DecisionConfig; decide(request: SystemOneRequest, purpose: string, signal?: AbortSignal): Promise<DecisionRecord> }
export type DecisionTransport = (request: SystemOneRequest, signal: AbortSignal) => Promise<unknown>
let active = 0
export function createDecisionService(config: DecisionConfig, runId: string, transport?: DecisionTransport): DecisionService {
  const budget = createBudget(config)
  return { config, async decide(request, purpose, callerSignal) {
    const start = performance.now()
    const record: DecisionRecord = { ok: false, purpose, runId, model: config.model, schemaVersion: SCHEMA_VERSION, priceVersion: PRICE_VERSION, elapsedMs: 0, at: new Date().toISOString() }
    let reservation: string | undefined, sent = false, acquired = false
    const controller = new AbortController()
    const cancel = () => controller.abort(callerSignal?.reason)
    callerSignal?.addEventListener('abort', cancel, { once: true })
    if (callerSignal?.aborted) cancel()
    const timer = setTimeout(() => controller.abort(new Error('deadline')), config.timeoutMs || 2000)
    let phase: FailureReason = 'transport'
    try {
      if (config.error) { record.reason = 'configuration'; return record }
      if (!config.apiKey) { record.reason = 'unconfigured'; return record }
      // A byte cap is conservative for this text-only request, not a token estimate.
      if (Buffer.byteLength(JSON.stringify(request), 'utf8') > 24_000) { record.reason = 'input_too_large'; return record }
      while (active >= 4) await delay(10, undefined, { signal: controller.signal })
      controller.signal.throwIfAborted(); active++; acquired = true
      phase = 'budget'; reservation = await budget.reserve(runId, controller.signal)
      controller.signal.throwIfAborted()
      phase = 'transport'
      const send = transport ?? ((body, signal) => new TypeSafeClient({ apiKey: config.apiKey, baseURL: config.baseURL, defaultModel: config.model, timeout: config.timeoutMs, retry: { maxRetries: 0 }, logLevel: 'off' }).systemOne(body, { signal }))
      sent = true
      const raw = await send({ ...request, model: config.model }, controller.signal) as any
      // Account for delivered usage even if the prediction is invalid or arrives after cancellation.
      if (Number.isSafeInteger(raw?.usage?.input_tokens) && raw.usage.input_tokens >= 0 && raw.usage.input_tokens <= 65_536) {
        phase = 'budget'; await budget.settle(reservation, raw.usage.input_tokens)
        record.inputTokens = raw.usage.input_tokens; record.estimatedUsd = raw.usage.input_tokens * NANOS_PER_TOKEN / 1e9
      }
      controller.signal.throwIfAborted(); phase = 'invalid_response'
      record.actualModel = typeof raw?.model === 'string' ? raw.model : undefined
      const answer = raw?.answers?.decision
      const question = request.questions.decision
      const labels = question?.type === 'choice' ? Object.keys(question.criteria) : []
      const probability = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1
      if (raw?.model !== config.model || answer?.type !== 'choice' || !labels.includes(answer.choice)
        || !probability(answer.confidence) || !answer.probabilities || Object.keys(answer.probabilities).length !== labels.length
        || labels.some(k => !probability(answer.probabilities[k]))
        || Math.abs(labels.reduce((n, k) => n + answer.probabilities[k], 0) - 1) > 0.02) throw new Error('invalid')
      record.ok = true; record.choice = answer.choice; record.confidence = answer.confidence; record.probabilities = answer.probabilities
      return record
    } catch (e) {
      const status = (e as { status?: number }).status
      record.reason = callerSignal?.aborted ? 'cancelled' : controller.signal.aborted ? 'timeout'
        : status === 401 || status === 403 ? 'authentication' : status === 429 ? 'rate_limit' : phase
      return record
    } finally {
      clearTimeout(timer); callerSignal?.removeEventListener('abort', cancel)
      if (acquired) active--
      if (reservation && !sent) await budget.release(reservation).catch(() => {})
      record.elapsedMs = Math.round(performance.now() - start)
      // Audit metadata only: no prompts, secrets, responses, file paths or fact values.
      if (reservation) {
        try { await mkdir(config.directory, { recursive: true, mode: 0o700 }); await appendFile(join(config.directory, 'decisions.jsonl'), JSON.stringify(record) + '\n', { mode: 0o600 }) } catch { /* Ledger remains the authoritative cost record. */ }
      }
    }
  } }
}
