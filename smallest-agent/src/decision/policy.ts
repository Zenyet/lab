import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { VerifyInput, Verdict } from '../verify'
import { SCHEMA_VERSION, memoryQuestion, verificationQuestion, type MemoryInput } from './questions'
import type { DecisionService } from './service'
export interface Calibration { model: string; schemaVersion: string; verifyThreshold?: number; memoryThreshold?: number; holdoutPassed: boolean }
export async function readCalibration(service: DecisionService): Promise<Calibration | undefined> {
  try {
    const c = JSON.parse(await readFile(join(service.config.directory, 'calibration.json'), 'utf8')) as Calibration
    if (c.model !== service.config.model || c.schemaVersion !== SCHEMA_VERSION || c.holdoutPassed !== true) return
    for (const n of [c.verifyThreshold, c.memoryThreshold]) if (n !== undefined && (!Number.isFinite(n) || n < 0 || n > 1)) return
    return c
  } catch { return }
}
export async function verifyWithDecision(service: DecisionService | undefined, input: VerifyInput, fallback: () => Promise<Verdict>, signal?: AbortSignal): Promise<Verdict> {
  signal?.throwIfAborted()
  if (!service || service.config.verifyMode === 'off') return fallback()
  if (service.config.verifyMode === 'shadow') {
    const [baseline] = await Promise.all([fallback(), service.decide(verificationQuestion(input), 'verify-shadow', signal)])
    signal?.throwIfAborted(); return baseline
  }
  const calibration = await readCalibration(service)
  signal?.throwIfAborted()
  if (calibration?.verifyThreshold === undefined || input.evidence.some(e => /"truncated"\s*:\s*true|内容已截断|\[.*截断.*\]|\btruncated\b/i.test(e))) return fallback()
  const result = await service.decide(verificationQuestion(input), 'verify', signal)
  signal?.throwIfAborted()
  if (result.ok && result.choice === 'supported' && result.confidence! >= calibration.verifyThreshold) return { grounded: true, issues: [], source: 'jev' }
  return fallback()
}
export async function shouldExtractWithDecision(service: DecisionService | undefined, input: MemoryInput, legacyEligible: boolean, signal?: AbortSignal): Promise<boolean> {
  signal?.throwIfAborted()
  if (!service || service.config.memoryMode === 'off') return legacyEligible
  const calibration = service.config.memoryMode === 'active' ? await readCalibration(service) : undefined
  signal?.throwIfAborted()
  if (service.config.memoryMode === 'active' && calibration?.memoryThreshold === undefined) return legacyEligible
  const result = await service.decide(memoryQuestion(input), `memory-${service.config.memoryMode}`, signal)
  signal?.throwIfAborted()
  if (service.config.memoryMode === 'shadow' || !result.ok) return legacyEligible
  return !(result.choice === 'no_new_fact' && result.confidence! >= calibration!.memoryThreshold!)
}
