import {
  can,
  inRange,
  includesOrder,
  restricted,
  type Profile,
  type Action,
  type Menu,
} from '../examples/access.ts'
import { ensure } from './shared.ts'
import { hasWorkspace, toolsFor } from '../examples/workspace.ts'
import type { DB } from './db.ts'
import type { readState } from './catalog.ts'
import type { listRuns } from './runs.ts'
import { z } from 'zod'

type Input = Record<string, unknown>
const exact: Record<string, Action> = {
  'model/draft': 'model',
  'model/publish': 'publish',
  objects: 'source',
  links: 'source',
  import: 'source',
  'import/preview': 'source',
  sources: 'source',
  review: 'review',
  workspaces: 'create',
  apps: 'apps',
  'apps/disable': 'apps',
  'playground/resolve': 'apps',
  'native/prepare': 'native',
  confirm: 'confirm',
  'vouchers/inspect': 'upload',
  'vouchers/example': 'upload',
  'supplements/submit': 'upload',
  'supplements/review': 'approve',
  'vouchers/resolve': 'approve',
  'modeling/extract': 'model',
  'modeling/review': 'check',
  'modeling/publish': 'publish',
  'rules/draft': 'rule',
  'rules/simulate': 'rule',
  'rules/submit': 'rule',
  'rules/probe': 'rule',
  'rules/review': 'check',
  'rules/publish': 'publish',
  'ops/replay': 'replay',
  'ops/drill': 'compensate',
  'ops/ack': 'compensate',
  'ops/compensate': 'compensate',
  'dispatch/test': 'notify',
  'dispatch/retry': 'notify',
}
const views: Record<string, Menu[]> = {
  'rules/state': ['rules', 'bindings', 'feeds'],
  'modeling/state': ['modeling'],
  'ops/overview': ['ops', 'feeds'],
  'ops/detail': ['ops'],
  'ops/badge': ['ops'],
  'dispatch/board': ['dispatch'],
  'dispatch/detail': ['dispatch'],
  'org/overview': ['organization'],
  'vouchers/catalog': ['feeds', 'rules'],
  'vouchers/trial-state': ['rules', 'feeds'],
  'vouchers/sample-ledger': ['rules', 'feeds'],
}
const guard = (ok: unknown) => ensure(ok, '当前身份未获此菜单、操作或数据范围的访问权限', 403)
export function checkRequest(p: Profile, path: string, input: Input = {}) {
  if (path === '/api/state' || path === '/api/identity') return
  if (path.startsWith('/v1/')) {
    guard(p.key === 'owner' && can(p, 'apps'))
    return
  }
  guard(path.startsWith('/api/'))
  const route = path.slice(5)
  if (route === 'knowledge/feedback') {
    guard(hasWorkspace(p) && p.menus.includes('runs') && ['operator', 'owner'].includes(p.key))
    return
  }
  if (route === 'objective-tasks') {
    guard(!!p.post && can(p, 'claim') && can(p, 'close'))
    return
  }
  if (
    [
      'modules',
      'compositions',
      'market',
      'compose-ai',
      'flow-tasks',
      'tuning',
      'developer',
      'governance',
      'limits',
      'runtime',
    ].includes(route)
  ) {
    guard(
      !restricted(p) &&
        !p.post &&
        p.menus.includes('center') &&
        p.menus.includes('model') &&
        p.menus.includes('sources'),
    )
    guard(
      p.key === 'owner'
        ? can(p, 'source') &&
            can(p, 'model') &&
            can(p, 'publish') &&
            can(p, 'access') &&
            input.action !== 'review'
        : p.key === 'reviewer' &&
            can(p, 'check') &&
            can(p, 'review') &&
            ['status', 'review'].includes(String(input.action)),
    )
    return
  }
  if (route === 'workspace') {
    guard(hasWorkspace(p))
    return
  }
  if (route.startsWith('center/')) {
    guard(!restricted(p) && !p.post && p.menus.includes('center'))
    if (p.key === 'reviewer')
      guard(
        can(p, 'check') &&
          ['center/overview', 'center/tasks', 'center/review', 'center/foundry'].includes(route),
      )
    else
      guard(
        p.key === 'owner' &&
          route !== 'center/review' &&
          can(p, 'model') &&
          can(p, 'rule') &&
          can(p, 'feed') &&
          can(p, 'access') &&
          can(p, 'publish'),
      )
    if (route === 'center/foundry') {
      const action = (input.command as { action?: string } | undefined)?.action ?? input.action
      guard(p.key === 'owner' ? action !== 'review' : action === 'status' || action === 'review')
    }
    return
  }
  if (restricted(p))
    guard(
      /^dispatch\/(board|detail|move)$/.test(route) ||
        /^(runs|native\/prepare|confirm|vouchers\/(inspect|example|resolve|file|preview)|supplements\/(submit|review))$/.test(
          route,
        ),
    )
  if (Object.hasOwn(views, route)) {
    guard(views[route].some((m) => p.menus.includes(m)))
    return
  }
  let op: Action | undefined = Object.hasOwn(exact, route) ? exact[route] : undefined
  if (route === 'runs') {
    const entry = input.entry ?? 'board'
    guard(entry === 'native' || entry === 'agent' || (entry === 'board' && p.key === 'owner'))
    op = entry === 'agent' ? 'agent' : 'native'
  }
  if (route === 'vouchers/file' || route === 'vouchers/preview') op = 'download'
  else if (route === 'dispatch/move')
    op = (['claim', 'close', 'transfer'] as const).find((x) => x === input.action)
  else if (route.startsWith('dispatch/') && !op) op = 'configure'
  else if (route.startsWith('access/')) op = 'access'
  else if (route.startsWith('org/')) op = 'organization'
  else if (route.startsWith('feeds/') || (route.startsWith('vouchers/') && !op)) op = 'feed'
  guard(op && can(p, op))
}

