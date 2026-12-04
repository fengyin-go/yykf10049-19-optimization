import { MODULE_BY_KEY } from '@/data/modules'
import { allRows, listRows, resetRows, resetAllRows, saveRows } from '@/data/local-store'
import type { ActionResult, EntryRow, ModuleMeta, OverviewResult, PageResult } from '@/data/types'
import { domainFor } from '@/domain'
import {
  ALIAS_MODULE,
  LOCATION_CODE_FIELD,
  type LocationHit,
  registerAlias,
  revokeAliasRecord,
  searchLocations,
} from '@/domain/location-alias'
import {
  ARCHIVE_MODULE,
  CORRECTION_MODULE,
  DESTINATION_MODULE,
  type RouteAddressView,
  buildArchive,
  buildCorrectionsForRenumber,
  buildRouteAddressViews,
  destinationFor,
  invalidatePendingByAlias,
  markCorrectionConfirmed,
  reselectDestination,
  submitCorrectionChoices,
  toArchives,
  toCorrections,
  toDestinations,
} from '@/domain/route-correction'

// 会写进数据的「往回走」动作：命中就把这条记录标成异常态，看板上能一眼看出来。
const NEGATIVE_ACTIONS = ['撤回', '撤销', '作废', '拒绝', '驳回', '停用', '忽略', '下线', '回滚']

function nowStamp(): string {
  return new Date().toISOString()
}

export function moduleMeta(key: string): ModuleMeta {
  const meta = MODULE_BY_KEY.get(key)
  if (!meta) {
    throw new Error(`没有登记名为 ${key} 的业务模块`)
  }
  return meta
}

/**
 * 通用字段筛选。采样点位的「点位编号」走专用命中逻辑：
 * 当前编号精确/包含命中与经确认的历史别名命中都能检出，并在记录上标注命中来源。
 */
export function filterRows(rows: EntryRow[], filters: Record<string, string>): EntryRow[] {
  const pairs = Object.entries(filters).filter(([, value]) => value.trim() !== '')
  if (pairs.length === 0) {
    return rows
  }
  return rows.filter((row) =>
    pairs.every(([field, value]) => String(row[field] ?? '').includes(value.trim())),
  )
}

function filterLocationRows(
  rows: EntryRow[],
  filters: Record<string, string>,
  aliasRows: EntryRow[],
): EntryRow[] {
  const codeTerm = filters[LOCATION_CODE_FIELD] ?? ''
  const otherPairs = Object.entries(filters).filter(
    ([field, value]) => field !== LOCATION_CODE_FIELD && value.trim() !== '',
  )
  let hits: LocationHit[] = searchLocations(rows, aliasRows, codeTerm)
  if (otherPairs.length) {
    hits = hits.filter((hit) =>
      otherPairs.every(([field, value]) =>
        String(hit.row[field] ?? '').includes(value.trim()),
      ),
    )
  }
  return hits.map((hit) => ({
    ...hit.row,
    ...(hit.source ? { 命中来源: hit.source } : {}),
    ...(hit.aliasCode ? { 命中别名: hit.aliasCode } : {}),
  }))
}

export function listEntries(key: string, filters: Record<string, string> = {}): PageResult {
  if (key === 'location') {
    const matched = filterLocationRows(listRows(key), filters, listRows(ALIAS_MODULE))
    return { items: matched, total: matched.length, page: 1, size: matched.length }
  }
  const matched = filterRows(listRows(key), filters)
  return { items: matched, total: matched.length, page: 1, size: matched.length }
}

export function createEntry(key: string, values: Record<string, string>): ActionResult {
  const meta = moduleMeta(key)
  const missing = domainFor(key).validate(values)
  if (missing.length) {
    return { ok: false, message: `缺少必填字段：${missing.join('、')}` }
  }
  const rows = listRows(key)
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const entry: EntryRow = {
    id,
    ...Object.fromEntries(meta.fields.map((field) => [field, values[field]?.trim() ?? ''])),
    status: meta.statuses[0],
    pending: true,
    abnormal: false,
  }
  saveRows(key, [...rows, entry])
  return { ok: true, message: `${meta.entity}已登记` }
}

