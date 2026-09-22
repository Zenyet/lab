import type { DecisionCase } from './eval-cases'
import type { DecisionRecord } from './service'
export interface EvalRow { id: string; kind: DecisionCase['kind']; expected: string; result: DecisionRecord; baseline?: { label: string; elapsedMs: number; inputTokens?: number; outputTokens?: number } }
export interface Thresholds { verifyThreshold?: number; memoryThreshold?: number }
export function metrics(rows: EvalRow[], thresholds: Thresholds) {
  const verify = rows.filter(r => r.kind === 'verify'), memory = rows.filter(r => r.kind === 'memory')
  const passes = verify.filter(r => r.result.ok && r.result.choice === 'supported' && thresholds.verifyThreshold !== undefined && r.result.confidence! >= thresholds.verifyThreshold)
  const skips = memory.filter(r => r.result.ok && r.result.choice === 'no_new_fact' && thresholds.memoryThreshold !== undefined && r.result.confidence! >= thresholds.memoryThreshold)
  const supported = verify.filter(r => r.expected === 'supported').length, negative = verify.length - supported
  const keep = memory.filter(r => r.expected !== 'no_new_fact').length, discard = memory.length - keep
  const successful = rows.filter(r => r.result.ok).map(r => r.result.elapsedMs).sort((a, b) => a - b)
  const percentile = (p: number) => successful.length ? successful[Math.min(successful.length - 1, Math.ceil(p * successful.length) - 1)] : undefined
  const confusion: Record<string, number> = {}
  for (const r of rows) { const key = `${r.kind}:${r.expected}→${r.result.choice ?? r.result.reason ?? 'unavailable'}`; confusion[key] = (confusion[key] ?? 0) + 1 }
  return {
    cases: rows.length, successes: successful.length, failures: rows.length - successful.length,
    estimatedUsd: rows.reduce((n, r) => n + (r.result.estimatedUsd ?? 0), 0), unknownUsage: rows.filter(r => r.result.inputTokens === undefined).length,
    p50Ms: percentile(.5), p95Ms: percentile(.95), confusion,
    verification: { supported, negative, fastPasses: passes.length, falsePasses: passes.filter(r => r.expected !== 'supported').length, coverage: supported ? passes.filter(r => r.expected === 'supported').length / supported : 0 },
    memory: { keep, discard, skips: skips.length, missedFacts: skips.filter(r => r.expected !== 'no_new_fact').length, skipRate: discard ? skips.filter(r => r.expected === 'no_new_fact').length / discard : 0 },
  }
}
export function selectThresholds(rows: EvalRow[]): Thresholds {
  const candidates = [...new Set([1, ...rows.filter(r => r.result.ok).map(r => r.result.confidence!)])].sort((a, b) => a - b)
  const verifyThreshold = candidates.find(t => { const m = metrics(rows, { verifyThreshold: t }).verification; return m.falsePasses === 0 && m.coverage >= .4 })
  const memoryThreshold = candidates.find(t => { const m = metrics(rows, { memoryThreshold: t }).memory; return m.missedFacts === 0 && m.skipRate >= .3 })
  return { verifyThreshold, memoryThreshold }
}
