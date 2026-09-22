// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from '../../electron/renderer/src/App'
import type { DesktopSettings } from '../../electron/main/config-env'
import { SettingsPanel } from '../../electron/renderer/src/components/SettingsPanel'
import { api } from '../../electron/renderer/src/api'
import { validateSettingsPatch } from '../../electron/main/settings-validate'
import { buildEnv } from '../../electron/main/config-env'
import { loadDecisionConfig } from '../../src/decision/config'
import type { DecisionStatus } from '../../src/decision/status'

afterEach(() => { cleanup(); vi.restoreAllMocks() })
async function openAppSettings() {
  vi.spyOn(api, 'getRuntimeStatus').mockResolvedValue({ phase: 'ready', detail: 'ready' })
  vi.spyOn(api, 'getSettings').mockResolvedValue({})
  vi.spyOn(api, 'getSettingsStatus').mockResolvedValue({ pendingKeys: [], applied: {}, inheritedKeys: [] })
  render(<App />)
  fireEvent.click(await screen.findByRole('button', { name: '设置' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Agent 与工具' }))
  return await screen.findByLabelText('TypeSafe API Key') as HTMLInputElement
}
it('preserves the key and enables checking after the app receives saved settings', async () => {
  let settings: DesktopSettings = {}
  let settingsChanged = (_settings: DesktopSettings) => {}
  vi.spyOn(api, 'onSettingsChanged').mockImplementation(fn => { settingsChanged = fn; return () => {} })
  vi.spyOn(api, 'saveSettings').mockImplementation(async patch => {
    settings = { ...settings, ...patch }
    settingsChanged({ ...settings })
    return { ...settings }
  })
  vi.spyOn(api, 'getJevStatus').mockImplementation(async () => ({ configured: !!settings.TYPESAFE_API_KEY, model: 'jev-1.13.0', message: '状态已读取', calibrated: { verify: false, memory: false } }))
  const check = vi.spyOn(api, 'checkJev').mockResolvedValue({ configured: true, model: 'jev-1.13.0', message: '模拟连接成功', calibrated: { verify: false, memory: false } })
  const key = await openAppSettings()
  fireEvent.change(key, { target: { value: 'test-only-key' } })
  fireEvent.click(screen.getByRole('button', { name: '保存 Jev 配置' }))
  await waitFor(() => expect((screen.getByRole('button', { name: '检查 Jev 连接' }) as HTMLButtonElement).disabled).toBe(false))
  expect(key.value).toBe('test-only-key')
  expect(check).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '检查 Jev 连接' }))
  await screen.findByText('模拟连接成功')
  expect(check).toHaveBeenCalledTimes(1)
})
it('keeps the draft and reports a failed save when an older backend drops Jev settings', async () => {
  let settingsChanged = (_settings: DesktopSettings) => {}
  vi.spyOn(api, 'onSettingsChanged').mockImplementation(fn => { settingsChanged = fn; return () => {} })
  vi.spyOn(api, 'saveSettings').mockImplementation(async () => { settingsChanged({}); return {} })
  vi.spyOn(api, 'getJevStatus').mockResolvedValue({ configured: false, model: 'jev-1.13.0', message: '尚未配置', calibrated: { verify: false, memory: false } })
  const check = vi.spyOn(api, 'checkJev')
  const key = await openAppSettings()
  fireEvent.change(key, { target: { value: 'test-only-key' } })
  fireEvent.click(screen.getByRole('button', { name: '保存 Jev 配置' }))
  await screen.findByText('配置未被桌面应用保存，请完全退出并重新启动应用后重试。')
  expect(key.value).toBe('test-only-key')
  expect((screen.getByRole('button', { name: '保存 Jev 配置' }) as HTMLButtonElement).disabled).toBe(false)
  expect((screen.getByRole('button', { name: '检查 Jev 连接' }) as HTMLButtonElement).disabled).toBe(true)
  expect(check).not.toHaveBeenCalled()
})
it.each(['missing preload method', 'missing main handler'])('shows a recoverable status error: %s', async failure => {
  vi.spyOn(api, 'getSettingsStatus').mockResolvedValue({ pendingKeys: [], applied: {}, inheritedKeys: [] })
  const status = vi.spyOn(api, 'getJevStatus').mockImplementationOnce(() => {
    if (failure === 'missing preload method') throw new TypeError('api.getJevStatus is not a function')
    return Promise.reject(new Error('No handler registered for agent:get-jev-status'))
  })
    .mockResolvedValue({ configured: true, model: 'jev-1.13.0', message: '状态已读取', calibrated: { verify: false, memory: false } })
  const check = vi.spyOn(api, 'checkJev')
  render(<SettingsPanel settings={{ TYPESAFE_API_KEY: 'test-only-key' }} activeSection="agents" onSave={async () => {}} onRestart={async () => {}} />)
  await screen.findByText('无法读取 Jev 状态，请完全退出并重新启动桌面应用；若已重启，可重新读取状态。')
  fireEvent.click(screen.getByRole('button', { name: '重新读取 Jev 状态' }))
  await waitFor(() => expect((screen.getByRole('button', { name: '检查 Jev 连接' }) as HTMLButtonElement).disabled).toBe(false))
  expect(status).toHaveBeenCalledTimes(2)
  expect(screen.queryByRole('alert')).toBeNull()
  expect(check).not.toHaveBeenCalled()
})
it('saves Jev credentials explicitly and checks only when asked', async () => {
  vi.spyOn(api, 'getSettingsStatus').mockResolvedValue({ pendingKeys: [], applied: {}, inheritedKeys: [] })
  vi.spyOn(api, 'getJevStatus').mockResolvedValue({ configured: true, model: 'jev-1.13.0', message: '已配置', calibrated: { verify: false, memory: false } })
  const check = vi.spyOn(api, 'checkJev').mockResolvedValue({ configured: true, model: 'jev-1.13.0', message: '连接成功', calibrated: { verify: false, memory: false } })
  const save = vi.fn(async () => {})
  render(<SettingsPanel settings={{ TYPESAFE_API_KEY: 'old' }} activeSection="agents" onSave={save} onRestart={async () => {}} />)
  const key = screen.getByLabelText('TypeSafe API Key') as HTMLInputElement
  expect(key.type).toBe('password')
  fireEvent.change(key, { target: { value: 'new-key' } })
  expect(save).not.toHaveBeenCalled(); expect(check).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('combobox', { name: '答案核查' }))
  fireEvent.click(screen.getByRole('option', { name: '影子测试' }))
  fireEvent.click(screen.getByRole('button', { name: '保存 Jev 配置' }))
  await waitFor(() => expect(save).toHaveBeenCalledWith({ TYPESAFE_API_KEY: 'new-key', JEV_VERIFY_MODE: 'shadow' }, []))
  await waitFor(() => expect((screen.getByRole('button', { name: '检查 Jev 连接' }) as HTMLButtonElement).disabled).toBe(false))
  expect(check).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '检查 Jev 连接' }))
  await screen.findByText('连接成功')
  expect(check).toHaveBeenCalledTimes(1)
})
it('validates modes and passes saved settings to the independent decision config', () => {
  const { valid } = validateSettingsPatch({ TYPESAFE_API_KEY: 'key', JEV_VERIFY_MODE: 'shadow', JEV_RUN_BUDGET_USD: '.2' })
  const env = buildEnv({}, valid, { sessionsDir: '/sessions', cacheDir: '/cache' })
  expect(loadDecisionConfig(env)).toMatchObject({ apiKey: 'key', verifyMode: 'shadow', memoryMode: 'off', runBudgetUsd: .2 })
  expect(() => validateSettingsPatch({ JEV_MEMORY_MODE: 'yes' })).toThrow()
  expect(() => validateSettingsPatch({ JEV_TOTAL_BUDGET_USD: 'NaN' })).toThrow()
})