export function runAction(key: string, id: number, action: string): ActionResult {
  const meta = moduleMeta(key)
  const target = domainFor(key).actionTarget(action)
  if (!target) {
    return { ok: false, message: `${meta.entity}没有登记「${action}」这个动作` }
  }
  const rows = listRows(key)
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${id} 的${meta.entity}` }
  }
  const hold = meta.hold
  if (hold && action === hold.action) {
    const link = rows[index][hold.match_field]
    if (!link || listRows(hold.source).some(row => row[hold.match_field] === link && row.status === hold.source_status)) {
      return { ok: false, message: hold.message }
    }
  }
  const lastStatus = meta.statuses[meta.statuses.length - 1]
  const updated: EntryRow = {
    ...rows[index],
    status: target,
    pending: target !== lastStatus && target !== '已确认',
    abnormal: NEGATIVE_ACTIONS.some((verb) => action.startsWith(verb)),
  }
  const next = [...rows]
  next[index] = updated
  saveRows(key, next)
  // 路线走完（已确认）时冻结当时采用的点位号与地点，之后的更正改不到历史。
  if (key === 'route' && target === '已确认') {
    archiveRouteIfBound(id, updated)
  }
  return { ok: true, message: `${meta.entity}已${action}，当前状态「${target}」` }
}

export function resetModule(key: string): PageResult {
  resetRows(key)
  return listEntries(key)
}

/** 脚本化校验用：整库回到示例数据。 */
export function resetAllModules(): void {
  resetAllRows()
}

// ---------------------------------------------------------------------------
// 点位更正与历史别名
// ---------------------------------------------------------------------------

export type LocationAliasView = {
  id: number
  locationId: number
  oldCode: string
  newCode: string
  status: string
  reason: string
  createdAt: string
  revokedAt: string
}

export function listLocationAliases(locationId?: number): LocationAliasView[] {
  const aliases = listRows(ALIAS_MODULE).map((row) => ({
    id: Number(row.id),
    locationId: Number(row.locationId),
    oldCode: String(row.oldCode ?? ''),
    newCode: String(row.newCode ?? ''),
    status: String(row.status ?? '有效'),
    reason: String(row.reason ?? ''),
    createdAt: String(row.createdAt ?? ''),
    revokedAt: String(row.revokedAt ?? ''),
  }))
  return locationId === undefined ? aliases : aliases.filter((item) => item.locationId === locationId)
}

/**
 * 点位编号更正：改的是展示编号，物理点 id 不变。
 * 旧号登记为有效历史别名，并为引用该物理点的未完成路线生成改址候选。
 * 同名编号允许并存（另一条路线的 L-12 可以是独立物理点），系统不按名字做合并。
 */
export function renumberLocation(
  locationId: number,
  newCode: string,
  reason = '',
): ActionResult {
  const code = newCode.trim()
  if (!code) {
    return { ok: false, message: '新的点位编号不能为空' }
  }
  const locations = listRows('location')
  const index = locations.findIndex((row) => Number(row.id) === locationId)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${locationId} 的采样点位` }
  }
  const oldCode = String(locations[index][LOCATION_CODE_FIELD] ?? '')
  if (oldCode === code) {
    return { ok: false, message: '新点位编号与当前编号一致，无需更正' }
  }
  const now = nowStamp()
  const { aliases, alias } = registerAlias(
    listRows(ALIAS_MODULE),
    locationId,
    oldCode,
    code,
    now,
    reason,
  )
  saveRows(ALIAS_MODULE, aliases.map((item) => ({ ...item })))

  const updatedLocation: EntryRow = { ...locations[index], [LOCATION_CODE_FIELD]: code }
  saveRows('location', [...locations.slice(0, index), updatedLocation, ...locations.slice(index + 1)])

  const additions = buildCorrectionsForRenumber({
    routeRows: listRows('route'),
    destinationRows: listRows(DESTINATION_MODULE),
    correctionRows: listRows(CORRECTION_MODULE),
    sourceLocationId: locationId,
    oldCode,
    aliasId: alias.id,
    now,
  })
  if (additions.length) {
    saveRows(CORRECTION_MODULE, [...listRows(CORRECTION_MODULE), ...additions.map((item) => ({ ...item }))])
  }
  return {
    ok: true,
    message: `点位 ${oldCode} 已更正为 ${code}，生成 ${additions.length} 条路线改址待办`,
  }
}

/**
 * 撤销历史别名：别名失效后检索不再命中，挂在它上面的待处理候选一并失效；
 * 已确认的候选与路线目的地一律不动，先前确认的地点不会被改走。
 */
