// Browser-safe configuration metadata shared by CLI and desktop settings.
export const JEV_DEFAULTS = {
  TYPESAFE_BASE_URL: 'https://api.typesafe.ai', TYPESAFE_DEFAULT_MODEL: 'jev-1.13.0',
  JEV_VERIFY_MODE: 'off', JEV_MEMORY_MODE: 'off', JEV_TIMEOUT_MS: '2000',
  JEV_RUN_BUDGET_USD: '0.25', JEV_TOTAL_BUDGET_USD: '1.00',
} as const
export const JEV_KEYS = ['TYPESAFE_API_KEY', ...Object.keys(JEV_DEFAULTS)] as readonly string[]
export type DecisionMode = 'off' | 'shadow' | 'active'
export function decisionSettingError(key: string, value: string): string | undefined {
  if (!value.trim()) return
  if (key.endsWith('_MODE') && JEV_KEYS.includes(key) && !['off', 'shadow', 'active'].includes(value)) return '请选择关闭、影子测试或正式启用'
  if (['JEV_TIMEOUT_MS', 'JEV_RUN_BUDGET_USD', 'JEV_TOTAL_BUDGET_USD'].includes(key)) {
    const n = Number(value)
    if (!Number.isFinite(n) || n <= 0 || (key === 'JEV_TIMEOUT_MS' && (!Number.isInteger(n) || n > 60_000))) return '请输入有效正数；超时为不超过 60000 的整数毫秒'
  }
  if (key === 'TYPESAFE_BASE_URL' && value.replace(/\/$/, '') !== 'https://api.typesafe.ai') return '当前预算仅支持官方服务 https://api.typesafe.ai'
  if (key === 'TYPESAFE_DEFAULT_MODEL' && value !== 'jev-1.13.0') return '当前价格与评估仅支持固定模型 jev-1.13.0'
}

export function decisionEnv(base: Record<string, string | undefined>, settings: Record<string, string | undefined>) {
  const env = { ...base }
  for (const key of JEV_KEYS) if (settings[key]?.trim()) env[key] = settings[key]!.trim()
  return env
}
