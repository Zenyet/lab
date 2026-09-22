import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { Config, Message, ToolRegistry } from '../types'
import { estimateTokens, type Summarize } from './compact'
import { stableJson, toolSchema } from '../model-request'

export class ContextBudgetError extends Error {
  constructor(detail: string) { super(`上下文预算不足：${detail}。请减少附件/输入、缩小读取范围或提高上下文预算。`); this.name = 'ContextBudgetError' }
}

/** Interrupted calls are evidence of an unfinished operation, never a successful result. */
export function repairToolPairs(messages: Message[]): Message[] {
  const out: Message[] = []
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i]
    if (message.role === 'tool') continue
    out.push(message)
    if (!message.toolCalls?.length) continue
    const results = new Map<string, Message>()
    while (messages[i + 1]?.role === 'tool') { const result = messages[++i]; results.set(result.toolCallId!, result) }
    for (const call of message.toolCalls) out.push(results.get(call.id) ?? {
      role: 'tool', toolCallId: call.id, name: call.name, content: '工具执行被中断，结果未知；不能视为成功。',
    })
  }
  return out
}

export function createContextManager(config: Config, tools: ToolRegistry, summarize: Summarize,
  options: { history?: Message[]; signal?: AbortSignal; onCompact?: (before: number, after: number) => void } = {}) {
  const results = new Map<string, string>()
  const retain = (message: Message) => {
    const key = createHash('sha256').update(message.content).digest('hex').slice(0, 24)
    results.set(key, message.content)
    return key
  }
  for (const message of options.history ?? []) if (message.role === 'tool') retain(message)
  const outputTokens = config.maxOutputTokens ?? Math.min(4096, Math.max(1, Math.floor(config.maxContextTokens / 4)))
  const inputBudget = config.maxContextTokens - outputTokens
  const registry: ToolRegistry = { ...tools }
  // The retrieval tool is only necessary when there are tool results to page through.
  if (Object.keys(tools).length) registry.read_context_result = {
    name: 'read_context_result', description: '读取被截断工具结果的下一段，完整结果仍保存在本次会话。',
    parameters: z.object({ id: z.string(), offset: z.number().int().nonnegative().optional() }),
    run: ({ id, offset = 0 }: { id: string; offset?: number }) => {
      const text = results.get(id)
      if (text === undefined) return { error: '结果不存在，请重新调用原工具' }
      if (!Number.isSafeInteger(offset) || offset < 0) return { error: 'offset 必须为非负整数' }
      const end = Math.min(text.length, offset + Math.max(64, Math.min(2000, Math.floor(inputBudget / 4))))
      return { text: text.slice(offset, end), nextOffset: end < text.length ? end : null, totalChars: text.length }
    },
  }
  const definitions = Object.values(registry).map((t) => ({ name: t.name, description: t.description, parameters: toolSchema(t.parameters) }))
  const overhead = definitions.length ? estimateTokens([{ role: 'system', content: stableJson(definitions) }]) + 32 : 16
  const count = (messages: Message[]) => estimateTokens(messages) + messages.length * 4 + overhead
  const compact = async (input: Message[]): Promise<Message[]> => {
    options.signal?.throwIfAborted()
    if (!Number.isFinite(inputBudget) || inputBudget <= overhead) throw new ContextBudgetError('工具定义与输出预留已占满预算')
    let messages = repairToolPairs(input)
    const before = count(messages)
    if (before <= inputBudget) return messages
    const cap = Math.max(64, Math.min(2000, Math.floor(inputBudget / 4)))
    messages = messages.map((m) => {
      if (m.role !== 'tool' || m.content.length <= cap || m.name === 'read_context_result') return m
      const id = retain(m)
      return { ...m, content: `${m.content.slice(0, cap)}\n[结果已截断，共 ${m.content.length} 字符。read_context_result({id:"${id}",offset:${cap}}) 可继续读取；原文保存在会话历史。]` }
    })
    if (count(messages) > inputBudget) {
      const system = messages.filter((m) => m.role === 'system')
      const rest = messages.filter((m) => m.role !== 'system')
      let currentUser = -1
      for (let i = rest.length - 1; i >= 0; i--) if (rest[i].role === 'user') { currentUser = i; break }
      // Choose only complete assistant/tool groups; never cut a call/result pair.
      let cut = Math.max(0, rest.length - Math.max(1, config.keepRecent))
      while (cut > 0 && rest[cut]?.role === 'tool') cut--
      let recent = rest.slice(cut)
      const question = currentUser >= 0 && currentUser < cut ? [rest[currentUser]] : []
      let older = rest.slice(0, cut).filter((_, i) => i !== currentUser)
      // If the preferred recent window is too large, retain the current question and last complete group.
      if (count([...system, ...question, ...recent]) >= inputBudget && cut < rest.length - 1) {
        cut = rest.length - 1
        while (cut > 0 && rest[cut]?.role === 'tool') cut--
        recent = rest.slice(cut)
        older = rest.slice(0, cut).filter((_, i) => i !== currentUser)
      }
      const latestQuestion = currentUser >= 0 && currentUser < cut ? [rest[currentUser]] : []
      const retained = [...system, ...latestQuestion, ...recent]
      if (!older.length || count(retained) + 32 >= inputBudget) throw new ContextBudgetError('当前问题、附件或最近工具结果过大')
      const summary = await summarize(older, options.signal)
      options.signal?.throwIfAborted()
      if (!summary.trim()) throw new ContextBudgetError('摘要为空，已保留原始记录')
      messages = [...system, { role: 'user', content: `【之前对话摘要】\n${summary}` }, ...latestQuestion, ...recent]
      if (count(messages) > inputBudget || count(messages) >= before) throw new ContextBudgetError('摘要未能有效缩减内容')
    }
    options.onCompact?.(before, count(messages))
    return messages
  }
  return { registry, compact, outputTokens, inputBudget, estimateRequestTokens: count }
}
