<script setup lang="ts">
import { computed, ref } from 'vue'
import { findHandoverByReceipt, publicCatalog, recordReceiptCheck, type ReceiptCheck } from '@/handover/ledger'
import { useLedger } from '@/handover/useLedger'
import { receiptMatchesAccepted, receiptMatchesHandover, type ReceiptDocument } from '@/handover/fileReceipt'
import { listAcceptedReceipts } from '@/desk/checks'

const { ledger, notice, error, run } = useLedger()
const receipt = ref<ReceiptDocument>()
const selection = ref(0)
const note = ref('')
const catalog = computed(() => publicCatalog(ledger.value))
const other = computed(() => catalog.value[selection.value])
const history = computed(() => ledger.value.checks.slice().reverse())
let loadRequest = 0

/** 回执指向的已领取交接；找不到时说明这份回执不是本机送出的。 */
const bound = computed(() => {
  if (!receipt.value) return undefined
  return findHandoverByReceipt(ledger.value, receipt.value)
})
/** 编辑台保留的办结核对凭据（回执从晚班电脑带回时登记在这里）。 */
const accepted = computed(() => {
  if (!receipt.value) return undefined
  return listAcceptedReceipts().find(item => item.draftId === receipt.value!.draftId
    && receiptMatchesAccepted(receipt.value!, item))
})
const boundMaterial = computed(() => bound.value
  ? ledger.value.materials.find(m => m.id === bound.value!.materialId)
  : undefined)
const boundRevision = computed(() => boundMaterial.value?.revisions.find(r => r.number === bound.value!.revision))
const bindingOk = computed(() => Boolean(receipt.value && (
  (bound.value && receiptMatchesHandover(receipt.value, bound.value))
  || accepted.value)))
const bindingSource = computed(() => accepted.value && !bound.value
  ? '与编辑台保留的回执相符'
  : bindingOk.value ? '与本地台账相符' : '台账中未找到这次送核')

async function openFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  const current = ++loadRequest
  error.value = ''
  notice.value = ''
  receipt.value = undefined
  if (!file) return
  try {
    const { readReceipt } = await import('@/handover/fileReceipt')
    const next = await readReceipt(file)
    if (current === loadRequest) receipt.value = next
  } catch (cause) {
    if (current === loadRequest) error.value = cause instanceof Error ? cause.message : '回执文件无法打开'
  }
}

function complete(result: ReceiptCheck['result']) {
  const document = receipt.value
  if (!document || !bindingOk.value) return
  const handoverId = bound.value?.id ?? accepted.value?.handoverId
  if (run(() => recordReceiptCheck(document.materialTitle, document.revision, result, note.value, handoverId), '核对结果已保存')) note.value = ''
}
</script>

<template>
  <section class="page handover-page">
    <header class="page-head"><div><h2>回执复核</h2><p class="page-desc">打开已领取的本地回执，与仍在发布目录里的材料交叉核对。</p></div></header>
    <label>打开内部回执 <input type="file" accept="application/json,.json" @change="openFile" /></label>
    <section v-if="receipt" class="handover-card" aria-label="回执正文">
      <h3>{{ receipt.materialTitle }} · 第 {{ receipt.revision }} 版</h3>
      <dl class="receipt-facts">
        <dt>续稿</dt><dd data-testid="receipt-draft">{{ receipt.draftLabel || receipt.draftId || '未标注（旧回执）' }}</dd>
        <dt>送核时刻</dt><dd>{{ receipt.submittedAt ? new Date(receipt.submittedAt).toLocaleString() : '—' }}</dd>
        <dt>实办席位</dt><dd data-testid="receipt-desk">{{ receipt.desk || '—' }}</dd>
        <dt>交接</dt><dd>{{ receipt.handoverId ? receipt.handoverId.slice(0, 8) : '—' }}</dd>
        <dt>关联核对</dt><dd data-testid="receipt-binding">{{ bindingSource }}</dd>
      </dl>
      <p class="handover-body">{{ receipt.body }}</p>
      <time :datetime="receipt.receivedAt">{{ new Date(receipt.receivedAt).toLocaleString() }}</time>
      <label v-if="catalog.length">选择参照材料 <select v-model.number="selection"><option v-for="(item, index) in catalog" :key="index" :value="index">{{ item.title }} · 第 {{ item.version }} 版</option></select></label>
      <p v-if="other" class="handover-body">{{ other.body }}</p>
      <p v-else>当前没有可对照的已核发材料</p>
      <label>核对说明 <input v-model="note" maxlength="300" /></label>
      <button class="btn primary" :disabled="!bindingOk" @click="complete('相符')">记为相符</button>
      <button class="btn" :disabled="!bindingOk" @click="complete('有出入')">记录出入</button>
      <p v-if="!bindingOk" class="error-text">这份回执与本地台账中的送核版本不一致，不能登记核对结论。</p>
    </section>
    <section aria-label="复核历史">
      <h3>复核历史</h3>
      <ul class="handover-list"><li v-for="item in history" :key="item.id">{{ item.title }} · 第 {{ item.revision }} 版 · {{ item.result }} · {{ item.note }}</li></ul>
      <p v-if="!history.length">暂无回执核对结果</p>
    </section>
    <p v-if="notice" role="status">{{ notice }}</p><p v-if="error" role="alert" class="error-text">{{ error }}</p>
  </section>
</template>