export function revokeLocationAlias(aliasId: number): ActionResult {
  const aliases = listRows(ALIAS_MODULE)
  const target = aliases.find((row) => Number(row.id) === aliasId)
  if (!target) {
    return { ok: false, message: '没有找到这条历史别名' }
  }
  if (String(target.status) === '已失效') {
    return { ok: false, message: '这条历史别名已经失效' }
  }
  const now = nowStamp()
  saveRows(ALIAS_MODULE, revokeAliasRecord(aliases, aliasId, now).map((item) => ({ ...item })))
  const nextCorrections = invalidatePendingByAlias(listRows(CORRECTION_MODULE), aliasId)
  saveRows(CORRECTION_MODULE, nextCorrections.map((item) => ({ ...item })))
  const invalidated = nextCorrections.filter(
    (item) => item.aliasId === aliasId && item.status === '已失效',
  ).length
  return { ok: true, message: `历史别名已撤销，${invalidated} 条待处理改址待办同步失效，已确认地点保持不变` }
}

// ---------------------------------------------------------------------------
// 路线改址待办与目的地
// ---------------------------------------------------------------------------

export function listRouteAddressViews(): RouteAddressView[] {
  return buildRouteAddressViews({
    routeRows: listRows('route'),
    destinationRows: listRows(DESTINATION_MODULE),
    correctionRows: listRows(CORRECTION_MODULE),
    archiveRows: listRows(ARCHIVE_MODULE),
    locationRows: listRows('location'),
  })
}

export function listRouteCorrections(routeId?: number) {
  const corrections = toCorrections(listRows(CORRECTION_MODULE))
  return routeId === undefined ? corrections : corrections.filter((item) => item.routeId === routeId)
}

/** 为尚未绑定目的地的路线建立物理点绑定（绑定的是物理点 id）。 */
export function bindRouteDestination(routeId: number, locationId: number): ActionResult {
  const route = listRows('route').find((row) => Number(row.id) === routeId)
  if (!route) {
    return { ok: false, message: `没有找到编号为 ${routeId} 的路线` }
  }
  const location = listRows('location').find((row) => Number(row.id) === locationId)
  if (!location) {
    return { ok: false, message: `没有找到编号为 ${locationId} 的采样点位` }
  }
  if (destinationFor(listRows(DESTINATION_MODULE), routeId)) {
    return { ok: false, message: '该路线已绑定目的地，改址请使用改址待办或「更改目的地」' }
  }
  const now = nowStamp()
  const next = reselectDestination({
    destinationRows: listRows(DESTINATION_MODULE),
    routeId,
    nextLocationId: locationId,
    nextCode: String(location[LOCATION_CODE_FIELD] ?? ''),
    nextPlace: String(location['经纬度值'] ?? ''),
    now,
  })
  saveRows(DESTINATION_MODULE, next.map((item) => ({ ...item })))
  return { ok: true, message: `路线 ${route['路线编号'] ?? routeId} 已绑定物理点位 ${location[LOCATION_CODE_FIELD] ?? locationId}` }
}

/**
 * 提交改址候选的确认结果：
 * 同时选两个物理点 -> 冲突，整单拒绝并保留原路线；
 * 单选且与路线实际待核物理点一致 -> 完成定向，结果同步到路线目的地待办；
 * 单选但物理点不同 -> 拒绝静默切换，需走 reselectRouteDestination 显式重选。
 */
export function submitRouteCorrection(
  correctionId: number,
  chosenLocationIds: number[],
): ActionResult {
  const check = submitCorrectionChoices({
    correctionRows: listRows(CORRECTION_MODULE),
    correctionId,
    chosenLocationIds,
  })
  if (!check.ok) {
    return check
  }
  const chosen = [...new Set(chosenLocationIds.map(Number))][0]
  const now = nowStamp()
  const corrections = markCorrectionConfirmed(
    listRows(CORRECTION_MODULE),
    correctionId,
    chosen,
    now,
  )
  saveRows(CORRECTION_MODULE, corrections.map((item) => ({ ...item })))

  const correction = corrections.find((item) => item.id === correctionId)
  if (correction) {
    const location = listRows('location').find((row) => Number(row.id) === chosen)
    const next = reselectDestination({
      destinationRows: listRows(DESTINATION_MODULE),
      routeId: correction.routeId,
      nextLocationId: chosen,
      nextCode: String(location?.[LOCATION_CODE_FIELD] ?? correction.sourceCode),
      nextPlace: String(location?.['经纬度值'] ?? ''),
      now,
    })
    saveRows(DESTINATION_MODULE, next.map((item) => ({ ...item })))
  }
  return { ok: true, message: '改址待办已确认，路线目的地已同步到选定的物理点位' }
}