const configured: DecisionStatus = { configured: true, model: 'jev-1.13.0', message: '已配置', calibrated: { verify: false, memory: false } }
const judged: DecisionStatus = { ...configured, message: '判断完成', lastCheck: {
  ok: true, purpose: 'playground-review', runId: 'test', model: 'jev-1.13.0', actualModel: 'jev-1.13.0',
  schemaVersion: 'jev-decisions-v1', priceVersion: 'test', elapsedMs: 180, at: '2026-09-22T00:00:00Z',
  choice: 'mixed', confidence: .94, probabilities: { positive: .02, negative: .03, mixed: .94, unclear: .01 }, inputTokens: 60, estimatedUsd: .00000252,
} }
function renderPlayground(settings: DesktopSettings = { TYPESAFE_API_KEY: 'test-only-key' }) {
  vi.spyOn(api, 'getSettingsStatus').mockResolvedValue({ pendingKeys: [], applied: {}, inheritedKeys: [] })
  vi.spyOn(api, 'getJevStatus').mockResolvedValue(configured)
  return render(<SettingsPanel settings={settings} activeSection="agents" onSave={async () => {}} onRestart={async () => {}} />)
}
it('judges one everyday example only on click, showing the returned probabilities and cost', async () => {
  let complete!: (value: DecisionStatus) => void
  const judge = vi.spyOn(api, 'judgeJev').mockImplementation(() => new Promise(resolve => { complete = resolve }))
  const check = vi.spyOn(api, 'checkJev')
  renderPlayground()
  const submit = screen.getByRole('button', { name: '让 Jev 判断' }) as HTMLButtonElement
  await waitFor(() => expect(submit.disabled).toBe(false))
  expect(judge).not.toHaveBeenCalled()
  fireEvent.click(submit); fireEvent.click(submit)
  expect(judge).toHaveBeenCalledTimes(1)
  expect(judge).toHaveBeenCalledWith({ scenarioId: 'review', text: '味道不错，但配送太慢了，等了一个小时。' })
  expect((screen.getByRole('button', { name: '检查 Jev 连接' }) as HTMLButtonElement).disabled).toBe(true)
  await act(async () => complete(judged))
  const output = screen.getByRole('status', { name: 'Jev 判断结果' })
  expect(within(output).getByText('判断：褒贬混合')).toBeTruthy()
  expect(within(output).getByText('模型置信度：94.0% · 置信度不代表正确率。')).toBeTruthy()
  expect(screen.getByText(/180ms · 60 输入 tokens · 估算 \$0.000003/)).toBeTruthy()
  expect(check).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('你想判断的文字'), { target: { value: '非常满意' } })
  expect(screen.queryByRole('status', { name: 'Jev 判断结果' })).toBeNull()
  fireEvent.click(screen.getByRole('combobox', { name: 'Jev 体验场景' }))
  fireEvent.click(screen.getByRole('option', { name: '客服分流' }))
  expect((screen.getByLabelText('你想判断的文字') as HTMLTextAreaElement).value).toBe('收到的杯子碎了，想换一个新的。')
  expect(judge).toHaveBeenCalledTimes(1)
})
it('requires saved credentials and nonempty text for the playground', async () => {
  const judge = vi.spyOn(api, 'judgeJev')
  renderPlayground()
  const submit = screen.getByRole('button', { name: '让 Jev 判断' }) as HTMLButtonElement
  await waitFor(() => expect(submit.disabled).toBe(false))
  fireEvent.change(screen.getByLabelText('你想判断的文字'), { target: { value: ' ' } })
  expect(submit.disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: '填入示例' }))
  fireEvent.change(screen.getByLabelText('TypeSafe API Key'), { target: { value: 'unsaved-key' } })
  expect(submit.disabled).toBe(true)
  fireEvent.click(submit)
  expect(judge).not.toHaveBeenCalled()
})
it('keeps the text and shows failures without retrying a paid request', async () => {
  const judge = vi.spyOn(api, 'judgeJev').mockResolvedValue({ ...configured, message: '连接超时，可调整请求时限', lastCheck: { ...judged.lastCheck!, ok: false, reason: 'timeout', choice: undefined, probabilities: undefined } })
  renderPlayground()
  const submit = screen.getByRole('button', { name: '让 Jev 判断' }) as HTMLButtonElement
  await waitFor(() => expect(submit.disabled).toBe(false))
  fireEvent.click(submit)
  await screen.findByText('连接超时，可调整请求时限')
  expect(screen.queryByRole('status', { name: 'Jev 判断结果' })).toBeNull()
  expect((screen.getByLabelText('你想判断的文字') as HTMLTextAreaElement).value).toBe('味道不错，但配送太慢了，等了一个小时。')
  expect(judge).toHaveBeenCalledTimes(1)
})
