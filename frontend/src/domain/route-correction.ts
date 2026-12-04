import type { DataRow, EntryRow } from '@/data/types'

// 路线改址：路线绑定的是物理点 id，而不是会变的展示编号。
// 点位更正会为引用旧点的未完成路线生成「改址候选」，经办确认后同步到路线目的地绑定；
// 候选失效不会改掉先前已确认的地点，路线走完时再冻结一份历史快照。
export const CORRECTION_MODULE = 'route_correction'
export const DESTINATION_MODULE = 'route_destination'
export const ARCHIVE_MODULE = 'route_archive'

export type CandidateStatus = '待处理' | '已确认' | '已失效'

export interface RouteCorrection {
  id: number
  routeId: number
  // 路线实际待核的物理点（稳定身份），展示名怎么变都不影响它。
  sourceLocationId: number
  sourceCode: string
  aliasId: number
  status: CandidateStatus
  // 经办最终选中的物理点；确认后才写入，且必须是物理点 id。
  chosenLocationId?: number
  confirmedAt: string
  note: string
}

export interface RouteDestination {
  id: number
  routeId: number
  locationId: number
  // 绑定时的展示信息，仅用于界面提示；权威地点以 locationId 实时解析。
  locationCode: string
  locationPlace: string
  updatedAt: string
}

export interface RouteArchive {
  id: number
  routeId: number
  routeCode: string
  // 走完那一刻采用的点位号与地点，永久冻结。
  locationId: number
  locationCode: string
  locationPlace: string
  archivedAt: string
}

function asNumber(value: unknown): number | undefined {
  if (value === '' || value === undefined || value === null) return undefined
  return Number(value)
}

export function toCorrections(rows: DataRow[]): RouteCorrection[] {
  return rows.map((row) => ({
    id: Number(row.id),
    routeId: Number(row.routeId),
    sourceLocationId: Number(row.sourceLocationId),
    sourceCode: String(row.sourceCode ?? ''),
    aliasId: Number(row.aliasId),
    status: String(row.status ?? '待处理') as CandidateStatus,
    chosenLocationId: asNumber(row.chosenLocationId),
    confirmedAt: String(row.confirmedAt ?? ''),
    note: String(row.note ?? ''),
  }))
}

export function toDestinations(rows: DataRow[]): RouteDestination[] {
  return rows.map((row) => ({
    id: Number(row.id),
    routeId: Number(row.routeId),
    locationId: Number(row.locationId),
    locationCode: String(row.locationCode ?? ''),
    locationPlace: String(row.locationPlace ?? ''),
    updatedAt: String(row.updatedAt ?? ''),
  }))
}

export function toArchives(rows: DataRow[]): RouteArchive[] {
  return rows.map((row) => ({
    id: Number(row.id),
    routeId: Number(row.routeId),
    routeCode: String(row.routeCode ?? ''),
    locationId: Number(row.locationId),
    locationCode: String(row.locationCode ?? ''),
    locationPlace: String(row.locationPlace ?? ''),
    archivedAt: String(row.archivedAt ?? ''),
  }))
}

/** 已完成（已确认）的路线不再产生改址候选，历史由归档承载。 */
export function isRouteOpen(routeRow: EntryRow): boolean {
  return routeRow.status !== '已确认'
}

export function destinationFor(destinationRows: DataRow[], routeId: number): RouteDestination | undefined {
  return toDestinations(destinationRows).find((item) => item.routeId === routeId)
}

/**
 * 点位改号后为每条绑定该物理点的未完成路线构造一条待处理候选。
 * 同一别名、同一路线已有候选（含待处理/已确认）时不重复生成。
 */
export function buildCorrectionsForRenumber(params: {
  routeRows: EntryRow[]
  destinationRows: DataRow[]
  correctionRows: DataRow[]
  sourceLocationId: number
  oldCode: string
  aliasId: number
  now: string
}): RouteCorrection[] {
  const { routeRows, destinationRows, correctionRows, sourceLocationId, oldCode, aliasId, now } = params
  const existing = toCorrections(correctionRows)
  const destinations = toDestinations(destinationRows)
  const additions: RouteCorrection[] = []
  let nextId = Math.max(0, ...existing.map((item) => item.id))
  for (const route of routeRows) {
    if (!isRouteOpen(route)) continue
    const binding = destinations.find((item) => item.routeId === Number(route.id))
    if (!binding || binding.locationId !== sourceLocationId) continue
    const duplicated = existing.some(
      (item) => item.routeId === Number(route.id) && item.aliasId === aliasId,
    )
    if (duplicated) continue
    nextId += 1
    additions.push({
      id: nextId,
      routeId: Number(route.id),
      sourceLocationId,
      sourceCode: oldCode,
      aliasId,
      status: '待处理',
      confirmedAt: '',
      note: '',
    })
  }
  return additions
}

/**
 * 批量提交改址选择：
 * - 必须只选一个物理点；一次选两个即视为冲突，整单拒绝、不改任何数据；
 * - 单选时只有与路线实际待核物理点一致才允许「完成定向」；
 *   不一致的换址必须走显式重选（reselectDestination），不在这里静默切换。
 */
