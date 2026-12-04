<template>
  <section class="panel" data-testid="location-correction-panel">
    <header class="panel-head">
      <div>
        <h3>点位编号更正与历史别名</h3>
        <p class="page-desc">
          更正只改展示编号，物理点身份不变；旧号保留为有效历史别名，查询 L-12 时精确命中与别名命中会分别标注。
        </p>
      </div>
    </header>

    <form class="panel-form" @submit.prevent="submitRenumber">
      <label class="create-field">
        <span>选择物理点位</span>
        <select v-model="form.locationId" data-testid="renumber-location" required>
          <option value="" disabled>请选择要更正的采样点位</option>
          <option v-for="row in locations" :key="String(row.id)" :value="Number(row.id)">
            #{{ row.id }} {{ row['点位编号'] }} ｜ {{ row['经纬度值'] }}
          </option>
        </select>
      </label>
      <label class="create-field">
        <span>新点位编号</span>
        <input v-model="form.newCode" data-testid="renumber-new-code" placeholder="例如 L-13" required />
      </label>
      <label class="create-field grow">
        <span>更正原因</span>
        <input v-model="form.reason" data-testid="renumber-reason" placeholder="选填" />
      </label>
      <button class="btn primary" data-testid="renumber-submit" type="submit">登记更正</button>
    </form>

    <div class="table-scroll">
      <table class="data-table">
        <thead>
          <tr>
            <th>别名ID</th><th>物理点</th><th>旧编号</th><th>更正后编号</th>
            <th>状态</th><th>登记时间</th><th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="alias in aliases" :key="alias.id" :data-testid="`alias-row-${alias.id}`" :data-status="alias.status">
            <td>{{ alias.id }}</td>
            <td>#{{ alias.locationId }}</td>
            <td><strong>{{ alias.oldCode }}</strong></td>
            <td>{{ alias.newCode }}</td>
            <td>
              <span class="badge" :class="alias.status === '有效' ? 'badge-ok' : 'badge-off'">{{ alias.status }}</span>
            </td>
            <td>{{ formatTime(alias.createdAt) }}</td>
            <td>
              <button
                v-if="alias.status === '有效'"
                class="link"
                type="button"
                :data-testid="`alias-revoke-${alias.id}`"
                @click="revoke(alias.id)"
              >
                撤销别名
              </button>
              <span v-else class="muted-text">已失效于 {{ formatTime(alias.revokedAt) }}</span>
            </td>
          </tr>
          <tr v-if="!aliases.length">
            <td colspan="7" class="empty-state">暂无历史别名</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-if="errorMessage" class="panel-error" data-testid="location-panel-error">{{ errorMessage }}</p>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'

import {
  listEntries,
  listLocationAliases,
  renumberLocation,
  revokeLocationAlias,
} from '@/api/local-service'
import type { EntryRow } from '@/data/types'

const emit = defineEmits<{ (event: 'changed'): void }>()

const locations = ref<EntryRow[]>([])
const aliases = ref<ReturnType<typeof listLocationAliases>>([])
const form = ref({ locationId: '', newCode: '', reason: '' })
const errorMessage = ref('')

function formatTime(value: string): string {
  if (!value) return '—'
  return value.replace('T', ' ').replace(/\.\d+Z$/, ' UTC')
}

async function refresh() {
  locations.value = listEntries('location').items
  aliases.value = listLocationAliases()
}

async function submitRenumber() {
  errorMessage.value = ''
  if (!form.value.locationId) {
    errorMessage.value = '请选择要更正的物理点位'
    return
  }
  const result = renumberLocation(Number(form.value.locationId), form.value.newCode, form.value.reason)
  if (!result.ok) {
    errorMessage.value = result.message
    return
  }
  form.value = { locationId: '', newCode: '', reason: '' }
  await refresh()
  emit('changed')
}

async function revoke(aliasId: number) {
  errorMessage.value = ''
  const result = revokeLocationAlias(aliasId)
  if (!result.ok) {
    errorMessage.value = result.message
    return
  }
  await refresh()
  emit('changed')
}

onMounted(refresh)
</script>
