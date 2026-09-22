import 'dotenv/config'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { loadDecisionConfig } from '../src/decision/config'
import { createBudget, PRICE_VERSION } from '../src/decision/budget'
import { createDecisionService } from '../src/decision/service'
import { decisionCases, type Split } from '../src/decision/eval-cases'
import { SCHEMA_VERSION, memoryQuestion, verificationQuestion, type MemoryInput } from '../src/decision/questions'
import { metrics, selectThresholds, type EvalRow, type Thresholds } from '../src/decision/evaluation'
import type { VerifyInput } from '../src/verify'

class UsageError extends Error {}

async function main() {
  const args = process.argv.slice(2), command = args.shift()
  const option = (key: string, fallback: string) => { const i = args.indexOf(key); return i >= 0 ? args[i + 1] : fallback }
  const known = new Set(['--live', '--split', '--limit', '--compare-llm'])
  for (let i = 0; i < args.length; i++) {
    if (!known.has(args[i])) throw new UsageError('未知参数；支持 --live --split calibration|holdout --limit 1..100 --compare-llm')
    if (args[i] === '--split' || args[i] === '--limit') i++
  }
  if (!['smoke', 'eval'].includes(command ?? '')) throw new UsageError('用法：pnpm jev:smoke 或 pnpm jev:eval [--live] [--split calibration|holdout] [--limit 100]')
  const split = option('--split', 'calibration') as Split
  const limit = Number(option('--limit', command === 'smoke' ? '6' : '100'))
  if (!['calibration', 'holdout'].includes(split) || !Number.isInteger(limit) || limit < 1 || limit > 100) throw new UsageError('评估分区或 limit 无效')
  const pool = decisionCases.filter(c => c.split === split)
  const cases = command === 'smoke' ? [pool[0], pool[1], pool[31], pool[60], pool[80], pool[99]].slice(0, limit) : pool.slice(0, limit)
  const config = loadDecisionConfig()
  const datasetHash = createHash('sha256').update(JSON.stringify(decisionCases)).digest('hex')
  console.log(JSON.stringify({ command, split, cases: cases.length, live: args.includes('--live'), model: config.model,
    runBudgetUsd: config.runBudgetUsd, totalBudgetUsd: config.totalBudgetUsd, ledger: join(config.directory, 'ledger.json'), datasetHash }, null, 2))
  if (!args.includes('--live')) { console.log('仅检查数据；添加 --live 后才发起付费请求。'); return }
  if (config.error) throw new UsageError(config.error)
  if (!config.apiKey) throw new UsageError('请先在本地 .env 或环境变量中填写 TYPESAFE_API_KEY；未发起任何请求。')
  const candidatePath = join(config.directory, 'candidate.json')
  let candidate: { datasetHash: string; model: string; schemaVersion: string; thresholds: Thresholds } | undefined
  if (command === 'eval' && split === 'holdout') {
    try { candidate = JSON.parse(await readFile(candidatePath, 'utf8')) } catch { throw new UsageError('先完成 100 条 calibration 评估并冻结阈值，再运行 holdout') }
    if (candidate?.datasetHash !== datasetHash || candidate.model !== config.model || candidate.schemaVersion !== SCHEMA_VERSION) throw new UsageError('开发集记录与当前数据/模型版本不匹配，请重新运行 calibration')
  }
  // Import and configure the other paid model only when explicitly requested.
  let baseline: ((c: typeof cases[number]) => Promise<EvalRow['baseline']>) | undefined
  if (args.includes('--compare-llm')) {
    const { loadConfig } = await import('../src/config')
    const { makeCallModel } = await import('../src/llm')
    const { makeVerifier } = await import('../src/verify')
    const { makeExtractor } = await import('../src/memory/extract')
    const llmConfig = loadConfig()
    baseline = async c => {
      let usage: { inputTokens?: number; outputTokens?: number } = {}
      const call = makeCallModel(llmConfig, {})
      const tracked: typeof call = async (messages, signal) => { const r = await call(messages, signal); usage = r.usage ?? {}; return r }
      const start = performance.now()
      const signal = AbortSignal.timeout(30_000)
      try {
        const label = c.kind === 'verify' ? ((await makeVerifier(tracked)(c.input as VerifyInput, signal)).grounded ? 'supported' : 'not_supported')
          : (await makeExtractor(tracked)({ ...(c.input as MemoryInput), existing: [] }, signal)).length ? 'new_or_changed_fact' : 'no_new_fact'
        return { label, elapsedMs: Math.round(performance.now() - start), ...usage }
      } catch { return { label: 'unavailable', elapsedMs: Math.round(performance.now() - start), ...usage } }
    }
    console.log('额外 LLM 对照最多 10 次，独立消耗该模型额度；费用未知时仅报告 token。')
  }
  const runId = randomUUID(), service = createDecisionService(config, runId), rows: EvalRow[] = []
  const controller = new AbortController(), cancel = () => controller.abort()
  process.once('SIGINT', cancel)
  const start = performance.now()
  try {
    for (const [index, c] of cases.entries()) {
      if (controller.signal.aborted) break
      const request = c.kind === 'verify' ? verificationQuestion(c.input as VerifyInput) : memoryQuestion(c.input as MemoryInput)
      const result = await service.decide(request, `${command}-${c.kind}`, controller.signal)
      const row: EvalRow = { id: c.id, kind: c.kind, expected: c.expected, result }
      if (baseline && index % Math.max(1, Math.ceil(cases.length / 10)) === 0 && !controller.signal.aborted) row.baseline = await baseline(c)
      rows.push(row)
      console.log(`${rows.length}/${cases.length} ${c.id}: ${result.choice ?? result.reason} (${result.elapsedMs}ms)`)
      if (['authentication', 'budget', 'configuration', 'invalid_response'].includes(result.reason ?? '')) break
      // Repeated transport failures should not burn the rest of an experiment's allowance.
      if (rows.length >= 3 && rows.slice(-3).every(r => !r.result.ok)) break
    }
  } finally { process.removeListener('SIGINT', cancel) }
  const thresholds = candidate?.thresholds ?? selectThresholds(rows)
  const summary = metrics(rows, thresholds)
  const complete = rows.length === 100 && rows.every(r => r.result.ok)
  const accepted: Thresholds = {}
  if (split === 'holdout' && complete) {
    if (summary.verification.negative >= 30 && summary.verification.falsePasses === 0 && summary.verification.coverage >= .4) accepted.verifyThreshold = thresholds.verifyThreshold
    if (summary.memory.keep >= 20 && summary.memory.missedFacts === 0 && summary.memory.skipRate >= .3) accepted.memoryThreshold = thresholds.memoryThreshold
  }
  const output = resolve('.jev-results', `${new Date().toISOString().replace(/[:.]/g, '-')}-${runId}`)
  await mkdir(output, { recursive: true, mode: 0o700 })
  const report = { runId, command, split, datasetHash, schemaVersion: SCHEMA_VERSION, model: config.model, sdk: '0.6.0', node: process.version,
    networkLocation: '未自动探测，请在报告中补充', priceVersion: PRICE_VERSION, thresholds, accepted, complete,
    wallMs: Math.round(performance.now() - start), summary, budget: await createBudget(config).snapshot(), rows }
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2), { mode: 0o600 })
  await writeFile(join(output, 'report.md'), `# Jev ${command} / ${split}\n\n模型：${config.model}；SDK 0.6.0；${new Date().toISOString()}\n\n数据集：${datasetHash}\n\n合成定向样例，未经人工复核。缺失用量与待核对费用见 JSON/账本。\n\n成功 ${summary.successes}/${rows.length}，失败 ${summary.failures}；成功请求 p50 ${summary.p50Ms ?? '未知'}ms、p95 ${summary.p95Ms ?? '未知'}ms。\n\n已知用量估算 $${summary.estimatedUsd.toFixed(6)}，未知用量 ${summary.unknownUsage} 次。其他 LLM 费用不包含在内。\n\n核查错误放行 ${summary.verification.falsePasses}/${summary.verification.negative}，快速通过覆盖率 ${summary.verification.coverage}。\n\n记忆误跳过 ${summary.memory.missedFacts}/${summary.memory.keep}，无新事实跳过率 ${summary.memory.skipRate}。\n\n通过保留集的阈值：${JSON.stringify(accepted)}。未列出的功能不能进入快速路径。\n\n完整逐例记录、混淆矩阵、独立 LLM 用量与所有失败均在 report.json。网络位置：请补充。\n`, { mode: 0o600 })
  async function atomic(path: string, value: unknown) { const temp = `${path}.${runId}.tmp`; await writeFile(temp, JSON.stringify(value, null, 2), { mode: 0o600 }); await rename(temp, path) }
  if (command === 'eval' && split === 'calibration' && complete) {
    await atomic(candidatePath, { model: config.model, schemaVersion: SCHEMA_VERSION, datasetHash, thresholds, reportPath: output })
  }
  if (command === 'eval' && split === 'holdout' && complete) {
    await atomic(join(config.directory, 'calibration.json'), { model: config.model, schemaVersion: SCHEMA_VERSION, datasetHash, holdoutPassed: true, ...accepted, reportPath: output })
  }
  console.log(`报告：${output}\n本地累计预算记录 $${report.budget.spentUsd.toFixed(6)}；未改变任何功能开关。`)
  if (rows.length !== cases.length || rows.some(r => !r.result.ok)) process.exitCode = 1
}
main().catch(error => { console.error(error instanceof UsageError ? error.message : 'Jev 测试未完成：请检查预算账本与报告目录。未自动重试或提高预算。'); process.exitCode = 1 })
