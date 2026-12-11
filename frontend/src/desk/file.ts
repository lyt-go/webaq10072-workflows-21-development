import type { DeskDraft } from './drafts'

/** 可带走的续稿本地文件格式。 */
export type DraftFile = {
  version: 1
  kind: 'field-bulletin-draft'
  draft: Pick<DeskDraft, 'id' | 'label' | 'body' | 'createdAt' | 'updatedAt' | 'carried'>
  /** 这份续稿经历过的正文版本，接回后用于判断旧回执是否还适用。 */
  versions?: string[]
}

export function draftFileFor(draft: DeskDraft, versions: string[] = []): DraftFile {
  return {
    version: 1,
    kind: 'field-bulletin-draft',
    draft: {
      id: draft.id, label: draft.label, body: draft.body,
      createdAt: draft.createdAt, updatedAt: draft.updatedAt, carried: true,
    },
    versions: versions.map(body => body.trim()).filter(Boolean),
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** 读取接回的续稿文件；同时接受旧版只有顶层字段的文件。 */
export async function readDraftFile(file: File): Promise<{ id: string; label: string; body: string; versions: string[] }> {
  if (file.size > 1024 * 1024) throw new Error('续稿文件不能超过 1 MiB')
  let value: unknown
  try { value = JSON.parse(await file.text()) }
  catch { throw new Error('续稿文件内容无法读取为 JSON') }
  if (!record(value)) throw new Error('未识别的续稿文件')
  if (value.version !== 1) throw new Error('续稿文件版本不受支持')
  const inner = record(value.draft) ? value.draft : value
  const { id, label, body } = inner
  if (typeof id !== 'string' || !id.trim() || id.length > 100) throw new Error('续稿文件缺少有效标识')
  if (typeof body !== 'string' || !body.trim() || body.length > 60000) throw new Error('续稿文件缺少有效正文')
  if (label !== undefined && typeof label !== 'string') throw new Error('续稿文件中的名称无效')
  const versions = Array.isArray(value.versions)
    ? value.versions.filter((item): item is string => typeof item === 'string' && item.length <= 60000)
    : []
  return { id, label: typeof label === 'string' ? label : '', body, versions }
}

export function draftFileName(label: string, id: string): string {
  const safe = label.trim().replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
  return `续稿-${safe || id.slice(0, 8)}.json`
}
