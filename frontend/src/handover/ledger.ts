import { listRows } from '@/data/local-store'
import { MODULE_BY_KEY } from '@/data/modules'

export const materialKinds = ['简报正文', '离线摘录', '发布清单', '发布核对原件'] as const
export const receivingDesks = ['早班', '晚班', '发布值守'] as const
export type MaterialKind = typeof materialKinds[number]
export type Desk = typeof receivingDesks[number]

/** 续稿台账里的稳定标识：同一份续稿换电脑接回后仍保持不变。 */
export type DraftCheck = { draftId: string; draftLabel: string }
type Source = { module: string; row: number; title: string; state: string }
type Material = { id: string; title: string; kind: MaterialKind; revisions: Revision[] }
type Revision = { number: number; body: string; createdAt: string; state: '草稿' | '已核发' | '已撤回'; source?: Source; check?: DraftCheck; publishedAt?: string }
type Handover = { id: string; materialId: string; revision: number; desk: Desk; state: '待领取' | '已领取' | '已办结' | '已退回'; createdAt: string; receipt?: Receipt }
type Receipt = {
  materialTitle: string; body: string; kind: MaterialKind; revision: number; source?: Source
  receivedAt: string; resolution?: string
  /** 以下字段把回执绑定到具体续稿、送核版本与实办席位。 */
  draftId?: string; draftLabel?: string; materialId?: string; handoverId?: string
  desk?: Desk; submittedAt?: string
}
type Event = { id: string; at: string; action: string; target: string; desk?: Desk }
export type ReceiptCheck = { id: string; title: string; revision: number; result: '相符' | '有出入'; note: string; checkedAt: string; handoverId?: string }
type Ledger = { version: 1; materials: Material[]; handovers: Handover[]; events: Event[]; checks: ReceiptCheck[] }

const storageKey = 'inject-filter-desk:handover:v1'
const now = () => new Date().toISOString()
const id = () => globalThis.crypto?.randomUUID?.() ?? `local-${Date.now()}-${Math.random().toString(36).slice(2)}`

export function readLedger(): Ledger {
  const data = localStorage.getItem(storageKey)
  if (!data) return { version: 1, materials: [], handovers: [], events: [], checks: [] }
  const loaded = JSON.parse(data) as Partial<Ledger>
  if (loaded.version !== 1 || !Array.isArray(loaded.materials) || !Array.isArray(loaded.handovers) || !Array.isArray(loaded.events)) {
    throw new Error('交接台账格式无法读取')
  }
  return { version: 1, materials: loaded.materials, handovers: loaded.handovers, events: loaded.events,
    checks: Array.isArray(loaded.checks) ? loaded.checks : [] }
}

function update<T>(operation: (ledger: Ledger) => T): T {
  const ledger = readLedger()
  const result = operation(ledger)
  localStorage.setItem(storageKey, JSON.stringify(ledger))
  return result
}

function append(ledger: Ledger, action: string, target: string, desk?: Desk) {
  ledger.events.push({ id: id(), at: now(), action, target, desk })
}

function materialAt(ledger: Ledger, key: string) {
  const item = ledger.materials.find(r => r.id === key)
  if (!item) throw new Error('没有找到此材料')
  return item
}

function revisionAt(item: Material, number: number) {
  const revision = item.revisions.find(r => r.number === number)
  if (!revision) throw new Error('没有找到此材料版本')
  return revision
}

function handoverAt(ledger: Ledger, key: string) {
  const item = ledger.handovers.find(r => r.id === key)
  if (!item) throw new Error('没有找到此交接')
  return item
}

export function listSourceRecords() {
  return ['filter', 'whitelist', 'sanitize', 'batch'].flatMap(module => {
    const info = MODULE_BY_KEY.get(module)
    return info ? listRows(module).map(row => ({ module, row: row.id, title: `${info.name} · ${row[info.fields[0]]}`, state: row.status })) : []
  })
}

function makeRevision(number: number, body: string, source?: Source, check?: DraftCheck): Revision {
  const text = body.trim()
  if (!text || text.length > 60000) throw new Error('正文须为 1 至 60000 字符')
  return { number, body: text, createdAt: now(), state: '草稿', source, check }
}

export function registerMaterial(title: string, kind: MaterialKind, body: string, source?: Source, check?: DraftCheck) {
  const label = title.trim()
  if (!label || label.length > 80) throw new Error('标题须为 1 至 80 字符')
  if (!materialKinds.includes(kind)) throw new Error('材料类别无效')
  if (kind === '发布核对原件' && !check?.draftId) throw new Error('发布核对原件须关联一份续稿')
  return update(ledger => {
    const item = { id: id(), title: label, kind, revisions: [makeRevision(1, body, source, check)] }
    ledger.materials.push(item)
    append(ledger, '登记材料', item.id)
    return item.id
  })
}

export function reviseMaterial(key: string, body: string, source?: Source, check?: DraftCheck) {
  return update(ledger => {
    const item = materialAt(ledger, key)
    const number = item.revisions[item.revisions.length - 1].number + 1
    item.revisions.push(makeRevision(number, body, source, check))
    append(ledger, '登记修订', item.id)
  })
}

export function changeRelease(key: string, number: number, next: '已核发' | '已撤回') {
  return update(ledger => {
    const revision = revisionAt(materialAt(ledger, key), number)
    if (next === '已核发' && revision.state !== '草稿') throw new Error('只能核发草稿版本')
    if (next === '已撤回' && revision.state !== '已核发') throw new Error('只能撤回已核发版本')
    revision.state = next
    append(ledger, next === '已核发' ? '核发材料' : '撤回核发', key)
  })
}

