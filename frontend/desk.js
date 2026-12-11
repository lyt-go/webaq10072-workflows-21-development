import { renderBulletin } from './bulletin.js'
import './src/styles/global.css'
import {
  DEFAULT_BODY, createDeskDraft, currentDeskDraft, draftLabel, importDeskDraft, isKnownVersion,
  listDeskDrafts, markDraftCarried, readPublishedBody, setCurrentDraft,
  updateDraftBody, updateDraftLabel, writePublishedBody,
} from './src/desk/drafts'
import { draftFileFor, draftFileName, readDraftFile } from './src/desk/file'
import {
  changeRelease, checkReleases, closedCheckReleases, dispatchMaterial, markRevisionPublished,
  readLedger, registerMaterial,
} from './src/handover/ledger'
import { acceptedReceiptFor, acceptedReceiptsFor, saveAcceptedReceipt } from './src/desk/checks'
import { downloadJson } from './src/handover/download'

const $ = (selector) => document.querySelector(selector)

const draftList = $('#draft-list')
const draftInput = $('#draft')
const labelInput = $('#draft-label')
const badge = $('#current-badge')
const carryNote = $('#carry-note')
const status = $('#draft-status')
const importStatus = $('#import-status')
const checkPanel = $('#check-panel')
const checkResult = $('#check-result')
const checkFileStatus = $('#check-file-status')
const publishNote = $('#publish-note')
const published = $('#published')

let draftId = ''

function message(text) { status.textContent = text }
function clearMessage() { status.textContent = '' }

function renderPublished() {
  const body = readPublishedBody()
  if (body) renderBulletin(published, body)
  else published.replaceChildren()
}

function renderList() {
  const drafts = listDeskDrafts()
  draftList.replaceChildren(...drafts.map(draft => {
    const item = document.createElement('li')
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'desk-draft-item'
    button.dataset.draftId = draft.id
    button.setAttribute('aria-current', draft.id === draftId ? 'true' : 'false')
    const tags = [draft.id === draftId ? '当前稿' : '', draft.carried ? '待核对' : ''].filter(Boolean)
    const name = document.createElement('span')
    name.className = 'desk-draft-name'
    name.textContent = draft.label.trim() || draft.body.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 24) || '未命名续稿'
    const meta = document.createElement('span')
    meta.className = 'desk-draft-meta'
    meta.textContent = tags.length ? `（${tags.join(' · ')}）` : ''
    button.append(name, meta)
    // 在编辑框失焦前完成选择，避免列表重绘吞掉点击。
    button.addEventListener('pointerdown', event => { event.preventDefault(); selectDraft(draft.id) })
    button.addEventListener('click', () => selectDraft(draft.id))
    item.append(button)
    return item
  }))
}

/** 只更新当前稿在列表里的文字，避免每次输入都重建节点。 */
function refreshListLabel() {
  const draft = currentDeskDraft()
  const button = draftList.querySelector(`[data-draft-id="${draft.id}"] .desk-draft-name`)
  if (button) button.textContent = draft.label.trim() || draftLabel(draft)
}

function renderCurrent() {
  const draft = currentDeskDraft()
  draftId = draft.id
  draftInput.value = draft.body
  labelInput.value = draft.label
  badge.textContent = `当前稿：${draftLabel(draft)}`
  badge.dataset.draftId = draft.id
  badge.dataset.carried = String(draft.carried)
  carryNote.textContent = draft.carried
    ? '这版续稿带走或接回过，发布前须由晚班核对办结。'
    : '日常简报可直接保存发布；跨机带走后才需要晚班核对。'
  $('#export-draft').textContent = '导出续稿文件'
}

function selectDraft(id) {
  setCurrentDraft(id)
  clearMessage()
  renderCurrent()
  renderList()
  renderCheckPanel()
}

function persistBody() {
  const draft = currentDeskDraft()
  if (draft.body === draftInput.value.trim()) return draft
  updateDraftBody(draft.id, draftInput.value)
  return currentDeskDraft()
}

function saveDraft() {
  clearMessage()
  try {
    const draft = currentDeskDraft()
    updateDraftLabel(draft.id, labelInput.value)
    updateDraftBody(draft.id, draftInput.value)
    renderCurrent()
    renderList()
    message('续稿已保存，关页重开仍在。')
  } catch (cause) {
    message(cause instanceof Error ? cause.message : '续稿保存失败')
  }
}

function exportDraft() {
  clearMessage()
  try {
    const draft = persistBody()
    // 带走的文件里同时附上这份续稿的历史正文，接回后据此判断能否沿用旧回执。
    const versions = [...acceptedReceiptsFor(draft.id).map(item => item.body), draft.body]
    const carried = markDraftCarried(draft.id)
    downloadJson(draftFileName(draftLabel(carried), carried.id), draftFileFor(carried, versions))
    renderCurrent()
    renderList()
    message('已导出可带走的续稿文件，在另一台电脑接回即可继续编辑。')
  } catch (cause) {
    message(cause instanceof Error ? cause.message : '续稿导出失败')
  }
}

