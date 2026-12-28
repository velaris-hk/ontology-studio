import { PlanEditor, ScenarioPlans } from './recovery.tsx'
import { capabilities } from '../examples/recovery.ts'
import { useRef, useEffect } from 'react'
import {
  ArrowRight,
  Workflow,
  Bot,
  ShieldCheck,
  Plus,
  SlidersHorizontal,
  Split,
  Check,
  CircleAlert,
  Unlink,
  CircleCheck,
  MoveRight,
} from 'lucide-react'
import type { Spec } from '../src/rulebook.ts'
import type { Route } from '../src/routing.ts'
import { published, roles, type Data } from './data.ts'
import './routing.css'

type Param = { ref: string; type: string; label: string; entity: string }
type Props = {
  d: Data
  catalog: Record<string, string[]> | null
  program: Spec[]
  cur: string
  editable: boolean
  params: (expression: string) => Param[]
  select: (step: string) => void
  apply: (p: Spec[]) => void
  edit: () => void
  report?: { step: string; label: string; pass: boolean; outcome: string; error: string }[]
}
const typeName: Record<string, string> = {
  integer: '整数',
  boolean: '布尔',
  money: '金额（分）',
  string: '文本',
}
const actions: Record<string, string> = {
  continue: '继续原流程',
  resume: '原案续办并重算',
  need: '等待补证',
  record: '记录并继续',
  block: '停止办理',
}
const entries = [
  ['native', '原生工作流', Workflow],
  ['agent', 'Agent', Bot],
] as const

