import { useState } from 'react'
import type { Outcome } from '../src/orchestration-outcome.ts'
import { Check, ChevronDown, CircleAlert, LoaderCircle, RotateCw } from 'lucide-react'
import type { Dispatch } from '../src/orchestration.ts'
import type { Discovery } from '../src/implementation.ts'
import './orchestration.css'

export function OutcomeCheck({ check }: { check: () => Promise<Outcome> }) {
  const [data, setData] = useState<Outcome>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  async function verify() {
    setBusy(true)
    setError('')
    setData(undefined)
    try {
      setData(await check())
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="cc-outcome">
      <button disabled={busy} onClick={() => void verify()}>
        <RotateCw size={14} />
        {busy ? '正在复核签收与图谱…' : '核对发布后签收'}
      </button>
      {error && <p role="alert">{error}</p>}
      {data && (
        <div role="status">
          <strong>
            原生工作流 {data.native} 份 · Agent {data.agent} 份
          </strong>
          <p>
            同场景配对 {data.pairs} 组，结果差异 {data.differences} 组。经营贡献核对异常 {data.unbalanced} 份。
          </p>
          <p>
            规则调用 {data.calls} 次 · 重算 {data.recalculations} 次
          </p>
          <small>
            语义目录和方案图谱已复核。统计最近 60 份运行记录中，本版本每个场景和入口最新的有效演练签收。
          </small>
        </div>
      )}
    </div>
  )
}
const actions = {
  simulate: '校验规则与历史影响',
  semantic: '核对字段、单位和术语',
  prepare: '准备隔离图谱',
  build: '构建方案图谱',
  verify: '逐条核对关系与来源',
  done: '自动验证通过',
}
export function Orchestration({
  task: d,
  input,
  retry,
  error,
}: {
  task: Dispatch
  input?: Discovery
  retry?: () => void
  error?: string
}) {
  const a = input?.extraction,
    n = d.semantic,
    g = d.verified
  const failed = d.error || error
  const complete = d.phase === 'done'
  return (
    <div className="cc-run" data-phase={d.phase} data-failed={!!failed}>
      <details>
        <summary>
          {failed ? (
            <CircleAlert size={18} />
          ) : complete ? (
            <Check size={18} />
          ) : (
            <LoaderCircle size={18} className="cc-spin" />
          )}
          <span role="status">
            {failed ? '验证暂停' : actions[d.phase]}
            {!failed && d.phase === 'build' && d.graph?.step ? ' · 第 ' + d.graph.step + ' 步' : ''}
          </span>
          <small>
            {complete
              ? a || n || g
                ? [!!a, !!n, !!g].filter(Boolean).length + ' 个引擎'
                : '本地校验'
              : '查看进度'}
          </small>
          <ChevronDown size={15} />
        </summary>
        <dl>
          <dt>Ontology Anything</dt>
          <dd>
            {a
              ? [
                  a.documents ? a.documents + ' 份文档' : '',
                  a.graphs ? a.graphs + ' 张表 · ' + a.entities + ' 个实体' : '',
                ]
                  .filter(Boolean)
                  .join('，')
              : '无需转换文档或表格'}
          </dd>
          <dt>NVIDIA Auto Ontology</dt>
          <dd>
            {n
              ? n.terms + ' 个术语 · ' + n.columns + ' 个字段已核对'
              : complete
                ? '无语义变更'
                : '等待语义核对'}
          </dd>
          <dt>Helix Foundry</dt>
          <dd>
            {g
              ? g.subjects + ' 个主体 · ' + g.links + ' 条关系已追溯'
              : complete
                ? '无图谱变更'
                : d.graph
                  ? '在独立空间构图'
                  : '等待语义目录'}
          </dd>
        </dl>
        {d.key && (
          <small>
            方案指纹 {d.key.slice(0, 12)}
            {d.graph?.load ? '　图谱 ' + d.graph.load.slice(-8) : ''}
          </small>
        )}
      </details>
      {failed && (
        <div role="alert">
          <p>{failed}</p>
          {retry && (
            <button onClick={retry}>
              <RotateCw size={14} />
              重试本步
            </button>
          )}
        </div>
      )}
    </div>
  )
}