async function importFile(event) {
  importStatus.textContent = ''
  const file = event.target.files?.[0]
  if (!file) return
  try {
    const incoming = await readDraftFile(file)
    const currentId = currentDeskDraft().id
    const makeCurrent = $('#import-current').checked
    const draft = importDeskDraft(incoming, { makeCurrent })
    if (draft.id !== currentId) selectDraft(makeCurrent ? draft.id : currentId)
    else renderCurrent()
    renderList()
    importStatus.textContent = `已接回「${draftLabel(draft)}」，可以在本机继续编辑。`
  } catch (cause) {
    importStatus.textContent = cause instanceof Error ? cause.message : '续稿文件无法接回'
  } finally {
    event.target.value = ''
  }
}

function checkTitleFor(draft) {
  return `发布核对 · ${draftLabel(draft)}`
}

function renderCheckPanel() {
  const draft = currentDeskDraft()
  const title = $('#check-title')
  if (!title.value.trim() || title.dataset.draftId !== draft.id) {
    title.value = checkTitleFor(draft)
    title.dataset.draftId = draft.id
  }
  // 已办结的核对回执：本机台账里的，加上从晚班电脑带回的回执文件。
  const ledger = readLedger()
  const releases = closedCheckReleases(ledger, draft.id).map(release => ({
    handoverId: release.handoverId, desk: release.desk, body: release.body,
    heading: `${release.materialTitle} · 第 ${release.revision} 版 · ${release.desk}已办结`,
  }))
  // 已送核但晚班还没办结的，明确标出来。
  const pending = checkReleases(ledger, draft.id).filter(release => release.state !== '已办结')
  const accepted = acceptedReceiptFor(draft.id)
  if (accepted && !releases.some(item => item.handoverId === accepted.handoverId)) {
    releases.push({
      handoverId: accepted.handoverId, desk: accepted.desk, body: accepted.body,
      heading: `${accepted.materialTitle} · 第 ${accepted.revision} 版 · ${accepted.desk}已办结（带回回执）`,
    })
  }
  checkResult.replaceChildren()
  for (const release of pending) {
    const hint = document.createElement('p')
    hint.className = 'desk-hint'
    hint.textContent = `${release.materialTitle} · 第 ${release.revision} 版 · ${release.desk}${release.state}，办结后才能发布。`
    checkResult.append(hint)
  }
  if (!releases.length) {
    const hint = document.createElement('p')
    hint.textContent = '尚无晚班办结的核对回执；送交并办结后才能发布这版续稿。'
    checkResult.append(hint)
    return
  }
  for (const release of releases) {
    const card = document.createElement('article')
    card.className = 'desk-check-card'
    card.dataset.handoverId = release.handoverId
    const heading = document.createElement('h3')
    heading.textContent = release.heading
    const body = document.createElement('p')
    body.className = 'desk-check-body'
    body.textContent = release.body
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = '保存这版为已发布简报'
    button.className = 'desk-publish'
    button.addEventListener('click', () => publishChecked(release))
    card.append(heading, body, button)
    checkResult.append(card)
  }
}

function publishChecked(release) {
  clearMessage()
  try {
    const draft = currentDeskDraft()
    // 只能在被核对的那版正文没有改动时发布。
    if (draft.body.trim() !== release.body.trim()) {
      message('当前编辑框已不是晚班核对的那版正文，不能沿用此回执发布。')
      return
    }
    writePublishedBody(release.body)
    if (release.materialId) markRevisionPublished(release.materialId, release.revision ?? 1)
    renderPublished()
    setPublishNote('')
    message(`已按${release.desk}办结的回执保存简报。`)
  } catch (cause) {
    message(cause instanceof Error ? cause.message : '简报保存失败')
  }
}

/** 原「保存简报」入口：日常简报直接发布；带走或接回过的续稿须先经核对。 */
function savePublished() {
  publishNote.hidden = true
  clearMessage()
  try {
    const draft = persistBody()
    const accepted = releaseForDraft(draft)
    if (accepted) {
      if (draft.body.trim() !== accepted.body.trim()) {
        setPublishNote('当前编辑框已不是晚班核对的那版正文，不能沿用该回执发布。')
        return
      }
      writePublishedBody(accepted.body)
      try {
        if (accepted.materialId) markRevisionPublished(accepted.materialId, accepted.revision)
      } catch { /* 回执来自另一台电脑时，本机台账里没有这条材料，不影响发布 */ }
      renderPublished()
      message(`已按${accepted.desk}核对办结的续稿保存简报。`)
      return
    }
    if (draft.carried) {
      setPublishNote('这版续稿带走过，须先作为发布核对原件送晚班办结，再回到这里保存。')
      return
    }
    writePublishedBody(draft.body)
    renderPublished()
    message('简报已保存。')
  } catch (cause) {
    message(cause instanceof Error ? cause.message : '简报保存失败')
  }
}

