import { useEffect, useRef, useState } from 'react'
import { JEV_PLAYGROUND_MAX_LENGTH, JEV_SCENARIOS } from '../../../../../src/decision/playground'
import type { DecisionStatus } from '../../../../../src/decision/status'
import { api } from '../../api'
import { SettingsButton, SettingsSelect, SettingsTextarea } from './SettingsControls'

export function JevPlayground({ disabled, busy, configurationKey, onBusy, onResult }: {
  disabled: boolean; busy: boolean; configurationKey: string
  onBusy: (busy: boolean) => void; onResult: (status: DecisionStatus) => void
}) {
  const [scenarioId, setScenarioId] = useState<string>(JEV_SCENARIOS[0].id)
  const [text, setText] = useState<string>(JEV_SCENARIOS[0].example)
  const [result, setResult] = useState<DecisionStatus>()
  const [error, setError] = useState('')
  const version = useRef(0), inFlight = useRef(false)
  const scenario = JEV_SCENARIOS.find(item => item.id === scenarioId)!
  const clearResult = () => { version.current++; setResult(undefined); setError('') }
  useEffect(() => {
    clearResult()
    return () => { version.current++ }
  }, [configurationKey])
  const judge = async () => {
    if (disabled || inFlight.current || !text.trim() || text.length > JEV_PLAYGROUND_MAX_LENGTH) return
    const current = ++version.current
    inFlight.current = true; onBusy(true); setResult(undefined); setError('')
    try {
      const value = await api.judgeJev({ scenarioId, text: text.trim() })
      if (current === version.current) { setResult(value); onResult(value) }
    } catch {
      if (current === version.current) setError('暂时无法体验 Jev。若刚更新应用，请完全退出并重新启动后重试。')
    } finally { inFlight.current = false; onBusy(false) }
  }
  const decision = result?.lastCheck
  const label = scenario.options.find(option => option.value === decision?.choice)?.label
  return <section className="st-surface st-pad st-stack" aria-label="Jev 场景体验">
    <div className="st-section-head"><h4>Jev 场景体验</h4><span className="st-badge">一句话试试</span></div>
    <p className="st-hint">输入一段日常文字，直接查看 Jev 的判断。每次点击发送一次请求，共用上方预算；两项辅助功能关闭时也可体验。</p>
    <SettingsSelect aria-label="Jev 体验场景" value={scenarioId} disabled={busy}
      options={JEV_SCENARIOS.map(item => ({ value: item.id, label: item.label }))}
      onValueChange={value => { setScenarioId(value); setText(JEV_SCENARIOS.find(item => item.id === value)!.example); clearResult() }} />
    <p className="st-hint">{scenario.description}</p>
    <label htmlFor="jev-playground-input">你想判断的文字</label>
    <SettingsTextarea id="jev-playground-input" rows={3} maxLength={JEV_PLAYGROUND_MAX_LENGTH} value={text} disabled={busy}
      onChange={event => { setText(event.target.value); clearResult() }} />
    <div className="st-actions">
      <SettingsButton className="st-button st-primary" disabled={disabled || !text.trim() || text.length > JEV_PLAYGROUND_MAX_LENGTH} onClick={() => void judge()}>{busy ? 'Jev 判断中…' : '让 Jev 判断'}</SettingsButton>
      <SettingsButton className="st-button st-quiet" disabled={busy} onClick={() => { setText(scenario.example); clearResult() }}>填入示例</SettingsButton>
      <span className="st-hint">{text.length}/{JEV_PLAYGROUND_MAX_LENGTH}</span>
    </div>
    {decision?.ok && <div className="st-stack" role="status" aria-label="Jev 判断结果">
      <strong>判断：{label}</strong>
      <span className="st-hint">模型置信度：{((decision.confidence ?? 0) * 100).toFixed(1)}% · 置信度不代表正确率。</span>
      <div aria-label="各选项概率">{scenario.options.map(option => <div className="st-row" key={option.value}>
        <span className="st-grow">{option.label}</span><span>{((decision.probabilities?.[option.value] ?? 0) * 100).toFixed(1)}%</span>
      </div>)}</div>
    </div>}
    {result && !decision?.ok && <p role="alert" className="st-error">{result.message}</p>}
    {decision && <p className="st-hint">{decision.actualModel ?? result!.model} · {decision.elapsedMs}ms · {decision.inputTokens ?? '未知'} 输入 tokens · {decision.estimatedUsd === undefined ? '费用待核对' : `估算 $${decision.estimatedUsd.toFixed(6)}`}</p>}
    {error && <p role="alert" className="st-error">{error}</p>}
  </section>
}
