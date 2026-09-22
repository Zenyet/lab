import { randomUUID } from 'node:crypto'
import { createBudget, type BudgetSnapshot } from './budget'
import type { DecisionConfig } from './config'
import { createDecisionService, type DecisionRecord, type DecisionTransport } from './service'
import { playgroundQuestion } from './playground'
import { verificationQuestion } from './questions'
import { readCalibration } from './policy'
export interface DecisionStatus {
  configured: boolean; model: string; message: string; budget?: BudgetSnapshot
  calibrated: { verify: boolean; memory: boolean }; lastCheck?: DecisionRecord
}
export const FAILURE_MESSAGES: Record<string, string> = {
  unconfigured: '尚未配置 TypeSafe API Key', configuration: '配置无效，请检查模型、服务地址和预算',
  authentication: '认证失败或账户无模型访问权限', rate_limit: '服务限流，请稍后重试', timeout: '连接超时，可调整请求时限',
  cancelled: '请求已取消', transport: '服务连接失败', invalid_response: '响应或实际模型与预期不符',
  input_too_large: '输入超出本地判断上限，已回退', budget: '预算已用完或账本不可用，请查看诊断文档',
}
export async function decisionStatus(config: DecisionConfig): Promise<DecisionStatus> {
  const calibration = await readCalibration(createDecisionService(config, 'status'))
  const result: DecisionStatus = { configured: !!config.apiKey, model: config.model,
    message: config.error ?? (config.apiKey ? '已配置；保存不会发起请求' : FAILURE_MESSAGES.unconfigured),
    calibrated: { verify: calibration?.verifyThreshold !== undefined, memory: calibration?.memoryThreshold !== undefined } }
  try { result.budget = await createBudget(config).snapshot() } catch { result.message = FAILURE_MESSAGES.budget }
  return result
}
export async function checkDecisionConnection(config: DecisionConfig): Promise<DecisionStatus> {
  const service = createDecisionService(config, `check-${randomUUID()}`)
  const lastCheck = await service.decide(verificationQuestion({ question: '测试命令是什么？', answer: '测试命令是 pnpm test。', evidence: ['package.json: test = vitest run; 项目文档要求运行 pnpm test。'] }), 'connection-check')
  return { ...await decisionStatus(config), lastCheck, message: lastCheck.ok ? '连接成功' : FAILURE_MESSAGES[lastCheck.reason ?? 'transport'] }
}
export async function runDecisionPlayground(config: DecisionConfig, input: unknown, transport?: DecisionTransport): Promise<DecisionStatus> {
  const { scenarioId, request } = playgroundQuestion(input)
  const service = createDecisionService(config, `playground-${randomUUID()}`, transport)
  const lastCheck = await service.decide(request, `playground-${scenarioId}`)
  return { ...await decisionStatus(config), lastCheck, message: lastCheck.ok ? '判断完成' : FAILURE_MESSAGES[lastCheck.reason ?? 'transport'] }
}
