import { useEffect, useState } from 'react'
import { ArrowRight, ArrowUpRight, Bot, Copy, ListChecks, Wand2 } from 'lucide-react'
import type { AccessBoard, AccessPolicy } from '../examples/access.ts'
import type { Change } from '../src/access-plan.ts'
import { api, type Data } from './data.ts'

export type Proposal = {
  policy: AccessPolicy
  commands: string[]
  diff: Change[]
  affected: number
  previous: number
}

type Props = {
  d: Data
  board: AccessBoard
  manual: boolean
  proposal?: Proposal
  prepare: (value?: Proposal) => void
}

export function AccessAssistant({ d, board, manual, proposal, prepare }: Props) {
  const [text, write] = useState(proposal?.commands.join('\n') ?? '')
  const [ai, useAI] = useState(false)
  const [working, wait] = useState(false)
  const [error, warn] = useState('')
  const [invitation, setInvitation] = useState<{ token: string; expires: number }>()
  const [copied, copy] = useState(false)
  const space = d.space.id
  const example = d.scenarios.find((o) => o.code === 'D1011-L1')?.code ?? d.scenarios[0]?.code
  const presets = [
    ...(example
      ? [
          ['限制经办范围', '业务经办只看 ' + example + '\n业务经办仅用 原生工作流\n业务经办禁止 查看凭证原件'],
          ['访客只看图谱', '业务访客只看 ' + example + '\n业务访客隐藏 对象与字段'],
        ]
      : []),
    ['收紧登录要求', '手动确认登录\n空闲30分钟后退出'],
  ]
  function update(next: string) {
    if (proposal) prepare()
    write(next)
    warn('')
  }
  async function generate(commands?: string[]) {
    if (manual || working) return
    wait(true)
    warn('')
    prepare()
    try {
      const input = commands ? { commands } : { text, ai }
      const draft: Proposal = await api('/api/access/plan', space, { ...input, previous: board.version })
      prepare(draft)
    } catch (e) {
      warn((e as Error).message)
    } finally {
      wait(false)
    }
  }
  async function invite() {
    wait(true)
    warn('')
    copy(false)
    try {
      if (invitation) {
        await api('/api/access/collect', space, { token: invitation.token, cancel: true })
        setInvitation(undefined)
      } else {
        update('')
        setInvitation(await api('/api/access/invite', space, {}))
      }
    } catch (e) {
      warn((e as Error).message)
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    if (!invitation) return
    let stopped = false,
      timer: number
    const collect = async () => {
      try {
        const result = await api('/api/access/collect', space, { token: invitation.token })
        if (stopped) return
        if (result.commands) {
          setInvitation(undefined)
          write(result.commands.join('\n'))
          useAI(false)
          await generate(result.commands)
        } else timer = window.setTimeout(collect, 3000)
      } catch (e) {
        if (!stopped) {
          warn((e as Error).message)
          setInvitation(undefined)
        }
      }
    }
    timer = window.setTimeout(collect, 1200)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [invitation, space])
  async function copyInvite() {
    if (!invitation) return
    try {
      await navigator.clipboard.writeText(
        '请只提交一次权限草案。POST ' +
          location.origin +
          '/v1/access/plans\nAuthorization: Bearer ' +
          invitation.token +
          '\nContent-Type: application/json\nJSON 示例 ' +
          JSON.stringify({ commands: ['业务经办禁止 查看凭证原件', '空闲30分钟后退出'] }) +
          '\n仅限当前本机，禁止转发或记录此临时授权。',
      )
      copy(true)
    } catch {
      warn('无法写入剪贴板，请允许浏览器复制后再试。')
    }
  }
  const disabled = !!invitation || manual || working
  return (
    <div className="ac-stack ac-assist">
      <section>
        <div className="ac-line">
          <h2>
            <Wand2 size={18} />
            描述需要调整的权限
          </h2>
          <span className="ac-method">
            {ai ? '模型解析' : '本地指令'} · V{board.version}
          </span>
        </div>
        <textarea
          aria-label="权限需求"
          rows={4}
          maxLength={1600}
          disabled={disabled}
          value={text}
          placeholder={presets[0][1]}
          onChange={(e) => update(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && text.trim() && !disabled) void generate()
          }}
        />
        <div className="ac-line">
          <div className="ac-samples">
            {presets.map(([label, value]) => (
              <button
                key={label}
                disabled={disabled}
                onClick={() => {
                  update(value)
                  useAI(false)
                }}
              >
                {label}
                <ArrowUpRight size={13} />
              </button>
            ))}
          </div>
          <button className="primary" disabled={disabled || !text.trim()} onClick={() => void generate()}>
            {working ? '正在核对…' : '生成权限草案'}
            <ArrowRight size={15} />
          </button>
        </div>
        {manual ? (
          <p>已有手工修改，请先发布或重新载入后再生成草案。</p>
        ) : (
          <div className="ac-line">
            <p>每行一个要求，可一次调整多项。生成草案不会改变现有授权。</p>
            {board.ai && (
              <label className="ac-ai">
                <input
                  type="checkbox"
                  checked={ai}
                  disabled={disabled}
                  onChange={(e) => {
                    useAI(e.target.checked)
                    update(text)
                  }}
                />
                用 AI 理解自由描述
              </label>
            )}
          </div>
        )}
        {ai && <p>仅将输入内容和通用词表发送到已配置的模型服务。请勿输入真实姓名、客户资料或密钥。</p>}
        {error && <p role="alert">{error}</p>}
      </section>
      {proposal && (
        <section className="ac-diff" aria-label="权限变更预览">
          <div className="ac-line">
            <h2>
              <ListChecks size={18} />
              {proposal.diff.length ? '确认变更范围' : '当前配置已满足要求'}
            </h2>
            <span className="ac-method">
              {proposal.diff.length} 项调整 · 涉及 {proposal.affected} 名成员
            </span>
          </div>
          {!!proposal.diff.length && (
            <p>同一身份的所有成员都会受到影响。请核对自动关闭的菜单和新增权限，再发布访问策略。</p>
          )}
          {proposal.diff.map((row, index) => (
            <div key={index} className="ac-delta">
              <strong>
                {row.target} · {row.field}
              </strong>
              <span>{row.before}</span>
              <ArrowRight size={15} />
              <b>{row.after}</b>
            </div>
          ))}
          <details>
            <summary>查看解析出的指令</summary>
            {proposal.commands.map((v, i) => (
              <p key={i}>{v}</p>
            ))}
          </details>
        </section>
      )}
      <section className="ac-tools">
        <div className="ac-line">
          <div>
            <h2>
              <Bot size={18} />
              让本机 Agent 提交草案
            </h2>
            <p>
              {invitation
                ? '等待一次提交，10 分钟内有效。仅向受信的本机 Agent 提供邀请。'
                : 'Agent 只能提交指令，不能读取成员、订单或发布权限。'}
            </p>
          </div>
          <div className="ac-samples">
            {invitation && (
              <button disabled={working} onClick={() => void copyInvite()}>
                <Copy size={14} />
                {copied ? '已复制' : '复制邀请'}
              </button>
            )}
            <button disabled={working || manual || !!proposal} onClick={() => void invite()}>
              {invitation ? '取消邀请' : '邀请 Agent'}
            </button>
          </div>
        </div>
        <details>
          <summary>支持的指令与用法</summary>
          <p>
            可用成员名或唯一标识，例如「授予 演练观察员 业务访客」「撤销 演练观察员
            业务访客」。管理员权限只能手动维护。
          </p>
          <p>
            可用「业务经办显示 记录与关联」「业务经办禁止 提交补证」「业务经办仅用
            Agent」「业务经办可看全部订单」。多个订单用顿号分隔。
          </p>
          <p>使用「自动登录」或「手动确认登录」选择进入方式，空闲时限支持 15、30、60、240、480 分钟。</p>
        </details>
      </section>
    </div>
  )
}
