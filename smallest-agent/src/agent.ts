import { randomUUID } from 'node:crypto'
// ============================================================================
// agent.ts —— 整个项目的「心脏」：一个手写的 ReAct 循环
// ----------------------------------------------------------------------------
// ReAct = Reasoning + Acting：想一步 → 做一步(调工具) → 看结果 → 再想，反复，
// 直到模型不再要调工具、给出最终答案。
//
// 这个文件从 Stage 0 到 Stage 5 几乎没动过——RAG / 记忆 / MCP / 缓存 / 评估
// 全是「在这个循环周围加东西」，循环本身一直是这 20 来行。
//
// 注：注释密度比生产代码高，是为了「边读边学」；真实项目里注释应只解释
// 「为什么 / 不直观的点」，不会像这样逐处说明。
// ============================================================================

import type { CallModel, Config, ContentPart, Message, ModelResult, ToolRegistry } from './types'
import { userMessage } from './attachments'
import { runTool } from './tools/index'

// 每一轮的快照，给外部观察用（cli 拿它打印 trace、eval 拿它收集证据）。
export interface TurnInfo {
  turn: number
  result: ModelResult // 这一轮模型的输出（文本 + 想调的工具）
  toolResults: { name: string; args: Record<string, unknown>; output: string }[] // 这一轮实际跑了哪些工具及其结果
}

// runAgent 的「依赖」。前 3 个是核心；后 4 个是后面阶段加的可选「钩子」，
// 不传就退化成 Stage 0 的纯循环——这就是为什么加了它们也没破坏旧测试。
export interface AgentDeps {
  callModel: CallModel // 怎么调模型（注入，所以测试能塞假模型、cli 能套缓存/重试）
  tools: ToolRegistry // 有哪些工具可调
  config: Pick<Config, 'systemPrompt' | 'maxTurns'> // 系统提示 + 防死循环上限
  onTurn?: (info: TurnInfo) => void // 每轮回调：打印 trace / 收集证据
  context?: Message[]
  user?: Message
  signal?: AbortSignal
  onCheckpoint?: (messages: Message[], context?: Message[]) => void | Promise<void>
  history?: Message[] // Stage 2：上次会话的历史（记忆）
  attachments?: ContentPart[]
  compact?: (messages: Message[]) => Promise<Message[]> // 每次模型调用前检查请求上下文
  onComplete?: (messages: Message[], context?: Message[]) => void | Promise<void> // Stage 2：跑完把完整消息存回去
  /**
   * 取消令牌。传了的话循环在每轮开始和每个工具之前查它，已取消就抛。
   *
   * ## 为什么必须在循环里查
   *
   * callModel 外面已经套了 withCancel（electron/main/cancel.ts），那能在
   * 「准备调模型」时拦住。但它拦不住工具：工具执行不经过 callModel。
   * 用户点停止时如果 agent 卡在一个慢工具上（web_search 拉不动、
   * read_file 读大文件），那一轮要一直跑到工具返回、下一次 callModel
   * 入口才看见取消标志 —— 而用户按停止正是因为等不及它跑完。
   *
   * ## 为什么是结构类型而不是 import CancelToken
   *
   * src/ 是核心，electron/ 是它的一层壳 —— 依赖方向只能是
   * electron → src。为了一个取消检查把方向倒过来，会让 CLI（也用 runAgent）
   * 莫名依赖上 Electron 那侧的模块。这里只需要「能问它取消了没」，
   * 声明成结构类型就够，CancelToken 天然满足。
   */
  token?: { throwIfCancelled(): void }
}

export async function runAgent(userInput: string, deps: AgentDeps): Promise<string> {
  const { callModel, tools, config, onTurn, compact, onComplete, token } = deps
  const user = deps.user ?? userMessage(userInput, deps.attachments)
  // The transcript is append-only during a run. Compression only changes the request view.
  const transcript: Message[] = [{ role: 'system', content: config.systemPrompt }, ...(deps.history ?? []), user]
  let messages: Message[] = [{ role: 'system', content: config.systemPrompt }, ...(deps.context ?? deps.history ?? []), user]
  const append = (message: Message) => { transcript.push(message); messages.push(message) }
  const checkpoint = () => deps.onCheckpoint?.([...transcript], [...messages])
  await checkpoint()

  for (let turn = 1; turn <= config.maxTurns; turn++) {
    token?.throwIfCancelled()
    deps.signal?.throwIfAborted()
    if (compact) messages = await compact(messages)
    token?.throwIfCancelled()
    deps.signal?.throwIfAborted()
    const result = await callModel(messages, deps.signal)
    // Preserve observed server-side tools for history without asking the model to execute them again.
    for (const call of result.serverToolCalls ?? []) {
      const id = randomUUID()
      transcript.push(
        { id: randomUUID(), role: 'assistant', content: '', toolCalls: [{ id, name: call.name, args: call.args }] },
        { id: randomUUID(), role: 'tool', name: call.name, toolCallId: id,
          content: typeof call.output === 'string' ? call.output : JSON.stringify(call.output) ?? '' },
      )
    }
    append({ id: randomUUID(), role: 'assistant', content: result.text,
      ...(result.usage ? { usage: result.usage } : {}),
      toolCalls: result.toolCalls.length ? result.toolCalls : undefined, timestamp: Date.now() })
    const toolResults: TurnInfo['toolResults'] = (result.serverToolCalls ?? []).map((c) => ({
      name: c.name, args: c.args, output: typeof c.output === 'string' ? c.output : JSON.stringify(c.output),
    }))
    if (result.toolCalls.length === 0) {
      onTurn?.({ turn, result, toolResults })
      await onComplete?.([...transcript], [...messages])
      return result.text
    }
    for (const call of result.toolCalls) {
      token?.throwIfCancelled()
      deps.signal?.throwIfAborted()
      const output = await runTool(tools, call.name, call.args)
      append({ id: randomUUID(), role: 'tool', content: output, toolCallId: call.id, name: call.name })
      toolResults.push({ name: call.name, args: call.args, output })
      await checkpoint()
    }
    onTurn?.({ turn, result, toolResults })
  }
  throw new Error(`Agent exceeded maxTurns (${config.maxTurns}) without finishing`)
}
