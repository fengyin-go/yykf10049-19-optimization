/** 工作台的记录、分页结果与操作回执。 */

// 通用数据行：业务模块与点位别名、改址待办等辅助集合共用的最小结构。
export type DataRow = {
  id: number
  [field: string]: string | number | boolean
}

// 业务模块记录固定带状态字段；辅助集合（别名、改址候选等）只需满足 DataRow。
export type EntryRow = DataRow & {
  status: string
  pending: boolean
  abnormal: boolean
}

export type ModuleMeta = {
  key: string
  name: string
  entity: string
  desc: string
  fields: string[]
  statuses: string[]
  actions: string[]
  actionTargets: Record<string, string>
  hold?: { action: string; source: string; match_field: string; source_status: string; message: string } | null
  metrics: string[]
}

export type PageResult = {
  items: EntryRow[]
  total: number
  page: number
  size: number
}

export type ActionResult = {
  ok: boolean
  message: string
}

export type OverviewResult = {
  cards: { label: string; value: number }[]
  modules: { name: string; created: number; pending: number; abnormal: number }[]
}
