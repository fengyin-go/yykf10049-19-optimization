import type { DataRow, EntryRow } from '@/data/types'

// 点位历史别名：点位编号只是可变的展示名，物理点身份以 location 表的 id 为准。
// 改号时登记一条「旧号 -> 新号」的别名，撤销后别名失效，不再参与检索。
export const ALIAS_MODULE = 'location_alias'
export const LOCATION_CODE_FIELD = '点位编号'

export type AliasStatus = '有效' | '已失效'

export interface LocationAlias {
  id: number
  locationId: number
  oldCode: string
  newCode: string
  status: AliasStatus
  reason: string
  createdAt: string
  revokedAt: string
}

// 命中来源必须能区分：当前编号的精确/包含命中，与经确认（有效）历史别名的命中。
export type HitSource = '精确匹配' | '当前编号包含' | '历史别名' | '历史别名包含'

export interface LocationHit {
  row: EntryRow
  source?: HitSource
  aliasId?: number
  aliasCode?: string
}

export function toAliases(rows: DataRow[]): LocationAlias[] {
  return rows.map((row) => ({
    id: Number(row.id),
    locationId: Number(row.locationId),
    oldCode: String(row.oldCode ?? ''),
    newCode: String(row.newCode ?? ''),
    status: String(row.status ?? '有效') === '已失效' ? '已失效' : '有效',
    reason: String(row.reason ?? ''),
    createdAt: String(row.createdAt ?? ''),
    revokedAt: String(row.revokedAt ?? ''),
  }))
}

export function toAliasRow(alias: LocationAlias): DataRow {
  return { ...alias }
}

export function activeAliases(aliasRows: DataRow[]): LocationAlias[] {
  return toAliases(aliasRows).filter((alias) => alias.status === '有效')
}

/**
 * 点位编号检索：当前编号与有效历史别名都能命中，失效别名不参与。
 * 同一物理点只返回一次，并标注命中来源；两种来源在结果上可明确区分。
 */
export function searchLocations(
  locationRows: EntryRow[],
  aliasRows: DataRow[],
  term: string,
): LocationHit[] {
  const keyword = term.trim()
  if (!keyword) {
    return locationRows.map((row) => ({ row }))
  }
  const aliases = activeAliases(aliasRows)
  const hits: LocationHit[] = []
  for (const row of locationRows) {
    const code = String(row[LOCATION_CODE_FIELD] ?? '')
    if (code === keyword) {
      hits.push({ row, source: '精确匹配' })
      continue
    }
    if (code.includes(keyword)) {
      hits.push({ row, source: '当前编号包含' })
      continue
    }
    const exact = aliases.find(
      (alias) => alias.locationId === Number(row.id) && alias.oldCode === keyword,
    )
    const partial = aliases.find(
      (alias) => alias.locationId === Number(row.id) && alias.oldCode.includes(keyword),
    )
    const alias = exact ?? partial
    if (alias) {
      hits.push({
        row,
        source: exact ? '历史别名' : '历史别名包含',
        aliasId: alias.id,
        aliasCode: alias.oldCode,
      })
    }
  }
  return hits
}

/** 登记历史别名；同一物理点同一旧号的有效别名复用，不重复造数据。 */
export function registerAlias(
  aliasRows: DataRow[],
  locationId: number,
  oldCode: string,
  newCode: string,
  now: string,
  reason = '',
): { aliases: LocationAlias[]; alias: LocationAlias } {
  const aliases = toAliases(aliasRows)
  const existing = aliases.find(
    (alias) =>
      alias.locationId === locationId && alias.oldCode === oldCode && alias.status === '有效',
  )
  if (existing) {
    return { aliases, alias: existing }
  }
  const id = Math.max(0, ...aliases.map((alias) => Number(alias.id) || 0)) + 1
  const alias: LocationAlias = {
    id,
    locationId,
    oldCode,
    newCode,
    status: '有效',
    reason,
    createdAt: now,
    revokedAt: '',
  }
  return { aliases: [...aliases, alias], alias }
}

/** 撤销别名：只把别名置为失效，调用方还要据此失效相关的待处理改址候选。 */
export function revokeAliasRecord(
  aliasRows: DataRow[],
  aliasId: number,
  now: string,
): LocationAlias[] {
  return toAliases(aliasRows).map((alias) =>
    alias.id === aliasId ? { ...alias, status: '已失效', revokedAt: now } : alias,
  )
}
