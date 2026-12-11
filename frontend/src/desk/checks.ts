/**
 * 编辑台保留的核对凭据：晚班办结后的内部回执，按续稿 id 归档。
 * 回执文件可以从另一台电脑带回来，因此发布核对不依赖同一份台账。
 */

export type AcceptedReceipt = {
  draftId: string
  draftLabel: string
  materialTitle: string
  revision: number
  body: string
  handoverId: string
  materialId?: string
  desk: string
  receivedAt: string
  resolution: string
  acceptedAt: string
}

const storageKey = 'field-bulletin:receipts:v1'

function readAll(): AcceptedReceipt[] {
  const raw = localStorage.getItem(storageKey)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is AcceptedReceipt =>
      item !== null && typeof item === 'object'
      && typeof (item as AcceptedReceipt).draftId === 'string'
      && typeof (item as AcceptedReceipt).body === 'string'
      && typeof (item as AcceptedReceipt).handoverId === 'string')
  } catch {
    return []
  }
}

function writeAll(items: AcceptedReceipt[]): void {
  localStorage.setItem(storageKey, JSON.stringify(items))
}

export function listAcceptedReceipts(): AcceptedReceipt[] {
  return readAll()
}

export function acceptedReceiptFor(draftId: string): AcceptedReceipt | undefined {
  return readAll().find(item => item.draftId === draftId)
}

export function acceptedReceiptsFor(draftId: string): AcceptedReceipt[] {
  return readAll().filter(item => item.draftId === draftId)
}

export function saveAcceptedReceipt(receipt: AcceptedReceipt): AcceptedReceipt {
  const items = readAll().filter(item => item.handoverId !== receipt.handoverId)
  items.push(receipt)
  writeAll(items)
  return receipt
}
