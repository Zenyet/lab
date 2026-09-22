import { useEffect, useRef, useState } from 'react'
import { JEV_DEFAULTS, JEV_KEYS } from '../../../../../src/decision/settings'
import type { DecisionStatus } from '../../../../../src/decision/status'
import type { SettingsStatus } from '../../../../shared/settings'
import { api } from '../../api'
import { SettingsButton, SettingsDisclosure, SettingsSelect } from './SettingsControls'
import { SaveActions, SettingField } from './SettingField'
import type { SettingsDraft } from './useSettingsDraft'
import { JevPlayground } from './JevPlayground'

export function JevSettings({ form, status }: { form: SettingsDraft; status?: SettingsStatus }) {
  const [result, setResult] = useState<DecisionStatus>()
  const [busy, setBusy] = useState<'connection' | 'playground' | null>(null)
  const [loading, setLoading] = useState(true)
  const [statusError, setStatusError] = useState('')
  const [error, setError] = useState('')
  const version = useRef(0)
  const signature = JEV_KEYS.map(key => form.saved[key] ?? '').join('\0')
  const refreshStatus = async () => {
    const current = ++version.current
    setResult(undefined)
    setLoading(true); setStatusError(''); setError('')
    try {
      const value = await api.getJevStatus()
      if (version.current === current) setResult(value)
    } catch {
      if (version.current === current) setStatusError('无法读取 Jev 状态，请完全退出并重新启动桌面应用；若已重启，可重新读取状态。')
    } finally {
      if (version.current === current) setLoading(false)
    }
  }
  useEffect(() => {
    void refreshStatus()
    return () => { version.current++ }
  }, [signature])
  const field = (name: string) => <SettingField key={name} name={name} form={form} inherited={status?.inheritedKeys.includes(name)} effectiveValue={name.endsWith('_API_KEY') ? undefined : status?.effective?.[name]} />
  const check = async () => {
    const current = ++version.current
    setBusy('connection'); setError('')
    try { const value = await api.checkJev(); if (current === version.current) setResult(value) }
    catch { if (current === version.current) setError('无法检查 Jev 连接，请重试') }
    finally { setBusy(null) }
  }
  return <section className="st-settings-group" aria-label="Jev 辅助判断">
    <div className="st-section-head"><h3>Jev 辅助判断</h3><span className="st-badge">{loading ? '读取中…' : statusError ? '状态不可用' : result?.configured ? '已配置' : '未配置'}</span></div>
    <p className="st-hint">辅助核查答案和筛选长期记忆。影子测试只记录判断，原有逻辑继续决定结果。</p>
    {field('TYPESAFE_API_KEY')}{field('TYPESAFE_DEFAULT_MODEL')}
    {(['JEV_VERIFY_MODE', 'JEV_MEMORY_MODE'] as const).map(name => <div className="st-field" key={name}>
      <span>{name === 'JEV_VERIFY_MODE' ? '答案核查' : '记忆筛选'}</span>
      <SettingsSelect aria-label={name === 'JEV_VERIFY_MODE' ? '答案核查' : '记忆筛选'} value={form.values[name] || status?.effective?.[name] || JEV_DEFAULTS[name]}
        onValueChange={value => form.set(name, value)} options={[{ value: 'off', label: '关闭' }, { value: 'shadow', label: '影子测试' }, { value: 'active', label: '正式启用' }]} />
    </div>)}
    <p className="st-hint">正式模式需要通过本机评估；未取得有效阈值时沿用原有逻辑。核查：{result?.calibrated.verify ? '已验证' : '待评估'} · 记忆：{result?.calibrated.memory ? '已验证' : '待评估'}</p>
    <SettingsDisclosure className="st-details" title="Jev 预算与连接选项">
      {['TYPESAFE_BASE_URL', 'JEV_TIMEOUT_MS', 'JEV_RUN_BUDGET_USD', 'JEV_TOTAL_BUDGET_USD'].map(field)}
      <p className="st-hint">清空并保存后使用启动环境或默认值；两个模式需选择“关闭”才会停用。重启和更换 Key 不重置本地累计消费。</p>
    </SettingsDisclosure>
    <SaveActions names={[...JEV_KEYS]} form={form} title="保存 Jev 配置" />
    <JevPlayground configurationKey={signature} busy={busy === 'playground'}
      disabled={Boolean(busy) || loading || form.pending > 0 || JEV_KEYS.some(form.dirty) || !result?.configured}
      onBusy={value => setBusy(value ? 'playground' : null)}
      onResult={value => setResult(previous => ({ ...value, lastCheck: previous?.lastCheck, message: previous?.message ?? '已配置' }))} />
    <div className="st-actions"><SettingsButton type="button" className="st-button" disabled={Boolean(busy) || loading || form.pending > 0 || JEV_KEYS.some(form.dirty) || !result?.configured} onClick={() => void check()}>{busy === 'connection' ? '检查中…' : '检查 Jev 连接'}</SettingsButton><span className="st-hint">发送一次固定样例，会产生少量用量。</span></div>
    {JEV_KEYS.some(form.dirty) && <p className="st-hint">请先保存 Jev 配置，再检查连接。</p>}
    {statusError && <div className="st-actions"><p role="alert" className="st-error">{statusError}</p><SettingsButton type="button" className="st-button" disabled={Boolean(busy) || loading} onClick={() => void refreshStatus()}>重新读取 Jev 状态</SettingsButton></div>}
    {result && <div role="status" className="st-hint">{result.message}
      {result.lastCheck && <p>{result.lastCheck.actualModel ?? result.model} · {result.lastCheck.elapsedMs}ms · {result.lastCheck.inputTokens ?? '未知'} 输入 tokens · {result.lastCheck.estimatedUsd === undefined ? '费用待核对' : `$${result.lastCheck.estimatedUsd.toFixed(6)}`}</p>}
      {result.budget && <p>本地累计 ${result.budget.spentUsd.toFixed(6)}（含待核对 ${result.budget.pendingUsd.toFixed(6)}）· 可用预算 ${result.budget.remainingUsd.toFixed(4)}。此处不是账户余额。</p>}
    </div>}
    {error && <p role="alert" className="st-error">{error}</p>}
  </section>
}
