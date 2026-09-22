import { randomUUID } from 'node:crypto'
import { open, rename, rm } from 'node:fs/promises'

/** Write beside the destination so rename cannot cross filesystems. */
export async function atomicWrite(path: string, content: string): Promise<void> {
  const temp = `${path}.${randomUUID()}.tmp`
  try {
    const handle = await open(temp, 'wx', 0o600)
    try { await handle.writeFile(content, 'utf8'); await handle.sync() } finally { await handle.close() }
    await rename(temp, path)
  } finally {
    await rm(temp, { force: true })
  }
}
