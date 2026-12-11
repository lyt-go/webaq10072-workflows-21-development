export type ReceiptDocument = {
  materialTitle: string
  body: string
  revision: number
  receivedAt: string
  /** 续稿与交接绑定信息；旧回执可能没有。 */
  draftId?: string
  draftLabel?: string
  materialId?: string
  handoverId?: string
  desk?: string
  submittedAt?: string
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export async function readReceipt(file: File): Promise<ReceiptDocument> {
  if (file.size > 1024 * 1024) throw new Error('回执文件不能超过 1 MiB')
  let value: unknown
  try { value = JSON.parse(await file.text()) }
  catch { throw new Error('回执文件内容无法读取为 JSON') }
  if (!record(value) || value.version !== 1 || !record(value.receipt)) throw new Error('未识别的回执格式')
  const { materialTitle, body, revision, receivedAt } = value.receipt
  if (typeof materialTitle !== 'string' || !materialTitle.trim() || materialTitle.length > 80
      || typeof body !== 'string' || !body.trim() || body.length > 60000
      || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1
      || typeof receivedAt !== 'string' || !Number.isFinite(Date.parse(receivedAt))) {
    throw new Error('回执缺少有效标题、正文、版本或领取时间')
  }
  const optional = value.receipt
  const text = (field: string) => typeof optional[field] === 'string' ? optional[field] as string : undefined
  return {
    materialTitle, body, revision, receivedAt,
    draftId: text('draftId'), draftLabel: text('draftLabel'),
    materialId: text('materialId'), handoverId: text('handoverId'),
    desk: text('desk'), submittedAt: text('submittedAt'),
  }
}

/** 回执是否确实对应台账里某次已领取的交接。 */
export function receiptMatchesHandover(
  receipt: ReceiptDocument,
  handover: { id: string; revision: number; desk: string; materialId: string; state: string; receipt?: { body: string } },
): boolean {
  return handover.revision === receipt.revision
    && handover.receipt?.body === receipt.body
    && (receipt.handoverId ? receipt.handoverId === handover.id : true)
    && (receipt.desk ? receipt.desk === handover.desk : true)
    && (receipt.materialId ? receipt.materialId === handover.materialId : true)
}

/** 回执是否对应编辑台保留的某份办结核对凭据（可来自另一台电脑）。 */
export function receiptMatchesAccepted(
  receipt: ReceiptDocument,
  accepted: { handoverId: string; body: string; desk: string; revision: number; materialId?: string },
): boolean {
  return accepted.revision === receipt.revision
    && accepted.body.trim() === receipt.body.trim()
    && accepted.handoverId === receipt.handoverId
    && (receipt.desk ? accepted.desk === receipt.desk : true)
    && (receipt.materialId && accepted.materialId ? accepted.materialId === receipt.materialId : true)
}
