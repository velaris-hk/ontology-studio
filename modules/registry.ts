import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { ensure, Problem } from '../src/shared.ts'
import {
  contracts,
  stages,
  slug,
  manifest,
  verify,
  blueprint,
  type Stage,
  type Manifest,
  type Blueprint,
  type Report,
  type material,
} from './contract.ts'
import { evaluate, type Metric } from './market.ts'
import { builtins } from './builtins.ts'

export const remote = z.strictObject({
  alias: slug,
  pin: manifest,
  url: z.url(),
  tokenEnv: z.string().regex(/^STUDIO_MODULE_KEY_[A-Z0-9_]+$/),
  spaces: z.array(z.string()).min(1),
})
export type Entry = { alias: string; pin: Manifest; remote: boolean; binding?: string }
export const chain = z.array(slug).min(4).max(8)
export const defaults = stages.map((s) => 'studio-' + s)
export type Budget = { timeout: number; bytes: number }
export type Admission = <T>(entry: Entry, input: unknown, work: (budget: Budget) => Promise<T>) => Promise<T>
export class Registry {
  admission?: Admission
  entries = new Map<string, Entry>()
  #metrics = new Map<string, Metric[]>()
  registerMetrics(alias: string, pin: Manifest, metrics: Metric[]) {
    ensure(!this.entries.has(alias), '模块别名冲突')
    this.entries.set(alias, { alias, pin, remote: false })
    this.#metrics.set(alias, metrics)
  }
  #routes = new Map<string, z.infer<typeof remote>>()
  constructor(s: string, settings: unknown = []) {
    for (const [alias, m] of builtins) this.entries.set(alias, { alias, pin: m.manifest, remote: false })
    for (const r of remote.array().max(64).parse(settings)) {
      if (!r.spaces.includes(s)) continue
      const url = new URL(r.url)
      ensure(
        !url.username &&
          !url.password &&
          !url.search &&
          !url.hash &&
          url.pathname === '/' &&
          (url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1')),
        '模块需要 HTTPS 或本机回环地址',
      )
      ensure(!this.entries.has(r.alias), '模块别名冲突')
      const binding = createHash('sha256')
        .update(JSON.stringify([url.origin, r.tokenEnv]))
        .digest('hex')
      this.entries.set(r.alias, { alias: r.alias, pin: r.pin, remote: true, binding })
      this.#routes.set(r.alias, r)
    }
  }
  compose(aliases: string[]) {
    const entries = chain.parse(aliases).map((a) => {
      const e = this.entries.get(a)
      ensure(e, '模块不可用，请重新注册')
      return e
    })
    const order = entries.map((e) => e.pin.stage)
    ensure(
      new Set(order).size === order.length &&
        order[0] === 'semantic' &&
        order[1] === 'graph' &&
        order.at(-1) === 'impact' &&
        order.includes('quality'),
      '请按建模、建图、检查、评估的顺序组合，完整性校验必选',
      400,
    )
    return entries
  }
  async invoke<S extends Stage>(e: Entry, stage: S, input: z.infer<(typeof contracts)[S]['input']>) {
    ensure(e.pin.stage === stage, '模块能力不匹配')
    const c = contracts[stage],
      valid = c.input.parse(input)
    const work = async (budget: Budget) => this.dispatch(e, stage, valid, budget)
    return this.admission ? this.admission(e, valid, work) : work({ timeout: 12000, bytes: 3000000 })
  }
  private async dispatch<S extends Stage>(e: Entry, stage: S, valid: unknown, budget: Budget) {
    const c = contracts[stage]
    const metrics = this.#metrics.get(e.alias)
    if (metrics) {
      const b = blueprint.parse(valid)
      verify(b)
      const result =
        this.admission ||
        process.env.STUDIO_SANDBOX_IMAGE !== undefined ||
        process.env.STUDIO_REQUIRE_CONTAINER === '1'
          ? await (await import('./metric-runner.ts')).isolated(metrics, b, budget.timeout)
          : evaluate(metrics, b)
      return c.output.parse(result) as z.infer<(typeof contracts)[S]['output']>
    }
    if (!e.remote)
      return c.output.parse(builtins.get(e.alias)!.run(valid)) as z.infer<(typeof contracts)[S]['output']>
    const r = this.#routes.get(e.alias)!
    const token = process.env[r.tokenEnv]
    ensure(token && token.length >= 24, '未配置模块凭证', 503)
    try {
      const res = await fetch(new URL('/invoke', r.url), {
        method: 'POST',
        body: JSON.stringify(valid),
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(budget.timeout),
      })
      ensure(res.ok && res.body, '模块拒绝请求')
      const parts: Buffer[] = []
      let bytes = 0
      for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
        bytes += part.length
        ensure(bytes <= budget.bytes, '响应超限')
        parts.push(Buffer.from(part))
      }
      const result = z
        .strictObject({ manifest, value: z.unknown() })
        .parse(JSON.parse(Buffer.concat(parts).toString()))
      ensure(isDeepStrictEqual(result.manifest, e.pin), '模块版本已变化')
      return c.output.parse(result.value) as z.infer<(typeof contracts)[S]['output']>
    } catch {
      throw new Problem(502, e.pin.title + ' 未通过调用或版本核验，请检查部署后重试')
    }
  }
  async run(entries: Entry[], source: { data: z.infer<typeof material> } | { pack: Blueprint }) {
    const steps: { module: Entry; report?: Report }[] = []
    let b: Blueprint
    if ('data' in source) {
      const definition = await this.invoke(entries[0], 'semantic', source.data)
      const graph = await this.invoke(entries[1], 'graph', { definition, tables: source.data.tables })
      ensure(
        isDeepStrictEqual(definition, graph.definition) &&
          graph.nodes.length === source.data.tables.reduce((n, t) => n + t.rows.length, 0) &&
          !graph.cases.length &&
          !graph.checks?.length,
        '图谱输出与输入结构、记录数量不一致',
      )
      b = graph
      steps.push({ module: entries[0] }, { module: entries[1] })
    } else b = blueprint.parse(source.pack)
    verify(b)
    ensure(
      !b.checks?.length || entries.some((e) => e.pin.stage === 'simulation'),
      '该方案需要规则试算模块',
      400,
    )
    for (const e of entries.slice(2)) {
      const stage = e.pin.stage
      ensure(
        stage === 'quality' || stage === 'coverage' || stage === 'simulation' || stage === 'impact',
        '不支持的检查模块',
      )
      steps.push({ module: e, report: await this.invoke(e, stage, b) })
    }
    return { blueprint: b, steps }
  }
}
export async function registry(s: string, extra: z.infer<typeof remote>[] = []) {
  const file = process.env.STUDIO_MODULES
  const base = file ? remote.array().parse(JSON.parse(await readFile(file, 'utf8'))) : []
  return new Registry(s, [...base, ...extra])
}