export function dispatchMaterial(key: string, number: number, desk: Desk) {
  if (!receivingDesks.includes(desk)) throw new Error('接班席无效')
  return update(ledger => {
    const item = materialAt(ledger, key)
    const revision = revisionAt(item, number)
    if (revision.state !== '已核发') throw new Error('该版本当前未核发')
    if (item.kind === '发布核对原件' && !revision.check?.draftId) throw new Error('发布核对原件缺少续稿关联')
    const transfer: Handover = { id: id(), materialId: key, revision: number, desk, state: '待领取', createdAt: now() }
    ledger.handovers.push(transfer)
    append(ledger, '送交接班席', transfer.id, desk)
    return transfer.id
  })
}

export function receiveHandover(key: string) {
  return update(ledger => {
    const handover = handoverAt(ledger, key)
    if (handover.state !== '待领取') throw new Error('此交接已经受理')
    const material = materialAt(ledger, handover.materialId)
    const revision = revisionAt(material, handover.revision)
    if (revision.state !== '已核发') throw new Error('材料已失去领取资格')
    handover.receipt = {
      materialTitle: material.title, body: revision.body, revision: revision.number,
      kind: material.kind, source: revision.source, receivedAt: now(),
      materialId: material.id, handoverId: handover.id, desk: handover.desk,
      submittedAt: revision.createdAt,
      draftId: revision.check?.draftId, draftLabel: revision.check?.draftLabel,
    }
    handover.state = '已领取'
    append(ledger, '领取材料', key, handover.desk)
  })
}

export function resolveHandover(key: string, next: '已办结' | '已退回', explanation: string) {
  const reason = explanation.trim()
  if (!reason || reason.length > 300) throw new Error('办理说明须为 1 至 300 字符')
  return update(ledger => {
    const handover = handoverAt(ledger, key)
    if (handover.state !== '已领取' || !handover.receipt) throw new Error('只有已领取的交接可以办结或退回')
    handover.state = next
    handover.receipt.resolution = reason
    append(ledger, next === '已办结' ? '办结交接' : '退回交接', key, handover.desk)
  })
}

export function publicCatalog(ledger: Ledger) {
  return ledger.materials.flatMap(material => material.revisions.filter(r => r.state === '已核发').map(revision => ({
    title: material.title, kind: material.kind, version: revision.number, body: revision.body,
    draftLabel: revision.check?.draftLabel, draftId: revision.check?.draftId,
  })))
}

export function internalReceipt(ledger: Ledger, key: string) {
  const handover = handoverAt(ledger, key)
  if (!handover.receipt) throw new Error('尚无领取凭据')
  return { version: 1, ...handover }
}

export type CheckRelease = {
  materialId: string
  materialTitle: string
  revision: number
  body: string
  handoverId: string
  desk: Desk
  state: Handover['state']
  receivedAt?: string
  closedAt?: string
}

/**
 * 找出某份续稿已经被晚班核对办结的发布核对原件。
 * 只认实际送交、领取并办结的那一版，未办结或正文已改都不算。
 */
export function closedCheckReleases(ledger: Ledger, draftId: string): CheckRelease[] {
  return checkReleases(ledger, draftId).filter(release => release.state === '已办结')
}

/** 某份续稿的全部发布核对记录，含尚未办结的。 */
export function checkReleases(ledger: Ledger, draftId: string): CheckRelease[] {
  const results: CheckRelease[] = []
  for (const material of ledger.materials) {
    for (const revision of material.revisions) {
      if (revision.check?.draftId !== draftId) continue
      for (const handover of ledger.handovers) {
        if (handover.materialId !== material.id || handover.revision !== revision.number) continue
        results.push({
          materialId: material.id, materialTitle: material.title, revision: revision.number,
          body: revision.body, handoverId: handover.id, desk: handover.desk, state: handover.state,
          receivedAt: handover.receipt?.receivedAt,
          closedAt: handover.state === '已办结' ? handover.receipt?.receivedAt : undefined,
        })
      }
    }
  }
  return results
}

export function markRevisionPublished(materialId: string, number: number) {
  return update(ledger => {
    const revision = revisionAt(materialAt(ledger, materialId), number)
    if (!revision.publishedAt) revision.publishedAt = now()
    append(ledger, '保存已核对简报', materialId)
  })
}

export function recordReceiptCheck(title: string, revision: number, result: ReceiptCheck['result'], note: string, handoverId?: string) {
  const explanation = note.trim()
  if (!explanation || explanation.length > 300) throw new Error('核对说明须为 1 至 300 字符')
  return update(ledger => {
    const item = { id: id(), title, revision, result, note: explanation, checkedAt: now(), handoverId }
    ledger.checks.push(item)
    append(ledger, `回执核对${result}`, item.id)
    return item.id
  })
}

/** 按回执里的交接标识找到那条已领取交接（包括已办结的）。 */
export function findHandoverByReceipt(ledger: Ledger, receipt: { handoverId?: string; materialId?: string; revision?: number; body?: string }) {
  if (receipt.handoverId) {
    return ledger.handovers.find(r => r.id === receipt.handoverId)
  }
  return ledger.handovers.find(r => r.materialId === receipt.materialId && r.revision === receipt.revision
    && (!receipt.body || r.receipt?.body === receipt.body))
}
