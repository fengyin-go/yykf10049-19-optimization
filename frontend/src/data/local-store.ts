import { SEED_ROWS } from './seed'
import type { DataRow, EntryRow } from './types'

// 本地持久化：数据放在 localStorage 里，刷新、关掉再打开都还在。
const STORAGE_KEY = 'field-sampler:entries'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function readStorage(): Record<string, DataRow[]> {
  const fallback = clone(SEED_ROWS)
  if (typeof window === 'undefined' || !window.localStorage) {
    return fallback
  }
  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (!raw) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback))
    return fallback
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, DataRow[]>
    return { ...fallback, ...parsed }
  } catch {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback))
    return fallback
  }
}

let cache: Record<string, DataRow[]> | null = null

export function allRows(): Record<string, DataRow[]> {
  if (cache === null) {
    cache = readStorage()
  }
  return cache
}

// 业务模块默认按 EntryRow 读取；辅助集合可指定自己的行类型。
export function listRows<T extends DataRow = EntryRow>(key: string): T[] {
  return (allRows()[key] ?? []) as T[]
}

export function saveRows(key: string, rows: DataRow[]): void {
  const next = { ...allRows(), [key]: rows }
  cache = next
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  }
}

export function resetRows(key: string): DataRow[] {
  const rows = clone(SEED_ROWS[key] ?? [])
  saveRows(key, rows)
  return rows
}

/** 全量回到示例数据并清空内存缓存，主要供脚本化校验使用。 */
export function resetAllRows(): Record<string, DataRow[]> {
  const seed = clone(SEED_ROWS)
  cache = seed
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(seed))
  }
  return seed
}

export function storageKey(): string {
  return STORAGE_KEY
}
