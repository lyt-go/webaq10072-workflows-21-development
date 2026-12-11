/**
 * 现场简报编辑台的本地续稿台账。
 *
 * 草稿不再只存在于编辑框里：每次输入都会落盘，关页重开仍在。
 * 一份续稿可导出为可带走的本地文件，在另一台电脑接回后按 id 合并，
 * 因此两台电脑各自的未发布稿都不会被覆盖。
 */

export type DeskDraft = {
  id: string
  /** 显式稿件名称；留空时按正文内容推导。 */
  label: string
  body: string
  createdAt: string
  updatedAt: string
  /** 是否作为跨机续稿导出或接回过：这类稿件须走发布核对后才能发布。 */
  carried: boolean
  origin: 'local' | 'imported'
  /** 跨机带走时的快照：这版续稿导出过或核对办结过的正文。 */
  priorBodies?: string[]
}

export type DeskState = {
  version: 1
  drafts: DeskDraft[]
  currentId: string
}

export const DESK_STORAGE_KEY = 'field-bulletin:drafts:v1'
export const PUBLISHED_STORAGE_KEY = 'field-bulletin'
export const DEFAULT_BODY = '<p>北岭步道开放</p>'

const now = () => new Date().toISOString()
const newId = () => globalThis.crypto?.randomUUID?.() ?? `draft-${Date.now()}-${Math.random().toString(36).slice(2)}`

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

/** 从正文里取出便于识别的短名称，例如「东桥十一点」。 */
export function deriveDraftLabel(body: string): string {
  const text = body
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim()
  if (!text) return '未命名续稿'
  return text.length > 24 ? `${text.slice(0, 24)}…` : text
}

export function draftLabel(draft: DeskDraft): string {
  return draft.label.trim() || deriveDraftLabel(draft.body)
}

function isDraft(value: unknown): value is DeskDraft {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const item = value as Record<string, unknown>
  return typeof item.id === 'string' && item.id.length > 0 && item.id.length <= 100
    && typeof item.body === 'string' && item.body.length > 0 && item.body.length <= 60000
    && typeof item.createdAt === 'string' && Number.isFinite(Date.parse(item.createdAt))
    && typeof item.updatedAt === 'string' && Number.isFinite(Date.parse(item.updatedAt))
    && typeof item.label === 'string' && item.label.length <= 80
    && typeof item.carried === 'boolean'
    && (item.origin === 'local' || item.origin === 'imported')
}

function seedState(): DeskState {
  const legacy = typeof localStorage === 'undefined' ? null : localStorage.getItem(PUBLISHED_STORAGE_KEY)
  const body = legacy && legacy.trim() ? legacy : DEFAULT_BODY
  const draft: DeskDraft = {
    id: newId(), label: '', body, createdAt: now(), updatedAt: now(),
    carried: false, origin: 'local',
  }
  return { version: 1, drafts: [draft], currentId: draft.id }
}

export function readDeskState(): DeskState {
  const raw = localStorage.getItem(DESK_STORAGE_KEY)
  if (!raw) {
    const seeded = seedState()
    writeDeskState(seeded)
    return seeded
  }
  try {
    const loaded = JSON.parse(raw) as Partial<DeskState>
    if (loaded.version !== 1 || !Array.isArray(loaded.drafts) || !loaded.drafts.every(isDraft)) {
      throw new Error('续稿台账格式无法读取')
    }
    const drafts = loaded.drafts as DeskDraft[]
    if (!drafts.length) return seedState()
    const currentId = typeof loaded.currentId === 'string' && drafts.some(d => d.id === loaded.currentId)
      ? loaded.currentId
      : drafts[0].id
    return { version: 1, drafts, currentId }
  } catch {
    return seedState()
  }
}

export function writeDeskState(state: DeskState): void {
  localStorage.setItem(DESK_STORAGE_KEY, JSON.stringify(state))
}

export function listDeskDrafts(): DeskDraft[] {
  return readDeskState().drafts
}

export function currentDeskDraft(): DeskDraft {
  const state = readDeskState()
  return state.drafts.find(draft => draft.id === state.currentId) ?? state.drafts[0]
}

