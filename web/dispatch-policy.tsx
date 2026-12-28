import { askForConfirmation } from './i18n/locale.ts'
import type { Data } from './data.ts'
import { useState } from 'react'
import { ArrowDown, Plus, Save, Trash2 } from 'lucide-react'
import {
  dispatchEntries,
  dispatchRoles,
  causes,
  moments,
  draftPolicy,
  type Policy,
  type Level,
} from '../examples/dispatch.ts'
import type { Controls } from './dispatch-data.ts'

function Checks<K extends string>({
  options,
  values,
  on,
}: {
  options: Record<K, string>
  values: K[]
  on: (keys: K[]) => void
}) {
  return (
    <div className="ds-row">
      {(Object.keys(options) as K[]).map((key) => (
        <label className="ds-check" key={key}>
          <input
            type="checkbox"
            checked={values.includes(key)}
            onChange={(e) => on(e.target.checked ? [...values, key] : values.filter((x) => x !== key))}
          />
          {options[key]}
        </label>
      ))}
    </div>
  )
}
export function PolicyEditor({
  board,
  save,
  busy,
  edit,
  discard,
  team,
}: Controls & { team?: NonNullable<Data['integration']>['roster'] }) {
  const { policies, channels, feeds } = board
  const [cfg, set] = useState<Policy>(() =>
    structuredClone(
      policies[0]?.config ??
        draftPolicy(
          '*',
          channels
            .filter((c) => c.enabled && c.demo)
            .slice(0, 1)
            .map((c) => c.id),
        ),
    ),
  )
  const match = (scope: string, entry: string) =>
    policies.find((p) => p.config.scope === scope && p.config.entry === entry)
  const current = match(cfg.scope, cfg.entry)
  const [baseVersion, baseline] = useState(current?.version ?? 0)
  const conflict = (current?.version ?? 0) !== baseVersion
  const patch = (delta: Partial<Policy>) => {
    set({ ...cfg, ...delta })
    edit(true)
  }
  const load = (scope: string, entry: Policy['entry']) => {
    if (!discard()) return
    const saved = match(scope, entry)
    baseline(saved?.version ?? 0)
    const draft = draftPolicy(
      scope,
      channels
        .filter((c) => c.enabled && c.demo)
        .slice(0, 1)
        .map((c) => c.id),
    )
    const node = feeds.find((f) => f.id === scope)?.node
    if (node === 'O09') draft.handler = 'care'
    if (node === 'R12') draft.handler = 'finance'
    set(saved ? structuredClone(saved.config) : { ...draft, entry })
    edit(false)
  }
  const changeStage = (i: number, v: Partial<Policy['stages'][number]>) =>
    patch({ stages: cfg.stages.map((step, j) => (i === j ? { ...step, ...v } : step)) })
  const eligible = (key: string, escalation: boolean) =>
    !team ||
    cfg.entry === 'local' ||
    team.some(
      (r) =>
        r.role === key &&
        (cfg.entry === 'agent' || (escalation ? r.escalate : r.handle)) &&
        (cfg.entry === 'native' || (escalation ? r.agentEscalate : r.agentHandle)),
    )
  const channelLabels = Object.fromEntries(
    channels.map((c) => [c.id, c.title + (c.demo ? ' · 演练' : ' · 外部') + (c.enabled ? '' : ' · 已暂停')]),
  )
  const level = (x: Level, change: (v: Partial<Level>) => void) => (
    <>
      <div className="ds-fields">
        <label>
          告警级别
          <input
            required
            maxLength={18}
            value={x.severity}
            onChange={(e) => change({ severity: e.target.value })}
          />
        </label>
        <label>
          处理岗位
          <select
            aria-label="处理岗位"
            value={x.handler}
            onChange={(e) => change({ handler: e.target.value as Level['handler'] })}
          >
            {Object.entries(
              team ? Object.fromEntries(team.map((r) => [r.role, r.alias ?? r.title])) : dispatchRoles,
            ).map(([id, title]) => (
              <option key={id} value={id} disabled={!eligible(id, x !== cfg)}>
                {title}
              </option>
            ))}
          </select>
        </label>
      </div>
      <Checks options={channelLabels} values={x.channels} on={(channels) => change({ channels })} />
    </>
  )
  const submit = async () => {
    const external = channels.some(
      (c) => !c.demo && [cfg, ...cfg.stages].some((l) => l.channels.includes(c.id)),
    )
    if (cfg.enabled && external && !askForConfirmation('此策略会在匹配外部来源时实际发送通知。确认发布吗？')) return
    if (await save('policy', { config: cfg, previous: baseVersion }, '已发布新版本，现有工单沿用原策略')) {
      baseline(baseVersion + 1)
      edit(false)
    }
  }
  return (
    <div className="ds-split">
      <div className="ds-stack">
        <div className="ds-panel">
          <h2>生效范围</h2>
          <label>
            验真来源
            <select aria-label="验真来源" value={cfg.scope} onChange={(e) => load(e.target.value, cfg.entry)}>
              <option value="*">全部来源</option>
              {feeds.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.node} · {f.title}
                </option>
              ))}
            </select>
          </label>
          <label>
            办理入口
            <select
              aria-label="办理入口"
              value={cfg.entry}
              onChange={(e) => load(cfg.scope, e.target.value as Policy['entry'])}
            >
              {Object.entries(dispatchEntries).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <p>切换范围会载入对应策略。优先匹配指定来源，再匹配指定入口。停用的策略会阻止该范围建单。</p>
        </div>
        <div className="ds-panel">
          <h2>已发布策略 · {policies.length}</h2>
          {!policies.length && <p>发布后可在这里继续编辑。新版本只影响新工单。</p>}
          {policies.map((p) => (
            <button
              type="button"
              className="ds-item"
              key={p.id}
              aria-pressed={p.id === current?.id}
              onClick={() => load(p.config.scope, p.config.entry)}
            >
              <strong>{p.config.subject}</strong>
              <small>
                {feeds.find((f) => f.id === p.config.scope)?.title ?? '全部来源'} ·{' '}
                {dispatchEntries[p.config.entry]} · V{p.version}
                {!p.config.enabled && ' · 已停用'}
              </small>
            </button>
          ))}
        </div>
      </div>
      <form
        className="ds-panel ds-form"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <div className="ds-between">
          <h2>分派路径 · {baseVersion ? 'V' + baseVersion : '新策略'}</h2>
          {conflict && (
            <div role="alert">
              策略已更新，请先重新载入。
              <button type="button" onClick={() => load(cfg.scope, cfg.entry)}>
                重新载入
              </button>
            </div>
          )}
          <label className="ds-check">
            <input
              type="checkbox"
              checked={cfg.enabled}
              onChange={(e) => patch({ enabled: e.target.checked })}
            />
            启用策略
          </label>
        </div>
        <label>
          通知标题
          <input
            required
            maxLength={50}
            value={cfg.subject}
            onChange={(e) => patch({ subject: e.target.value })}
          />
        </label>
        <h3>触发条件</h3>
        <Checks options={causes} values={cfg.kinds} on={(kinds) => patch({ kinds })} />
        <h3>通知时点</h3>
        <Checks options={moments} values={cfg.events} on={(events) => patch({ events })} />
        <p>
          组织与权限中已配置的场景优先决定处理岗与首级升级岗。每级选择对应的接收渠道。演练来源只使用演练渠道，接收人由渠道决定。
        </p>
        <div className="ds-path">
          <fieldset>
            <legend>首次分派</legend>
            {level(cfg, patch)}
          </fieldset>
          <ArrowDown size={17} />
          <fieldset>
            <legend>超时催办</legend>
            <div className="ds-fields">
              <label>
                间隔秒数
                <input
                  type="number"
                  required
                  min={10}
                  max={604800}
                  value={cfg.remind || ''}
                  onChange={(e) => patch({ remind: Number(e.target.value) })}
                />
              </label>
              <label>
                最多催办次数
                <input
                  type="number"
                  required
                  min={0}
                  max={20}
                  value={cfg.limit}
                  onChange={(e) => patch({ limit: Number(e.target.value) })}
                />
              </label>
              <label>
                停止计时
                <select value={cfg.until} onChange={(e) => patch({ until: e.target.value as Policy['until'] })}>
                  <option value="claim">接单后停止</option>
                  <option value="close">结单后停止</option>
                </select>
              </label>
            </div>
            <p>次数为整张工单的上限，填 0 可关闭催办。升级时间从建单起累计，升级后须重新接单。</p>
          </fieldset>
          {cfg.stages.map((stage, i) => (
            <div key={i} className="ds-stage">
              <ArrowDown size={17} />
              <fieldset>
                <legend>第 {i + 1} 级升级</legend>
                <div className="ds-between">
                  <label>
                    建单后秒数
                    <input
                      required
                      type="number"
                      min={10}
                      max={2592000}
                      value={stage.after || ''}
                      onChange={(e) => changeStage(i, { after: Number(e.target.value) })}
                    />
                  </label>
                  <button type="button" onClick={() => patch({ stages: cfg.stages.filter((_, j) => i !== j) })}>
                    <Trash2 size={14} />
                    移除本级
                  </button>
                </div>
                {level(stage, (v) => changeStage(i, v))}
              </fieldset>
            </div>
          ))}
        </div>
        <div className="ds-between">
          <button
            type="button"
            disabled={cfg.stages.length === 3}
            onClick={() =>
              patch({
                stages: [
                  ...cfg.stages,
                  {
                    handler: 'ops',
                    severity: 'P1 紧急',
                    after: (cfg.stages.at(-1)?.after ?? cfg.remind) + 900,
                    channels: cfg.channels,
                  },
                ],
              })
            }
          >
            <Plus size={15} />
            添加升级
          </button>
          <button className="primary" disabled={busy || conflict || !channels.length}>
            <Save size={15} />
            发布策略
          </button>
        </div>
        {!channels.length && <p>先在「通知渠道」中添加一个接收渠道。</p>}
      </form>
    </div>
  )
}