function id(value: unknown) {
  const result = z.uuid().safeParse(value)
  ensure(result.success, '无权访问该记录', 403)
  return result.data
}
export async function visibleTickets(db: DB, s: string, p: Profile) {
  const rows = await db`select t.id,t.entry,r.scenario from incident_tickets t
 left join proof_impacts i on i.space=t.space and i.alert=t.alert
 left join runs r on r.space=i.space and r.id=i.run_id and r.entry=t.entry where t.space=${s}`
  const yes = new Set<string>(),
    no = new Set<string>()
  for (const r of rows) {
    if (!r.scenario) continue
    if (inRange(p, r.scenario, r.entry)) yes.add(r.id)
    else no.add(r.id)
  }
  return new Set([...yes].filter((k) => !no.has(k)))
}
export async function checkRows(db: DB, s: string, p: Profile, path: string, input: Input) {
  // Workspace queries and drafts validate both endpoints against the current visible graph.
  if (path === '/api/objective-tasks' || path === '/api/workspace' || path === '/api/knowledge/feedback') return
  if (!restricted(p)) return
  if (path === '/api/runs' || path === '/api/native/prepare') {
    guard(inRange(p, String(input.scenario), path === '/api/runs' ? String(input.entry) : 'native'))
    return
  }
  if (path === '/api/dispatch/move' || path === '/api/dispatch/detail') {
    guard((await visibleTickets(db, s, p)).has(id(path.endsWith('/move') ? input.ticket : input.id)))
    return
  }
  if (path.startsWith('/api/dispatch/') || path === '/api/identity') return
  const record = id(input.id)
  const [r] =
    path === '/api/vouchers/file' || path === '/api/vouchers/preview'
      ? await db`select r.entry,r.scenario from voucher_files f join runs r on (r.space,r.id)=(f.space,f.run_id) where f.space=${s} and f.id=${record}`
      : await db`select entry,scenario from runs where space=${s} and id=${record}`
  guard(r && inRange(p, r.scenario, r.entry))
}
export function selectState(
  p: Profile,
  state: Awaited<ReturnType<typeof readState>>,
  scenarios: Record<string, any>[],
  runs: Awaited<ReturnType<typeof listRuns>>,
) {
  const out = {
    ...state,
    objects: [...state.objects],
    links: [...state.links],
    facts: [...state.facts],
    sources: [...state.sources],
    releases: [...state.releases],
  }
  const data = p.menus.includes('graph') || p.menus.includes('runs')
  const allowed = data ? scenarios.filter((r) => includesOrder(p, r.code)) : []
  if (!p.menus.includes('audit')) out.history = []
  // Do not re-expose withheld evidence through the records page or its bootstrap payload.
  if (
    ['operator', 'manager', 'viewer'].includes(p.key) &&
    p.tools !== undefined &&
    !toolsFor(p).includes('knowledge')
  ) {
    out.facts = []
    out.sources = []
    out.links = out.links.map((r) => ({ ...r, basis: '' }))
  }
  if (p.scope === 'orders' || !data) {
    const ids = new Set(allowed.flatMap((r) => Object.values(r.object_ids)))
    out.objects = out.objects.filter((o) => ids.has(o.id))
    out.links = out.links.filter((l) => ids.has(l.from_id) && ids.has(l.to_id))
    out.facts = out.facts.filter((f) => ids.has(f.object_id))
    const sources = new Set(out.facts.map((f) => f.source_id))
    out.sources = out.sources.filter((t) => sources.has(t.id))
  }
  if (
    !p.menus.includes('model') &&
    !p.menus.includes('canvas') &&
    !p.menus.includes('rules') &&
    !p.menus.includes('bindings')
  ) {
    out.releases = out.releases.slice(0, 1).map((r) => ({
      ...r,
      note: '',
      actor: '',
      definition: { types: r.definition.types, links: r.definition.links },
    }))
    out.space = { ...out.space, draft: out.releases[0]?.definition ?? { types: [], links: [] } }
  }
  const visible = p.menus.includes('runs')
    ? runs.filter(
        (r) =>
          !restricted(p) || inRange(p, (r as Record<string, any>).scenario, (r as Record<string, any>).entry),
      )
    : []
  return {
    ...out,
    scenarios: allowed,
    runs: can(p, 'download')
      ? visible
      : visible.map((r) => ({ ...r, supplements: r.supplements.map((t) => ({ ...t, proof: null })) })),
  }
}
