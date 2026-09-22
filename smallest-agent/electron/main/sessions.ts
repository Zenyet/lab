import { createJsonSessionStore, decodeSession } from '../../src/memory/store'
// 列表元信息由桌面端读取；写入和删除统一交给共享 SessionStore。
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Message } from '../../src/types'
import type { SessionMeta } from '../shared/channels'

const TITLE_MAX = 30

/**
 * 上下文压缩塞进历史最前面的那条摘要（src/memory/compact.ts:59）。
 *
 * 它的 role 是 'user' —— 那样才能通过持久化时的 `filter(role!=='system')`。
 * 但它不是用户说的话，拿它当标题会让侧边栏变成「【之前对话摘要】## 对话
 * 摘要 - **任务背景**…」（实测发生过，见那个文件里的真实会话）。
 */
const SUMMARY_PREFIX = '【之前对话摘要】'

/**
 * 从历史推一个标题。
 *
 * ⚠️ 这是**兜底**路径。标题的正经来源是 session-titles-store 里锁定的那份
 * （第一次落盘时定下，之后不再变）—— 见 ipc-handlers 的 listSessions。
 * 这里只服务两种情况：那份还没写上（旧会话），或者被清掉了。
 *
 * 为什么不能只靠这里推：它读的是**当前**文件，而文件内容会变 ——
 * 上下文压缩会把摘要插到最前面，编辑重发会砍掉前面几轮。两种情况下
 * 「第一条 user」都不再是用户最初问的那句，于是侧边栏的名字自己会改。
 */
export function sessionTitle(messages: Message[]): string {
  // 跳过压缩摘要：它是机器写的，不是用户问的
  const first = messages.find(
    (m) => m.role === 'user' && !m.content.startsWith(SUMMARY_PREFIX),
  )
  if (!first) return '新会话'
  // 折叠所有空白（含换行），否则多行输入会把侧边栏撑变形
  const flat = first.content.replace(/\s+/g, ' ').trim()
  return flat.slice(0, TITLE_MAX) || '新会话'
}

// seed 通常是 Date.now()。光靠时间戳不够：同一毫秒内点两次「新对话」会得到同一个 id，
// 于是两个会话条目指向同一个文件，先写入的历史被后一个静默继承。
//
// 用进程内自增计数器而不是随机后缀：随机只能让碰撞「不太可能」（4 位 base-36 抽 200 次
// 撞一次的概率约 1.2%，测试会偶发红），计数器则从构造上保证同一进程内绝不重复 ——
// 而「连点两次新对话」正好就是同一进程内的场景。
// 前缀仍是时间戳，所以 id 保持可按创建时间排序；字符集限定 [a-z0-9-]，
// 天然满足 store.ts 的 safeId 规则。
let idCounter = 0

export function newSessionId(seed: number): string {
  idCounter += 1
  return `s${seed.toString(36)}-${idCounter.toString(36)}`
}

export async function listSessions(dir: string): Promise<SessionMeta[]> {
  let files: string[]
  try {
    files = await readdir(dir)
  } catch (error) {
    // 目录不存在 = 还没有任何会话（首次启动），返回空列表而不是报错
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }

  const metas: SessionMeta[] = []
  for (const file of files) {
    if (!file.endsWith('.json')) continue
    const path = join(dir, file)
    try {
      const [raw, info] = await Promise.all([readFile(path, 'utf8'), stat(path)])
      const messages = decodeSession(raw).messages
      metas.push({
        id: file.slice(0, -'.json'.length),
        title: sessionTitle(messages),
        updatedAt: info.mtimeMs,
      })
    } catch (error) {
      // 保留入口，打开时由 store 报告原文件及备份位置，避免损坏记录悄悄消失。
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      metas.push({
        id: file.slice(0, -'.json'.length),
        title: '会话读取失败（可检查备份）',
        updatedAt: await stat(path).then((info) => info.mtimeMs).catch(() => 0),
      })
    }
  }
  return metas.sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function deleteSession(dir: string, id: string): Promise<void> {
  await createJsonSessionStore(dir).remove!(id)
}
