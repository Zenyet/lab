import { homedir } from 'node:os'
import { join } from 'node:path'
import { JEV_DEFAULTS, JEV_KEYS, decisionSettingError, type DecisionMode } from './settings'
export interface DecisionConfig {
  apiKey: string; baseURL: string; model: string; verifyMode: DecisionMode; memoryMode: DecisionMode
  timeoutMs: number; runBudgetUsd: number; totalBudgetUsd: number; directory: string; error?: string
}
export function loadDecisionConfig(env: Record<string, string | undefined> = process.env): DecisionConfig {
  const values: Record<string, string> = { ...JEV_DEFAULTS, TYPESAFE_API_KEY: '' }
  let error: string | undefined
  for (const key of JEV_KEYS) {
    if (env[key]?.trim()) values[key] = env[key]!.trim()
    error ??= decisionSettingError(key, values[key])
  }
  if (Number(values.JEV_RUN_BUDGET_USD) > Number(values.JEV_TOTAL_BUDGET_USD)) error ??= '单次预算不能高于累计预算'
  return {
    apiKey: values.TYPESAFE_API_KEY, baseURL: values.TYPESAFE_BASE_URL.replace(/\/$/, ''), model: values.TYPESAFE_DEFAULT_MODEL,
    verifyMode: values.JEV_VERIFY_MODE as DecisionMode, memoryMode: values.JEV_MEMORY_MODE as DecisionMode,
    timeoutMs: Number(values.JEV_TIMEOUT_MS), runBudgetUsd: Number(values.JEV_RUN_BUDGET_USD), totalBudgetUsd: Number(values.JEV_TOTAL_BUDGET_USD),
    directory: join(homedir(), '.smallest-agent', 'jev'), error,
  }
}
