import type { Solution } from '../../modules/contract.ts'
export const changqing: Solution = {
  id: 'changqing',
  version: '1.0.0',
  title: '长青制造',
  description: '沿设备、车间和工单追踪运行工时、归属关系与检修记录。',
  blueprint: {
    checks: [{ label: '运行工时非负', kind: 'Device', expression: 'Device.hours >= 0' }],
    definition: {
      types: [
        {
          key: 'Device',
          label: '设备',
          fields: [
            { key: 'no', label: '设备编号', type: 'string', required: true },
            { key: 'hours', label: '运行工时', type: 'integer', required: true },
          ],
        },
        {
          key: 'Room',
          label: '车间',
          fields: [{ key: 'city', label: '所在城市', type: 'string', required: true }],
        },
        {
          key: 'WorkOrder',
          label: '检修工单',
          fields: [{ key: 'status', label: '检修状态', type: 'string', required: true }],
        },
      ],
      links: [
        { key: 'in_room', label: '所属车间', from: 'Device', to: 'Room' },
        { key: 'maintains', label: '检修设备', from: 'WorkOrder', to: 'Device' },
      ],
    },
    nodes: [
      {
        kind: 'Room',
        code: 'W01',
        title: '装配一车间',
        values: { city: '杭州' },
        audience: 'business',
        locator: '车间清单 1',
        excerpt: '杭州装配一车间',
      },
      {
        kind: 'Device',
        code: 'M01',
        title: '数控车床',
        values: { no: 'M01', hours: 36 },
        audience: 'business',
        locator: '工时表 1',
        excerpt: '装配一车间，运行 36 小时',
      },
      {
        kind: 'Device',
        code: 'M02',
        title: '精密磨床',
        values: { no: 'M02', hours: 24 },
        audience: 'business',
        locator: '工时表 2',
        excerpt: '装配一车间，运行 24 小时',
      },
      {
        kind: 'WorkOrder',
        code: 'S01',
        title: '主轴巡检',
        values: { status: '已完成' },
        audience: 'business',
        locator: '检修台账 1',
        excerpt: 'M01 主轴巡检完成',
      },
    ],
    edges: [
      { from: 'M01', to: 'W01', relation: 'in_room', basis: '车间清单 1' },
      { from: 'M02', to: 'W01', relation: 'in_room', basis: '车间清单 1' },
      { from: 'S01', to: 'M01', relation: 'maintains', basis: '检修台账 1' },
    ],
    cases: [],
  },
}
