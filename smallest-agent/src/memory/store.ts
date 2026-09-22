import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, readFile, copyFile, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { Message } from '../types'
import { atomicWrite } from './atomic-write'

export type RunState = 'running' | 'complete' | 'failed' | 'cancelled' | 'interrupted'
export interface SessionRecord {
  version: 1
  revision: number
  runId?: string
  state: RunState
  messages: Message[]
  context?: Message[]
}
export interface SessionRun {
  history: Message[]
  context?: Message[]
  checkpoint(messages: Message[], state: RunState, context?: Message[]): Promise<boolean>
}
export interface SessionStore {
  load(sessionId: string): Promise<Message[]>
  save(sessionId: string, messages: Message[]): Promise<void>
  beginRun?(sessionId: string, runId: string, user: Message): Promise<SessionRun>
  remove?(sessionId: string): Promise<void>
}

export function decodeSession(raw: string): SessionRecord {
  const value = JSON.parse(raw)
  const messages = Array.isArray(value) ? value : value?.messages
  if (!Array.isArray(messages) || messages.some((m) => !m || !['system', 'user', 'assistant', 'tool'].includes(m.role) || typeof m.content !== 'string')) {
    throw new Error('会话记录损坏：消息格式无效')
  }
  if (Array.isArray(value)) return { version: 1, revision: 0, state: 'complete', messages }
  if (value.version !== 1 || !Number.isInteger(value.revision) || value.revision < 0 ||
      !['running', 'complete', 'failed', 'cancelled', 'interrupted'].includes(value.state)) throw new Error('不支持或损坏的会话格式')
  if (value.context !== undefined && (!Array.isArray(value.context) || value.context.some((m: Message) => !m || typeof m.content !== 'string' || !['system', 'user', 'assistant', 'tool'].includes(m.role)))) throw new Error('会话上下文损坏')
  return value as SessionRecord
}

// Shared across factory instances: IPC and a runner may open the same directory.
const queues = new Map<string, Promise<unknown>>()
const active = new Map<string, string>()
async function locked<T>(path: string, operation: () => Promise<T>): Promise<T> {
  const previous = queues.get(path) ?? Promise.resolve()
  const next = previous.catch(() => {}).then(operation)
  queues.set(path, next)
  try { return await next } finally { if (queues.get(path) === next) queues.delete(path) }
}
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT'

export function createJsonSessionStore(dir: string): SessionStore {
  const base = resolve(dir)
  const fileFor = (id: string) => join(base, `${id.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`)
  const read = async (file: string): Promise<SessionRecord> => {
    try { return decodeSession(await readFile(file, 'utf8')) } catch (error) {
      if (missing(error)) return { version: 1, revision: 0, state: 'complete', messages: [] }
      // Never silently roll back to an older revision; tell the caller where to recover.
      throw new Error(`无法读取会话 ${file}；请检查原文件或 .bak 备份`, { cause: error })
    }
  }
  const write = async (file: string, record: SessionRecord) => {
    await mkdir(base, { recursive: true })
    try {
      const original = await readFile(file, 'utf8')
      decodeSession(original)
      // Keep a validated previous revision, including the original legacy array.
      await atomicWrite(`${file}.bak`, original)
      if (Array.isArray(JSON.parse(original))) {
        try { await copyFile(file, `${file}.legacy.bak`, constants.COPYFILE_EXCL) } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        }
      }
    } catch (error) { if (!missing(error)) throw error }
    await atomicWrite(file, JSON.stringify(record, null, 2))
  }
  const recover = async (file: string, record: SessionRecord) => {
    if (record.state !== 'running' || active.get(file) === record.runId) return record
    const recovered: SessionRecord = { ...record, revision: record.revision + 1, state: 'interrupted', context: undefined,
      messages: [...record.messages, { id: randomUUID(), role: 'assistant', content: '_（上次运行已中断，可继续提问）_', timestamp: Date.now() }] }
    await write(file, recovered)
    return recovered
  }
  return {
    load(id) { const file = fileFor(id); return locked(file, async () => (await recover(file, await read(file))).messages) },
    save(id, messages) {
      const file = fileFor(id)
      return locked(file, async () => {
        const current = await read(file)
        await write(file, { version: 1, revision: current.revision + 1, state: 'complete', messages })
        active.delete(file)
      })
    },
    beginRun(id, runId, user) {
      const file = fileFor(id)
      return locked(file, async () => {
        const current = await recover(file, await read(file))
        const history = current.messages
        let revision = current.revision + 1
        await write(file, { version: 1, revision, runId, state: 'running', messages: [...history, user], context: current.context })
        active.set(file, runId)
        return {
          history, context: current.context,
          checkpoint: (messages, state, context) => locked(file, async () => {
            const latest = await read(file)
            if (latest.runId !== runId || latest.revision !== revision) return false
            const nextRevision = revision + 1
            await write(file, { version: 1, revision: nextRevision, runId, state, messages, context })
            revision = nextRevision
            if (state !== 'running' && active.get(file) === runId) active.delete(file)
            return true
          }),
        }
      })
    },
    remove(id) {
      const file = fileFor(id)
      return locked(file, async () => {
        for (const path of [file, `${file}.bak`, `${file}.legacy.bak`]) {
          try { await unlink(path) } catch (error) { if (!missing(error)) throw error }
        }
        active.delete(file)
      })
    },
  }
}
