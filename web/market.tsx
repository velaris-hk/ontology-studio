import { searchText } from './i18n/locale.ts'
import { useEffect, useState } from 'react'
import {
  Boxes,
  PackageOpen,
  ArrowRight,
  Search,
  ShieldCheck,
  ChevronRight,
  FileCheck2,
  Check,
} from 'lucide-react'
import { api } from './data.ts'
import type { MarketItem } from '../src/market.ts'

type Props = {
  develop: () => void
  space: string
  owner: boolean
  initial: string
  wait: (task: () => Promise<void>) => Promise<void>
  sync: () => Promise<void>
  say: (s: string) => void
}
type Data = { items: MarketItem[]; orphaned: { id: string; digest: string }[] }
const categories = ['全部', '技术模块', '行业方案包', '已安装', '待审核']
const names: Record<string, string> = {
  quality: '完整性校验',
  coverage: '关联覆盖检查',
  graph: '图谱构建',
  semantic: '语义建模',
  simulation: '规则试算',
  impact: '变更评估',
  solution: '行业方案包',
}
export function Market({ space, owner, wait, sync, say, initial, develop }: Props) {
  const [board, set] = useState<Data>({ items: [], orphaned: [] })
  const [category, pick] = useState(owner ? '全部' : '待审核'),
    [search, filter] = useState(''),
    [focus, choose] = useState(initial),
    [reason, note] = useState('')
  const refresh = async () => set(await api('/api/market', space, { action: 'status' }))
  useEffect(() => {
    void wait(refresh)
  }, [])
  const families = [...new Set(board.items.map((v) => v.family))]
  const groups = families
    .map((f) => board.items.filter((v) => v.family === f))
    .filter((group) => {
      const [v] = group
      if (
        !group.some((t) =>
          searchText(t.title, t.family, t.author, ...t.tags).includes(search.toLowerCase()),
        )
      )
        return false
      return (
        category === '全部' ||
        (category === '技术模块' && v.stage !== 'solution') ||
        (category === '行业方案包' && v.stage === 'solution') ||
        (category === '已安装' && v.current) ||
        (category === '待审核' && group.some((t) => t.request))
      )
    })
  const main = (items: MarketItem[]) => items.find((t) => t.request) ?? items[0]
  const list = groups.find((group) => group.some((t) => t.digest === focus)) ?? groups[0] ?? []
  const active = list.find((t) => t.digest === focus) ?? main(list)
  const req = active?.request
  const setActive = (id: string) => {
    choose(id)
    note('')
    say('')
  }
  const post = (body: object, message: string) =>
    wait(async () => {
      await api('/api/market', space, body)
      await refresh()
      await sync()
      say(message)
      note('')
    })
  function review(approve: boolean) {
    if (req)
      void post(
        { action: 'review', id: req.id, digest: active.digest, reason, approve },
        approve ? '已安装，可在编排中使用' : '已退回申请',
      )
  }
  return (
    <div className="mk-page">
      <div className="mk-heading">
        <div>
          <h2>能力市场</h2>
          <p>按企业授权安装模块和方案包，升级保留已发布编排的原版本。</p>
        </div>
        <button className="fc-main" onClick={develop}>
          开发者中心 <ArrowRight size={16} />
        </button>
        <label className="fc-find">
          <Search size={16} />
          <input
            type="search"
            value={search}
            aria-label="搜索市场"
            placeholder="搜索模块、发布方和行业"
            onChange={(e) => filter(e.target.value)}
          />
        </label>
      </div>
      <div className="mk-tabs">
        {categories.map((c) => (
          <button
            key={c}
            aria-pressed={category === c}
            onClick={() => {
              pick(c)
              setActive('')
            }}
          >
            {c}
            {c === '待审核' ? ' ' + board.items.filter((i) => i.request).length : ''}
          </button>
        ))}
      </div>
      {owner &&
        board.orphaned.map((o) => (
          <p key={o.id}>
            原申请的发布方已不可用{' '}
            <button onClick={() => void post({ action: 'withdraw', ...o }, '已撤回')}>撤回失效申请</button>
          </p>
        ))}
      <div className="mk-layout">
        <div className="mk-list">
          {groups.map((group) => {
            const v = main(group),
              pkg = v.stage === 'solution',
              Glyph = pkg ? PackageOpen : Boxes
            return (
              <button
                key={v.family}
                aria-label={'查看 ' + v.title}
                aria-pressed={active.family === v.family}
                onClick={() => setActive(v.digest)}
              >
                <span className={'mk-glyph' + (pkg ? ' package' : '')}>
                  <Glyph size={24} />
                </span>
                <span>
                  <b>{v.title}</b>
                  <small>
                    {v.author}　·　{names[v.stage]}　·　{v.version}
                  </small>
                </span>
                <em>
                  {v.request
                    ? '待审核'
                    : v.current === v.version
                      ? '已安装'
                      : v.current
                        ? '可升级'
                        : pkg
                          ? '方案包'
                          : '技术模块'}
                </em>
                <ChevronRight size={15} />
              </button>
            )
          })}
          {!groups.length && <p>当前没有符合条件的内容。</p>}
          <details className="mk-guide">
            <summary>合作伙伴如何发布</summary>
            <p>
              使用项目中的发布工具创建合作伙伴标识，向平台管理员登记公钥及企业授权。签名后提交模块或方案包，企业可在这里分版本审核。
            </p>
            <code>pnpm market:publish init .local/partner</code>
            <a
              href="https://github.com/velaris-hk/ontology-studio/blob/main/docs/market.md"
              target="_blank"
              rel="noreferrer"
            >
              查看开发和发布指南 <ArrowRight size={14} />
            </a>
          </details>
        </div>
        {active && (
          <section className="mk-info">
            <div className="au-over">
              <ShieldCheck size={16} />
              {active.author}　/　{active.family}
            </div>
            <h3>
              {active.title} {active.certified && <small> · 已认证</small>}
            </h3>
            <label>
              发行版本
              <select value={active.digest} aria-label="发行版本" onChange={(e) => setActive(e.target.value)}>
                {list.map((t) => (
                  <option value={t.digest} key={t.digest}>
                    {t.version}
                    {t.current === t.version
                      ? ' · 当前'
                      : t.installed
                        ? ' · 旧版'
                        : t.request
                          ? ' · 待审核'
                          : ''}
                  </option>
                ))}
              </select>
            </label>
            <p>{active.notes}</p>
            <div className="mk-facts">
              {active.details.map((f) => (
                <span key={f}>{f}</span>
              ))}
            </div>
            <h4>安装影响</h4>
            <p>
              {active.current
                ? '当前使用 ' +
                  active.current +
                  '，有 ' +
                  active.affected +
                  ' 个发布版引用此版本。升级后仍可按原版本运行。'
                : '仅添加到本工作区的能力目录。'}
              {active.stage === 'solution' ? ' 已有本体和业务记录保持原样。' : ''}
            </p>
            {active.lastReason && <p>上次审核 · {active.lastReason}</p>}
            <details>
              <summary>版本核验信息</summary>
              <code>SHA-256 {active.digest}</code>
              <p>{active.tags.join(' · ')}</p>
            </details>
            {req && (
              <p className="fc-warning">
                {req.stale ? '授权或版本已变化，请撤回后重新申请。' : '等待另一位审核人确认安装。'}
              </p>
            )}
            {req && owner && (
              <button
                onClick={() =>
                  void post({ action: 'withdraw', id: req.id, digest: active.digest }, '申请已撤回')
                }
              >
                撤回申请
              </button>
            )}
            {req && !owner && (
              <>
                <textarea
                  aria-label="安装审核意见"
                  value={reason}
                  maxLength={120}
                  placeholder="请填写版本和影响核对意见"
                  onChange={(e) => note(e.target.value)}
                />
                <div className="fc-row">
                  <button disabled={!reason.trim()} onClick={() => review(false)}>
                    退回
                  </button>
                  <button
                    className="fc-main"
                    disabled={!reason.trim() || req.stale || req.mine}
                    onClick={() => review(true)}
                  >
                    <FileCheck2 size={16} />
                    通过并安装
                  </button>
                </div>
              </>
            )}
            {!req &&
              owner &&
              (active.blocked ? (
                <p className="mk-installed">
                  {active.installed && <Check size={15} />}
                  {active.blocked}
                </p>
              ) : (
                <button
                  className="fc-main"
                  onClick={() =>
                    void post(
                      {
                        action: 'request',
                        id: crypto.randomUUID(),
                        digest: active.digest,
                        previous: active.previous,
                      },
                      '申请已提交，请由另一人审核',
                    )
                  }
                >
                  {active.current ? '申请升级' : '申请安装'}
                  <ArrowRight size={15} />
                </button>
              ))}
          </section>
        )}
      </div>
    </div>
  )
}
