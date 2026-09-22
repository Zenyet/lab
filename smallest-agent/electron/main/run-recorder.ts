import type { Message, TokenUsage } from '../../src/types'
import type { RunState, SessionStore } from '../../src/memory/store'
import { randomUUID } from 'node:crypto'

/** A run owns one writer. Closing freezes its snapshot before a replacement run loads. */
export async function createRunRecorder(store: SessionStore, sessionId: string, user: Message,
  onError: (error: unknown) => void) {
  const lease = await store.beginRun?.(sessionId, randomUUID(), user)
  const history = lease?.history ?? await store.load(sessionId)
  let snapshot = [...history, user]
  let context = lease?.context
  let delta = ''
  let usages: TokenUsage[] = []
  let closed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending = Promise.resolve()
  let failure: unknown
  let completed = false
  let usesSnapshots = false
  const partial = () => [...snapshot, ...((delta || usages.length) ? [{ id: randomUUID(), role: 'assistant' as const,
    content: delta, usages: [...usages], timestamp: Date.now() }] : [])]
  const write = (messages: Message[], state: RunState, requestContext?: Message[]) => {
    const captured = structuredClone(messages)
    const capturedContext = requestContext ? structuredClone(requestContext) : undefined
    pending = pending.then(async () => {
      if (lease) {
        if (!await lease.checkpoint(captured, state, capturedContext)) throw new Error('会话已被更新，本轮不再写入旧结果')
      } else await store.save(sessionId, captured)
    }).catch((error) => { failure = error; onError(error) })
    return pending.then(() => { if (failure) throw failure })
  }
  const schedule = () => {
    if (!lease || timer || closed) return
    timer = setTimeout(() => {
      timer = undefined
      void write(partial(), 'running').catch(() => {})
    }, 750)
    timer.unref?.()
  }
  return {
    history, context, user,
    delta(text: string) { if (!closed) { delta += text; schedule() } },
    usage(usage: TokenUsage) { if (!closed) { usages.push(usage); schedule() } },
    tool(name: string, args: Record<string, unknown>, output: string) {
      if (closed || usesSnapshots) return
      const id = randomUUID()
      snapshot.push({ role: 'assistant', content: '', toolCalls: [{ id, name, args }] },
        { role: 'tool', content: output, toolCallId: id, name })
      schedule()
    },
    async checkpoint(messages: Message[], requestContext?: Message[]) {
      if (closed) return
      usesSnapshots = true
      snapshot = [...messages]; context = requestContext; delta = ''; usages = []
      if (timer) clearTimeout(timer); timer = undefined
      if (lease) await write(snapshot, 'running', context)
    },
    async complete(messages: Message[], requestContext?: Message[]) {
      if (closed) return
      // ACP's final reply may omit tool updates it already emitted. Preserve those observations.
      const current = messages.slice(history.length)
      if (!usesSnapshots && snapshot.some((m, i) => i >= history.length && m.role === 'tool') && !current.some((m) => m.role === 'tool')) {
        messages = [...snapshot, ...current.filter((m) => m.role !== 'user')]
      }
      if (!usesSnapshots && usages.length && messages.at(-1)?.role === 'assistant' && !messages.at(-1)?.usage && !messages.at(-1)?.usages) {
        messages = [...messages.slice(0, -1), { ...messages.at(-1)!, usages: [...usages] }]
      }
      usesSnapshots = true
      snapshot = [...messages]; context = requestContext; delta = ''; usages = []
      if (timer) clearTimeout(timer); timer = undefined
      await write(snapshot, 'complete', context)
      completed = true
    },
    finish(state: Exclude<RunState, 'running'>) {
      if (closed) return pending
      closed = true
      if (timer) clearTimeout(timer)
      if (completed) return pending
      const messages = partial()
      if (state !== 'complete') {
        const label = state === 'cancelled' ? '已停止' : '运行失败，可继续提问'
        const last = messages.at(-1)
        if (last?.role === 'assistant' && !last.toolCalls?.length) {
          messages[messages.length - 1] = { ...last, content: `${last.content}\n\n_（${label}）_` }
        } else messages.push({ id: randomUUID(), role: 'assistant', content: `_（${label}）_`, timestamp: Date.now() })
      }
      return write(messages, state)
    },
  }
}
