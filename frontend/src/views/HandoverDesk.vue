<script setup lang="ts">
import { computed, ref } from 'vue'
import { internalReceipt, receivingDesks, receiveHandover, resolveHandover, type Desk } from '@/handover/ledger'
import { useLedger } from '@/handover/useLedger'

const { ledger, notice, error, run } = useLedger()
const desk = ref<Desk>('早班')
const selected = ref('')
const explanation = ref('')
const confirmed = ref(false)
const transfers = computed(() => ledger.value.handovers.filter(r => r.desk === desk.value))
const active = computed(() => transfers.value.find(r => r.id === selected.value))
const title = (key: string) => ledger.value.materials.find(r => r.id === key)?.title ?? '已归档材料'

function choose(item: { id: string }) {
  selected.value = item.id
  explanation.value = ''
  confirmed.value = false
}

function resolve(next: '已办结' | '已退回') {
  if (!confirmed.value) return
  if (run(() => { resolveHandover(selected.value, next, explanation.value); return true }, '办理结果已登记')) {
    explanation.value = ''
    confirmed.value = false
  }
}

async function exportReceipt() {
  const { downloadJson } = await import('@/handover/download')
  run(() => downloadJson('handover-receipt.json', internalReceipt(ledger.value, selected.value)), '内部回执已生成')
}
</script>

<template>
  <section class="page handover-page">
    <header class="page-head"><div><h2>接班办理</h2><p class="page-desc">领取已核发材料、核对实收正文，再办结或退回。</p></div></header>
    <label>值守席 <select v-model="desk" @change="selected = ''; explanation = ''; confirmed = false"><option v-for="name in receivingDesks" :key="name">{{ name }}</option></select></label>
    <ul class="handover-list">
      <li v-for="item in transfers" :key="item.id">
        <button class="btn" @click="choose(item)">{{ title(item.materialId) }} · 第 {{ item.revision }} 版</button>
        <span>{{ item.state }}</span>
      </li>
      <li v-if="!transfers.length">这个席位暂无交接</li>
    </ul>
    <section v-if="active" class="handover-card" aria-label="本次交接">
      <h3>{{ title(active.materialId) }} · {{ active.state }}</h3>
      <button v-if="active.state === '待领取'" class="btn primary" @click="run(() => receiveHandover(selected), '已领取材料')">领取材料</button>
      <template v-if="active.receipt">
        <h4>第 {{ active.receipt.revision }} 版实收正文</h4>
        <p v-if="active.receipt.draftLabel" class="desk-draft-tag">续稿：{{ active.receipt.draftLabel }}</p>
        <p class="handover-body">{{ active.receipt.body }}</p>
        <p v-if="active.receipt.source">来源 {{ active.receipt.source.title }} · {{ active.receipt.source.state }}</p>
        <p v-if="active.receipt.submittedAt">送核时刻 {{ new Date(active.receipt.submittedAt).toLocaleString() }}</p>
        <p>实办席位 {{ active.receipt.desk ?? active.desk }} · 交接 {{ active.id.slice(0, 8) }}</p>
        <label v-if="active.state === '已领取'" class="receipt-confirm">
          <input v-model="confirmed" type="checkbox" data-testid="confirm-received" />
          我已读到上列实收正文，确认可以按此版办理
        </label>
        <p v-if="active.receipt.resolution">办理说明 {{ active.receipt.resolution }}</p>
        <button class="btn" @click="exportReceipt">下载内部回执</button>
      </template>
      <div v-if="active.state === '已领取'" class="handover-form">
        <label>办理说明 <input v-model="explanation" maxlength="300" /></label>
        <div><button class="btn primary" :disabled="!confirmed" @click="resolve('已办结')">办结交接</button><button class="btn" :disabled="!confirmed" @click="resolve('已退回')">退回交接</button></div>
      </div>
    </section>
    <p v-if="notice" role="status">{{ notice }}</p>
    <p v-if="error" role="alert" class="error-text">{{ error }}</p>
  </section>
</template>
