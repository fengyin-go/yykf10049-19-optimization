<template>
  <section class="panel" data-testid="route-correction-panel">
    <header class="panel-head">
      <div>
        <h3>路线改址待办与目的地</h3>
        <p class="page-desc">
          路线绑定的是物理点而非展示编号：候选确认结果会同步到目的地，两处对得上；别名撤销只失效待处理候选，已确认地点不动。
        </p>
      </div>
      <button class="btn" type="button" data-testid="route-panel-refresh" @click="refresh">刷新待办</button>
    </header>

    <article v-for="view in views" :key="view.routeId" class="route-card" :data-testid="`route-card-${view.routeId}`" :data-status="view.routeStatus">
      <header class="route-card-head">
        <div>
          <strong>{{ view.routeCode }}</strong>
          <span class="badge" :class="view.routeStatus === '已确认' ? 'badge-ok' : 'badge-wait'">{{ view.routeStatus }}</span>
        </div>
        <div class="route-dest">
          <template v-if="view.locationId">
            <span class="muted-text">当前目的地：</span>
            <strong data-testid="route-dest-code">{{ view.locationCode }}</strong>
            <span class="muted-text">（物理点 #{{ view.locationId }}）</span>
            <span class="muted-text">{{ view.locationPlace }}</span>
          </template>
          <span v-else class="muted-text">尚未绑定目的地</span>
        </div>
      </header>

      <div v-for="correction in view.pendingCorrections" :key="correction.id" class="correction-block" :data-testid="`correction-${correction.id}`">
        <p class="correction-title">
          改址待办 #{{ correction.id }}：原号 <strong>{{ correction.sourceCode }}</strong>
          （待核物理点 #{{ correction.sourceLocationId }}）
        </p>
        <div class="pick-grid">
          <label v-for="point in locations" :key="String(point.id)" class="pick-item" :class="{ picked: chosen[correction.id]?.includes(Number(point.id)) }">
            <input
              type="checkbox"
              :value="Number(point.id)"
              :checked="isPicked(correction.id, Number(point.id))"
              :data-testid="`pick-${correction.id}-${point.id}`"
              @change="togglePick(correction.id, Number(point.id), ($event.target as HTMLInputElement).checked)"
            />
            <span>
              <strong>{{ point['点位编号'] }}</strong>
              <em class="muted-text">#{{ point.id }}</em>
              <small class="muted-text">{{ point['经纬度值'] }}</small>
            </span>
          </label>
        </div>
        <div class="correction-actions">
          <button class="btn primary" type="button" :data-testid="`submit-correction-${correction.id}`" @click="submitChoice(correction.id)">
            提交选择
          </button>
          <button class="btn" type="button" :data-testid="`keep-source-${correction.id}`" @click="keepSource(correction.id, correction.sourceLocationId)">
            按待核物理点 #{{ correction.sourceLocationId }} 完成定向
          </button>
        </div>
      </div>
      <p v-if="!view.pendingCorrections.length && view.routeStatus !== '已确认'" class="muted-text small">暂无待处理改址候选</p>

      <div class="reselect-row">
        <label class="create-field inline">
          <span>更改目的地（显式重选物理点）</span>
          <select v-model="reselect[view.routeId]" :data-testid="`reselect-${view.routeId}`">
            <option value="" disabled>选择目标物理点</option>
            <option v-for="point in locations" :key="String(point.id)" :value="Number(point.id)">
              {{ point['点位编号'] }} ｜ #{{ point.id }} ｜ {{ point['经纬度值'] }}
            </option>
          </select>
        </label>
        <button class="btn" type="button" :data-testid="`reselect-submit-${view.routeId}`" @click="reselectRoute(view.routeId)">
          更改目的地
        </button>
      </div>

      <footer v-if="view.archive" class="archive-box" :data-testid="`archive-${view.routeId}`">
        <span class="badge badge-off">历史归档</span>
        走完时采用编号 <strong>{{ view.archive.locationCode }}</strong>
        （物理点 #{{ view.archive.locationId }}），原地点：{{ view.archive.locationPlace }}
        <span class="muted-text">归档时间 {{ formatTime(view.archive.archivedAt) }}</span>
      </footer>
    </article>

    <p v-if="errorMessage" class="panel-error" data-testid="route-panel-error">{{ errorMessage }}</p>
    <p v-if="noticeMessage" class="panel-ok" data-testid="route-panel-notice">{{ noticeMessage }}</p>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'

import {
  listEntries,
  listRouteAddressViews,
  reselectRouteDestination,
  submitRouteCorrection,
} from '@/api/local-service'
import type { EntryRow } from '@/data/types'
import type { RouteAddressView } from '@/domain/route-correction'

const emit = defineEmits<{ (event: 'changed'): void }>()

const views = ref<RouteAddressView[]>([])
const locations = ref<EntryRow[]>([])
// 每条改址待办当前勾选的物理点 id 集合；允许选两个，用来演示冲突拦截。
const chosen = ref<Record<number, number[]>>({})
const reselect = ref<Record<number, string>>({})
const errorMessage = ref('')
const noticeMessage = ref('')

function formatTime(value: string): string {
  if (!value) return '—'
  return value.replace('T', ' ').replace(/\.\d+Z$/, ' UTC')
}

function chosenList(correctionId: number): number[] {
  if (!chosen.value[correctionId]) {
    chosen.value[correctionId] = []
  }
  return chosen.value[correctionId]
}

function isPicked(correctionId: number, locationId: number): boolean {
  return chosenList(correctionId).includes(locationId)
}

function togglePick(correctionId: number, locationId: number, checked: boolean): void {
  const list = chosenList(correctionId)
  if (checked) {
    if (!list.includes(locationId)) list.push(locationId)
  } else {
    chosen.value[correctionId] = list.filter((id) => id !== locationId)
  }
}

async function refresh() {
  views.value = listRouteAddressViews()
  locations.value = listEntries('location').items
}

async function submitChoice(correctionId: number) {
  errorMessage.value = ''
  noticeMessage.value = ''
  const ids = chosenList(correctionId)
  const result = submitRouteCorrection(correctionId, ids)
  if (!result.ok) {
    errorMessage.value = result.message
    return
  }
  chosen.value[correctionId] = []
  noticeMessage.value = result.message
  await refresh()
  emit('changed')
}

async function keepSource(correctionId: number, sourceLocationId: number) {
  errorMessage.value = ''
  noticeMessage.value = ''
  chosen.value[correctionId] = [sourceLocationId]
  const result = submitRouteCorrection(correctionId, [sourceLocationId])
  if (!result.ok) {
    errorMessage.value = result.message
    return
  }
  noticeMessage.value = result.message
  await refresh()
  emit('changed')
}

async function reselectRoute(routeId: number) {
  errorMessage.value = ''
  noticeMessage.value = ''
  const target = reselect.value[routeId]
  if (!target) {
    errorMessage.value = '请先选择要改往的物理点'
    return
  }
  const result = reselectRouteDestination(routeId, Number(target))
  if (!result.ok) {
    errorMessage.value = result.message
    return
  }
  reselect.value[routeId] = ''
  noticeMessage.value = result.message
  await refresh()
  emit('changed')
}

onMounted(refresh)
</script>