function mutate(operation: (state: DeskState) => void): DeskState {
  const state = readDeskState()
  operation(state)
  writeDeskState(state)
  return state
}

export function createDeskDraft(body = DEFAULT_BODY, label = ''): DeskDraft {
  const text = body.trim() || DEFAULT_BODY
  const draft: DeskDraft = {
    id: newId(), label: label.trim().slice(0, 80), body: text,
    createdAt: now(), updatedAt: now(), carried: false, origin: 'local',
  }
  mutate(state => { state.drafts.push(draft); state.currentId = draft.id })
  return clone(draft)
}

export function setCurrentDraft(id: string): void {
  mutate(state => {
    if (!state.drafts.some(draft => draft.id === id)) throw new Error('没有找到此续稿')
    state.currentId = id
  })
}

/** 编辑正文即落盘；不需要额外点保存。 */
export function updateDraftBody(id: string, body: string): void {
  const text = body.trim()
  if (!text || text.length > 60000) throw new Error('简报正文须为 1 至 60000 字符')
  mutate(state => {
    const draft = state.drafts.find(item => item.id === id)
    if (!draft) throw new Error('没有找到此续稿')
    draft.body = text
    draft.updatedAt = now()
  })
}

export function updateDraftLabel(id: string, label: string): void {
  const text = label.trim()
  if (text.length > 80) throw new Error('稿件名称不能超过 80 字符')
  mutate(state => {
    const draft = state.drafts.find(item => item.id === id)
    if (!draft) throw new Error('没有找到此续稿')
    draft.label = text
    draft.updatedAt = now()
  })
}

/** 标记为跨机续稿，之后发布必须经过晚班核对。 */
export function markDraftCarried(id: string): DeskDraft {
  const state = mutate(ledger => {
    const draft = ledger.drafts.find(item => item.id === id)
    if (!draft) throw new Error('没有找到此续稿')
    draft.carried = true
  })
  return clone(state.drafts.find(item => item.id === id)!)
}

/**
 * 接回一份带走的续稿。按 id 合并：已有同名 id 时以文件里的正文为准，
 * 没有时追加；当前稿默认保持不变，由调用方决定是否切换。
 */
export function importDeskDraft(
  incoming: { id: string; label: string; body: string; versions?: string[] },
  options: { makeCurrent?: boolean } = {},
): DeskDraft {
  const body = incoming.body.trim()
  if (!incoming.id.trim() || !body) throw new Error('续稿文件缺少标识或正文')
  const priorBodies = (incoming.versions ?? []).map(item => item.trim()).filter(Boolean)
  const state = mutate(ledger => {
    const existing = ledger.drafts.find(item => item.id === incoming.id)
    if (existing) {
      existing.body = body
      existing.label = incoming.label.trim().slice(0, 80)
      existing.updatedAt = now()
      existing.carried = true
      existing.origin = 'imported'
      existing.priorBodies = [...new Set([...(existing.priorBodies ?? []), ...priorBodies])]
    } else {
      ledger.drafts.push({
        id: incoming.id, label: incoming.label.trim().slice(0, 80), body,
        createdAt: now(), updatedAt: now(), carried: true, origin: 'imported', priorBodies,
      })
    }
    if (options.makeCurrent || !ledger.drafts.some(draft => draft.id === ledger.currentId)) {
      ledger.currentId = incoming.id
    }
  })
  return clone(state.drafts.find(draft => draft.id === incoming.id)!)
}

/** 这版正文是否还属于接回文件带来的历史版本（即可能已被核对过）。 */
export function isKnownVersion(draft: DeskDraft, body: string): boolean {
  return draft.body.trim() === body.trim()
    || (draft.priorBodies ?? []).some(item => item.trim() === body.trim())
}

/** 已发布简报：旧站「已发布」区的唯一来源。 */
export function readPublishedBody(): string {
  return localStorage.getItem(PUBLISHED_STORAGE_KEY) ?? ''
}

export function writePublishedBody(body: string): void {
  localStorage.setItem(PUBLISHED_STORAGE_KEY, body)
}