export function BindingBoard({
  d,
  catalog,
  program,
  cur,
  params,
  editable,
  select,
  apply,
  edit,
  report,
}: Props) {
  const rail = useRef<HTMLDivElement>(null)
  const customs = program.filter((t) => t.samples)
  const selected = customs.find((t) => t.step === cur) ?? customs[0]
  const b = selected?.binding
  useEffect(() => {
    const list = rail.current
    const el = list?.querySelector<HTMLButtonElement>('[aria-pressed=true]')
    if (list && el && list.scrollWidth > list.clientWidth) {
      list.scrollLeft +=
        el.getBoundingClientRect().left -
        list.getBoundingClientRect().left -
        (list.clientWidth - el.offsetWidth) / 2
    }
  }, [b?.node, cur])
  const c = d.integration
  if (!c || !catalog) return <div className="panel">请在已连接智脉的皓湖工作区配置规则绑定。</div>
  const args = selected ? params(selected.expression) : []
  const available = published(d).types.flatMap((t) =>
    t.fields.map((f) => ({ ref: t.key + '.' + f.key, type: f.type, label: f.label, entity: t.label })),
  )
  available.push({ ref: 'Result.gross', type: 'money', entity: 'R10 输出', label: '商品毛利' })
  const step = c.steps.find((t) => t.code === b?.node)
  const checks = report?.filter((t) => t.step === selected?.step)
  const owner = d.actor.role === 'owner'
  const update = (binding?: Route) => {
    if (!editable) return
    select(selected.step)
    apply(program.map((t) => (t.step === selected.step ? { ...t, binding } : t)))
  }
  const preset = () => {
    let n = 1
    while (program.some((t) => t.step === 'Custom' + n)) n++
    const step = 'Custom' + n
    const node = c.steps.find((t) => t.code === 'O09')!
    apply([
      ...program,
      {
        step,
        label: '退款差异补证',
        expression: 'Receipt.paidBack == Receipt.approved',
        samples: [
          {
            label: '核准金额已到账',
            values: { 'Receipt.paidBack': 18000, 'Receipt.approved': 18000 },
            expected: true,
          },
          {
            label: '少退一分',
            values: { 'Receipt.paidBack': 17999, 'Receipt.approved': 18000 },
            expected: false,
          },
        ],
        binding: {
          flow: c.version,
          node: node.code,
          role: node.role,
          entries: ['native', 'agent'],
          map: { 'Receipt.paidBack': 'Receipt.paidBack', 'Receipt.approved': 'Approval.proposed' },
          pass: 'resume',
          fail: 'need',
        },
      },
    ])
    select(step)
  }
  const chooseNode = (code: string) => {
    const node = c.steps.find((t) => t.code === code)!
    const map = Object.fromEntries(
      args.map((arg) => {
        const previous = b?.map[arg.ref] ?? ''
        const allowed = catalog[code]
        return [arg.ref, allowed.includes(previous) ? previous : allowed.includes(arg.ref) ? arg.ref : '']
      }),
    )
    const resume = code === b?.node && b?.pass === 'resume'
    update({
      flow: c.version,
      role: node.role,
      node: code,
      map,
      entries: b?.entries ?? ['native', 'agent'],
      recovery: resume ? b?.recovery : undefined,
      pass: resume ? 'resume' : 'continue',
      fail: resume ? 'need' : b?.fail === 'record' ? 'record' : 'block',
    })
  }
  const hasPreset = customs.some((t) => t.binding?.pass === 'resume' && t.binding.node === 'O09')
  return (
    <section className="rt">
      <div className="rs-row rt-top">
        <div className="rs-fill">
          <h2>自定义规则</h2>
          <small>皓湖退款与经营贡献 · {c.version}</small>
        </div>
        {customs.length > 0 && (
          <select value={selected.step} aria-label="选择绑定规则" onChange={(e) => select(e.target.value)}>
            {customs.map((t) => (
              <option key={t.step} value={t.step}>
                {t.label} · {t.binding?.node ?? '未绑定'}
              </option>
            ))}
          </select>
        )}
        {owner && !hasPreset && (
          <button onClick={preset}>
            <Plus size={15} />
            添加退款补证规则
          </button>
        )}
        <button
          onClick={() => {
            if (selected) select(selected.step)
            edit()
          }}
        >
          <SlidersHorizontal size={15} />
          {selected ? '查看规则与样本' : '前往规则中心'}
        </button>
      </div>
      <ScenarioPlans
        d={d}
        program={program}
        select={select}
        apply={apply}
        current={selected?.step}
        canAdd={editable}
      />
      {!selected ? (
        <div className="rt-empty">
          <Workflow size={38} />
          <h2>选择规则，连接智脉的办理节点</h2>
          <p>用皓湖模板把退款差异交给售后复核，或在规则中心新增独立判断后绑定。</p>
          <div className="rt-route">
            <span>O09 · 到账差异</span>
            <MoveRight />
            <span>补证复核</span>
            <MoveRight />
            <span>R12 · 经营贡献</span>
          </div>
        </div>
      ) : (
        <div className="rt-studio">
          <aside className="rt-rail">
            <strong>触发节点</strong>
            <small>在步骤首次取证后执行</small>
            <div className="rt-nodes" aria-label="流程节点" ref={rail}>
              {c.steps.map((t) => (
                <button
                  key={t.code}
                  aria-pressed={t.code === b?.node}
                  disabled={!editable}
                  onClick={() => chooseNode(t.code)}
                >
                  <code>{t.code}</code>
                  <span>{t.name}</span>
                  {t.code === b?.node ? <Check size={15} /> : <small>{roles[t.role]}</small>}
                </button>
              ))}
            </div>
          </aside>
          <div className="rt-main">
            <div className="rs-row">
              <h2 className="rs-fill">{selected.label}</h2>
              {b && editable && (
                <button onClick={() => update()}>
                  <Unlink size={14} />
                  解除绑定
                </button>
              )}
            </div>
            <code translate="no" className="rt-expr">{selected.expression}</code>
            {!b ? (
              <p className="rs-info">
                {editable
                  ? '请选择左侧触发节点，开始配置。'
                  : '此规则尚未绑定。可基于此版修改，再选择触发节点。'}
              </p>
            ) : (
              <>
                <div className="rt-channel">
                  <div className="rt-role">
                    <ShieldCheck size={18} />
                    <strong>{roles[b.role]}岗</strong>
                    <span>
                      {b.node} · {step?.name}
                    </span>
                  </div>
                  {entries.map(([key, name, Icon]) => (
                    <button
                      key={key}
                      aria-pressed={b.entries.includes(key)}
                      disabled={!editable || (b.entries.length === 1 && b.entries[0] === key)}
                      onClick={() =>
                        update({
                          ...b,
                          entries: b.entries.includes(key)
                            ? b.entries.filter((e) => e !== key)
                            : [...b.entries, key],
                        })
                      }
                    >
                      <Icon size={16} />
                      {name}
                      {b.entries.includes(key) && <Check size={14} />}
                    </button>
                  ))}
                </div>
                {b.flow !== c.version && (
                  <p className="rs-alert">绑定的流程版本已变化，请重新选择节点并验证。</p>
                )}
                <div className="rt-labels">
                  <strong>节点可用字段</strong>
                  <strong>规则参数</strong>
                </div>
                {args.map((f) => {
                  const options = available.filter((t) => catalog[b.node]?.includes(t.ref) && t.type === f.type)
                  return (
                    <div key={f.ref} className="rt-map">
                      <label>
                        <select
                          title={b.map[f.ref]}
                          aria-label={'映射 ' + f.ref}
                          value={b.map[f.ref] ?? ''}
                          disabled={!editable}
                          onChange={(e) => update({ ...b, map: { ...b.map, [f.ref]: e.target.value } })}
                        >
                          <option value="">{options.length ? '选择同类型字段' : '节点没有匹配的字段'}</option>
                          {options.map((t) => (
                            <option key={t.ref} value={t.ref}>
                              {t.entity} · {t.label}
                            </option>
                          ))}
                        </select>
                        <small>{b.map[f.ref] || '待配置'}</small>
                        <small className="rt-compact">
                          {available.find((t) => t.ref === b.map[f.ref])?.label}
                        </small>
                      </label>
                      <span aria-hidden="true" className="rt-arrow">
                        <i />
                        <ArrowRight size={16} />
                      </span>
                      <div>
                        <b>{f.label}</b> <small>{typeName[f.type]}</small>
                        <small>{f.ref}</small>
                      </div>
                    </div>
                  )
                })}
                <h3 className="rt-action-title">
                  <Split size={16} />
                  执行动作
                </h3>
                <div className="rt-branches">
                  <label>
                    <span>通过</span>
                    <select
                      aria-label="通过时动作"
                      disabled={!editable}
                      value={b.pass}
                      onChange={(e) =>
                        update({
                          ...b,
                          recovery:
                            e.target.value === 'resume'
                              ? (b.recovery ?? capabilities[b.node].preset)
                              : undefined,
                          pass: e.target.value as Route['pass'],
                          fail: e.target.value === 'resume' ? 'need' : b.fail === 'need' ? 'block' : b.fail,
                        })
                      }
                    >
                      <option value="continue">继续原流程</option>
                      {capabilities[b.node] && <option value="resume">补证通过后自动续办并重算</option>}
                    </select>
                  </label>
                  <label>
                    <span>未通过</span>
                    <select
                      aria-label="未通过时动作"
                      disabled={!editable}
                      value={b.fail}
                      onChange={(e) =>
                        update({
                          ...b,
                          recovery:
                            e.target.value === 'need'
                              ? (b.recovery ?? (b.node === 'O09' ? undefined : capabilities[b.node].preset))
                              : undefined,
                          fail: e.target.value as Route['fail'],
                          pass: e.target.value === 'need' ? 'resume' : 'continue',
                        })
                      }
                    >
                      <option value="block">停止办理</option>
                      <option value="record">仅记录，继续办理</option>
                      {capabilities[b.node] && <option value="need">暂停并等待补证</option>}
                    </select>
                  </label>
                </div>
                {b.recovery ? (
                  <PlanEditor
                    d={d}
                    node={b.node}
                    plan={b.recovery}
                    edit={editable}
                    change={(recovery) => update({ ...b, recovery })}
                  />
                ) : b.pass === 'resume' ? (
                  <>
                    {editable && (
                      <button
                        className="rp-upgrade"
                        onClick={() => update({ ...b, recovery: capabilities[b.node].preset })}
                      >
                        配置补证与重算
                      </button>
                    )}
                    <div className="rt-route">
                      <span>O09 复核回执</span>
                      <MoveRight />
                      <span>R02 冲减</span>
                      <MoveRight />
                      <span>R10 毛利</span>
                      <MoveRight />
                      <span>R12 贡献</span>
                    </div>
                  </>
                ) : (
                  <p className="rs-info">自定义动作不能跳过内置核验和原有人工裁定。</p>
                )}
              </>
            )}
            {!!checks?.length && (
              <div className="rt-checks">
                <strong>模拟明细</strong>
                {checks.map((r, i) => (
                  <div key={i} data-bad={!r.pass}>
                    {r.pass ? <CircleCheck size={15} /> : <CircleAlert size={15} />}
                    <span>{r.label}</span>
                    <small>{r.error || actions[r.outcome] || r.outcome}</small>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
