import type { Release } from '../modules/market.ts'
import type { Solution } from '../modules/contract.ts'

// Bundled declarations are available offline. They aren't activated by opening the market.
function asset(version: string, expanded: boolean): Solution {
  return {
    id: 'asset-register',
    version,
    title: '资产台账',
    description: '试算设备与使用部门的归属关系。',
    blueprint: {
      definition: {
        types: [
          {
            key: 'Asset',
            label: '资产',
            fields: [
              { key: 'code', label: '资产编号', type: 'string', required: true },
              ...(expanded
                ? [{ key: 'hours', label: '累计工时', type: 'integer' as const, required: true }]
                : []),
            ],
          },
          {
            key: 'Team',
            label: '部门',
            fields: [{ key: 'name', label: '部门名称', type: 'string', required: true }],
          },
        ],
        links: [{ key: 'used_by', label: '使用部门', from: 'Asset', to: 'Team' }],
      },
      nodes: [
        {
          kind: 'Asset',
          code: 'A1',
          title: '检测仪',
          locator: '资产台账第 1 行',
          excerpt: '检测仪 A1',
          audience: 'business',
          values: { code: 'A1', ...(expanded ? { hours: 25 } : {}) },
        },
        {
          kind: 'Team',
          code: 'T1',
          title: '技术部',
          locator: '部门表第 1 行',
          excerpt: '技术部 T1',
          audience: 'business',
          values: { name: '技术部' },
        },
      ],
      edges: [{ from: 'A1', to: 'T1', relation: 'used_by', basis: '领用登记' }],
      cases: [],
      checks: expanded ? [{ kind: 'Asset', label: '工时非负', expression: 'Asset.hours >= 0' }] : [],
    },
  }
}
export function examples(): Release[] {
  return ['1.0.0', '1.1.0'].flatMap((version, i): Release[] => {
    const shared = { format: 'studio.market/1' as const, publisher: 'studio', requires: [] }
    return [
      {
        ...shared,
        tags: ['数据质量', '字段缺失', '完整度', '空缺'],
        notes: i ? '增加来源位置和孤立记录统计。' : '检查记录数量和空缺字段。',
        item: {
          kind: 'module',
          manifest: { id: 'completeness', title: '资料完整度', version, stage: 'quality', protocol: 1 },
          metrics: i ? ['records', 'missing', 'sources', 'isolated'] : ['records', 'missing'],
        },
      },
      {
        ...shared,
        tags: ['资产', '设备', '部门'],
        notes: i ? '新增累计工时字段及工时非负检查。' : '包含资产、部门和使用关联。',
        item: { kind: 'solution', pack: asset(version, !!i) },
      },
    ]
  })
}