/** 某份续稿可用的办结核对：本地台账或带回的回执文件。 */
function releaseForDraft(draft) {
  const closed = closedCheckReleases(readLedger(), draft.id)
    .filter(release => isKnownVersion(draft, release.body))
  if (closed.length) {
    const last = closed[closed.length - 1]
    return { handoverId: last.handoverId, desk: last.desk, body: last.body,
      materialId: last.materialId, revision: last.revision }
  }
  const accepted = acceptedReceiptsFor(draft.id).find(item => isKnownVersion(draft, item.body))
  return accepted ? {
    handoverId: accepted.handoverId, desk: accepted.desk, body: accepted.body,
    materialId: accepted.materialId, revision: accepted.revision,
  } : undefined
}

function setPublishNote(text) {
  publishNote.textContent = text
  publishNote.hidden = !text
}

function openCheck() {
  clearMessage()
  const draft = persistBody()
  checkPanel.hidden = false
  $('#check-title').value = checkTitleFor(draft)
  $('#check-title').dataset.draftId = draft.id
  renderCheckPanel()
}

function sendCheck() {
  clearMessage()
  try {
    const draft = currentDeskDraft()
    const carried = draft.carried ? draft : markDraftCarried(draft.id)
    const title = $('#check-title').value.trim() || checkTitleFor(carried)
    const desk = $('#check-desk').value
    const materialId = registerMaterial(title, '发布核对原件', carried.body, undefined, {
      draftId: carried.id, draftLabel: draftLabel(carried),
    })
    // 登记与核发在同一份台账里完成，避免出现半核发状态。
    changeRelease(materialId, 1, '已核发')
    dispatchMaterial(materialId, 1, desk)
    renderCurrent()
    renderList()
    renderCheckPanel()
    message(`已把「${draftLabel(carried)}」送交${desk}核对。`)
  } catch (cause) {
    message(cause instanceof Error ? cause.message : '发布核对送交失败')
  }
}

async function acceptReceiptFile(event) {
  checkFileStatus.textContent = ''
  const file = event.target.files?.[0]
  if (!file) return
  try {
    const { readReceipt } = await import('./src/handover/fileReceipt')
    const receipt = await readReceipt(file)
    if (!receipt.draftId) throw new Error('该回执没有标注续稿，无法关联到当前稿')
    const draft = currentDeskDraft()
    saveAcceptedReceipt({
      draftId: receipt.draftId,
      draftLabel: receipt.draftLabel ?? '',
      materialTitle: receipt.materialTitle,
      revision: receipt.revision,
      body: receipt.body,
      handoverId: receipt.handoverId ?? `file-${receipt.materialId ?? receipt.materialTitle}-${receipt.revision}`,
      materialId: receipt.materialId,
      desk: receipt.desk ?? '',
      receivedAt: receipt.receivedAt,
      resolution: '已办结',
      acceptedAt: new Date().toISOString(),
    })
    if (receipt.draftId !== draft.id) {
      const target = listDeskDrafts().find(item => item.id === receipt.draftId)
      if (target) selectDraft(target.id)
    }
    renderCheckPanel()
    checkFileStatus.textContent = `已接回${receipt.desk ?? ''}办结的回执：${receipt.draftLabel || receipt.materialTitle}。`
  } catch (cause) {
    checkFileStatus.textContent = cause instanceof Error ? cause.message : '回执文件无法读取'
  } finally {
    event.target.value = ''
  }
}

function newDraft() {
  const draft = createDeskDraft(DEFAULT_BODY)
  draftId = draft.id
  clearMessage()
  renderCurrent()
  renderList()
  renderCheckPanel()
  labelInput.focus()
}

// 切换稿件或关页前把编辑框内容写回当前续稿。
draftInput.addEventListener('input', () => {
  clearMessage()
  setPublishNote('')
  const draft = currentDeskDraft()
  if (draft && draftInput.value.trim()) {
    try { updateDraftBody(draft.id, draftInput.value) } catch { /* 空正文先不落盘 */ }
    refreshListLabel()
    const latest = currentDeskDraft()
    badge.textContent = `当前稿：${draftLabel(latest)}`
  }
})
labelInput.addEventListener('input', () => { clearMessage() })
draftInput.addEventListener('change', () => { persistBody(); renderList() })
labelInput.addEventListener('change', () => {
  try { updateDraftLabel(draftId, labelInput.value) } catch (cause) { message(cause instanceof Error ? cause.message : '名称保存失败') }
  renderCurrent()
  renderList()
})

$('#new-draft').addEventListener('click', newDraft)
$('#save-draft').addEventListener('click', saveDraft)
$('#save').addEventListener('click', savePublished)
$('#export-draft').addEventListener('click', exportDraft)
$('#import-file').addEventListener('change', importFile)
$('#open-check').addEventListener('click', openCheck)
$('#cancel-check').addEventListener('click', () => { checkPanel.hidden = true })
$('#send-check').addEventListener('click', sendCheck)
$('#check-receipt').addEventListener('change', acceptReceiptFile)

renderCurrent()
renderList()
renderPublished()