export function submitCorrectionChoices(params: {
  correctionRows: DataRow[]
  correctionId: number
  chosenLocationIds: number[]
}): { ok: boolean; message: string } {
  const { correctionRows, correctionId, chosenLocationIds } = params
  const unique = [...new Set(chosenLocationIds.map(Number))]
  if (unique.length === 0) {
    return { ok: false, message: '请先为改址待办选择一个物理点位' }
  }
  if (unique.length > 1) {
    // 冲突处理：保留原路线与待办，交给经办重选。
    return { ok: false, message: '同一条改址待办只能定向到一个物理点位，已保留原路线请重新选择' }
  }
  const target = toCorrections(correctionRows).find((item) => item.id === correctionId)
  if (!target) {
    return { ok: false, message: '没有找到这条改址待办' }
  }
  if (target.status !== '待处理') {
    return { ok: false, message: `改址待办当前为「${target.status}」，不能再次确认` }
  }
  if (unique[0] !== target.sourceLocationId) {
    return {
      ok: false,
      message: '选择的物理点与路线实际待核点位不一致；若确需改址，请使用「更改目的地」显式重选',
    }
  }
  return { ok: true, message: '' }
}

export function markCorrectionConfirmed(
  correctionRows: DataRow[],
  correctionId: number,
  chosenLocationId: number,
  now: string,
  note = '',
): RouteCorrection[] {
  return toCorrections(correctionRows).map((item) =>
    item.id === correctionId
      ? { ...item, status: '已确认', chosenLocationId, confirmedAt: now, note: note || item.note }
      : item,
  )
}

/** 别名撤销：仅失效挂在该别名上、仍待处理的候选；已确认的地点原样保留。 */
export function invalidatePendingByAlias(
  correctionRows: DataRow[],
  aliasId: number,
): RouteCorrection[] {
  return toCorrections(correctionRows).map((item) =>
    item.aliasId === aliasId && item.status === '待处理'
      ? { ...item, status: '已失效', note: '历史别名已撤销' }
      : item,
  )
}

/** 显式重选目的地：物理点身份随之改变，绝不因展示名相同而自动发生。 */
export function reselectDestination(params: {
  destinationRows: DataRow[]
  routeId: number
  nextLocationId: number
  nextCode: string
  nextPlace: string
  now: string
}): RouteDestination[] {
  const { destinationRows, routeId, nextLocationId, nextCode, nextPlace, now } = params
  const bindings = toDestinations(destinationRows)
  const current = bindings.find((item) => item.routeId === routeId)
  const id = current?.id ?? Math.max(0, ...bindings.map((item) => item.id)) + 1
  const next: RouteDestination = {
    id,
    routeId,
    locationId: nextLocationId,
    locationCode: nextCode,
    locationPlace: nextPlace,
    updatedAt: now,
  }
  const rest = bindings.filter((item) => item.routeId !== routeId)
  return [...rest, next]
}

/** 路线走完时冻结当时采用的点位号与地点；归档后任何改号都改不到它。 */
export function buildArchive(params: {
  archiveRows: DataRow[]
  routeRow: EntryRow
  locationRow: EntryRow
  now: string
}): RouteArchive[] {
  const { archiveRows, routeRow, locationRow, now } = params
  const archives = toArchives(archiveRows)
  const routeId = Number(routeRow.id)
  const snapshot: RouteArchive = {
    id: Math.max(0, ...archives.map((item) => item.id)) + 1,
    routeId,
    routeCode: String(routeRow['路线编号'] ?? ''),
    locationId: Number(locationRow.id),
    locationCode: String(locationRow['点位编号'] ?? ''),
    locationPlace: String(locationRow['经纬度值'] ?? ''),
    archivedAt: now,
  }
  return [...archives.filter((item) => item.routeId !== routeId), snapshot]
}

export interface RouteAddressView {
  routeId: number
  routeCode: string
  routeStatus: string
  locationId?: number
  locationCode: string
  locationPlace: string
  pendingCorrections: RouteCorrection[]
  archive?: RouteArchive
}

/** 路线改址待办与目的地一览：点位查询列表和路线待办共用同一份底层数据。 */
export function buildRouteAddressViews(params: {
  routeRows: EntryRow[]
  destinationRows: DataRow[]
  correctionRows: DataRow[]
  archiveRows: DataRow[]
  locationRows: EntryRow[]
}): RouteAddressView[] {
  const { routeRows, destinationRows, correctionRows, archiveRows, locationRows } = params
  const bindings = toDestinations(destinationRows)
  const corrections = toCorrections(correctionRows)
  const archives = toArchives(archiveRows)
  return routeRows.map((route) => {
    const routeId = Number(route.id)
    const binding = bindings.find((item) => item.routeId === routeId)
    const location = binding
      ? locationRows.find((row) => Number(row.id) === binding.locationId)
      : undefined
    return {
      routeId,
      routeCode: String(route['路线编号'] ?? ''),
      routeStatus: String(route.status ?? ''),
      locationId: binding?.locationId,
      locationCode: location ? String(location['点位编号'] ?? '') : binding?.locationCode ?? '',
      locationPlace: location ? String(location['经纬度值'] ?? '') : binding?.locationPlace ?? '',
      pendingCorrections: corrections.filter(
        (item) => item.routeId === routeId && item.status === '待处理',
      ),
      archive: archives.find((item) => item.routeId === routeId),
    }
  })
}