/**
 * 显式更改目的地：保留经办实际选中的物理点。
 * 相同展示名不会自动切换，必须由经办在这里点名目标物理点。
 * 若该路线有挂起的改址待办，一并按重选结果确认，保证待办与目的地对得上。
 */
export function reselectRouteDestination(
  routeId: number,
  nextLocationId: number,
): ActionResult {
  const location = listRows('location').find((row) => Number(row.id) === nextLocationId)
  if (!location) {
    return { ok: false, message: `没有找到编号为 ${nextLocationId} 的采样点位` }
  }
  const now = nowStamp()
  const nextBindings = reselectDestination({
    destinationRows: listRows(DESTINATION_MODULE),
    routeId,
    nextLocationId,
    nextCode: String(location[LOCATION_CODE_FIELD] ?? ''),
    nextPlace: String(location['经纬度值'] ?? ''),
    now,
  })
  saveRows(DESTINATION_MODULE, nextBindings.map((item) => ({ ...item })))

  const corrections = toCorrections(listRows(CORRECTION_MODULE)).map((item) =>
    item.routeId === routeId && item.status === '待处理'
      ? { ...item, status: '已确认' as const, chosenLocationId: nextLocationId, confirmedAt: now, note: '经办显式更改目的地' }
      : item,
  )
  saveRows(CORRECTION_MODULE, corrections.map((item) => ({ ...item })))
  return { ok: true, message: `路线目的地已更改为物理点位 ${location[LOCATION_CODE_FIELD] ?? nextLocationId}，相关改址待办已同步` }
}

function archiveRouteIfBound(routeId: number, routeRow: EntryRow): void {
  const binding = destinationFor(listRows(DESTINATION_MODULE), routeId)
  if (!binding) {
    return
  }
  const location = listRows('location').find((row) => Number(row.id) === binding.locationId)
  if (!location) {
    return
  }
  const archives = buildArchive({
    archiveRows: listRows(ARCHIVE_MODULE),
    routeRow,
    locationRow: location,
    now: nowStamp(),
  })
  saveRows(ARCHIVE_MODULE, archives.map((item) => ({ ...item })))
}

export function listRouteArchives(routeId?: number) {
  const archives = toArchives(listRows(ARCHIVE_MODULE))
  return routeId === undefined ? archives : archives.filter((item) => item.routeId === routeId)
}

export function listRouteDestinations() {
  return toDestinations(listRows(DESTINATION_MODULE))
}

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+@-]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

export function exportEntries(
  key: string,
  filters: Record<string, string> = {},
): { filename: string; content: string } {
  const meta = moduleMeta(key)
  const header = ['id', ...meta.fields, 'status']
  const lines = [header.map(csvCell).join(',')]
  const rows =
    key === 'location'
      ? filterLocationRows(listRows(key), filters, listRows(ALIAS_MODULE))
      : filterRows(listRows(key), filters)
  for (const row of rows) {
    lines.push([row.id, ...meta.fields.map((field) => row[field] ?? ''), row.status].map(csvCell).join(','))
  }
  return { filename: `${meta.key}.csv`, content: `﻿${lines.join('\n')}` }
}

export function downloadEntries(key: string, filters: Record<string, string> = {}): void {
  const { filename, content } = exportEntries(key, filters)
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

export function loadOverview(): OverviewResult {
  const rows = allRows()
  const modules = [...MODULE_BY_KEY.values()].map((meta) => {
    const entries = rows[meta.key] ?? []
    return {
      name: meta.name,
      created: entries.length,
      pending: entries.filter((row) => row.pending).length,
      abnormal: entries.filter((row) => row.abnormal).length,
    }
  })
  const cards = [
    { label: '业务模块', value: modules.length },
    { label: '登记总量', value: modules.reduce((sum, item) => sum + item.created, 0) },
    { label: '待处理', value: modules.reduce((sum, item) => sum + item.pending, 0) },
    { label: '异常量', value: modules.reduce((sum, item) => sum + item.abnormal, 0) },
  ]
  return { cards, modules }
}
