import { createHash } from 'node:crypto'
import { z } from 'zod'
import { jsonSchema } from 'ai'
import type { Config, ToolRegistry } from './types'

export function toolSchema(parameters: unknown): Record<string, unknown> {
  if (parameters && typeof parameters === 'object' && '_zod' in parameters) {
    return z.toJSONSchema(parameters as z.ZodType, { target: 'draft-7' })
  }
  if (parameters && typeof parameters === 'object' && 'jsonSchema' in parameters) {
    return (parameters as { jsonSchema: Record<string, unknown> }).jsonSchema
  }
  return (parameters ?? { type: 'object', properties: {} }) as Record<string, unknown>
}

export function sdkToolSchema(parameters: unknown) {
  return jsonSchema(toolSchema(parameters))
}

export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, item) => {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      return Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]]))
    }
    return item
  })
}

/** Only the final hash leaves this function; credentials are never persisted. */
export function requestFingerprint(config: Config, tools: ToolRegistry): string {
  return createHash('sha256').update(stableJson({
    version: 2, endpoint: config.baseURL.replace(/\/+$/, ''), credential: config.apiKey,
    protocol: config.protocol ?? 'chat', model: config.model, temperature: config.temperature,
    maxOutputTokens: config.maxOutputTokens, nativeSearch: config.nativeSearch ?? { kind: 'none' },
    tools: Object.values(tools).map((t) => ({ name: t.name, description: t.description, schema: toolSchema(t.parameters) })),
  })).digest('hex')
}

export function cacheRequestAllowed(config: Config): boolean {
  return !config.nativeSearch || config.nativeSearch.kind === 'none'
}
