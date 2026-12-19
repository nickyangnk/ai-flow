import React, { useRef, useState } from 'react'
import { IntakeTools } from './IntakeTools'
import type { AttachmentImage, WorkbenchState } from '@shared/types'
import { AttachmentStrip, extractDroppedImages, extractPastedImages } from './AttachmentStrip'
import { ScoreBars } from './ui-meta'

interface InboxViewProps {
  state: WorkbenchState
  selectedApprovalId: string | null
  onSelectApproval: (id: string) => void
  onApprove: (
    appId: string,
    action: 'approve' | 'reject',
    comment: string,
    attachments?: AttachmentImage[]
  ) => Promise<boolean>
  onUpdateDoc: (itemId: string, field: 'reqDoc' | 'solDoc', value: string) => void
  onSetKbResolution: (appId: string, mode: 'update_kb' | 'keep_kb' | 'exception_only') => void
  onAddInlineComment: (itemId: string, repo: string, file: string, side: 'old' | 'new', line: number, text: string) => void
  onDeleteInlineComment: (id: string) => void
  onRefreshWorktreeDiff: (itemId: string, subIdx: number) => void
  onOpenTrace: (itemId: string, tab?: string) => void
  onOpenKbFile: (relPath: string, spaceId?: string) => void
  onGoAutopilot: () => void
}

export function InboxView(props: InboxViewProps): React.JSX.Element {
  const { state, selectedApprovalId } = props
  const [filter, setFilter] = useState<string>('all')
  const [showScores, setShowScores] = useState(false)
  const [activeRepoIdx, setActiveRepoIdx] = useState(0)
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({})
  const [attachmentDrafts, setAttachmentDrafts] = useState<Record<string, AttachmentImage[]>>({})
  const [edits, setEdits] = useState<Record<string, { value: string; saving: boolean; error?: string }>>({})
  const revisions = useRef<Record<string, number>>({})
  const [composer, setComposer] = useState<{ itemId: string; repo: string; file: string; side: 'old' | 'new'; line: number; text: string } | null>(null)

  const filterDefs = [
    { k: 'all', l: '全部' },
    { k: 'kb_conflict', l: '知识库冲突' },
    { k: 'requirement_confirm', l: '需求' },
    { k: 'solution_confirm', l: '方案' },
    { k: 'code_review', l: '代码' },
    { k: 'escalated', l: '熔断' }
  ]

  const filtered = state.approvals.filter((a) => {
    if (filter === 'all') return true
    if (filter === 'kb_conflict') return Boolean(a.kbConflict)
    return a.gateKind === filter
  })

  const curApp = filtered.find((a) => a.id === selectedApprovalId) || filtered[0] || null
  const it = curApp ? state.workItems.find((w) => w.id === curApp.itemId) || null : null
  const draftVal = curApp ? commentDrafts[curApp.id] || '' : ''
  const draftImgs = curApp ? attachmentDrafts[curApp.id] || [] : []
  const edit = curApp ? edits[curApp.id] : undefined
  const pendingEdit = Boolean(edit?.saving || edit?.error)

  async function saveDoc(field: 'reqDoc' | 'solDoc', value: string) {
    if (!curApp || !it) return
    const id = curApp.id
    const rev = (revisions.current[id] || 0) + 1
    revisions.current[id] = rev
    setEdits(prev => ({ ...prev, [id]: { value, saving: true } }))
    try {
      await window.orcaFlow.engine.saveReviewDoc(id, field, value)
      if (rev !== revisions.current[id]) return
      props.onUpdateDoc(it.id, field, value)
      setEdits(prev => ({ ...prev, [id]: { value, saving: false } }))
    } catch (err) {
      if (rev !== revisions.current[id]) return
      setEdits(prev => ({ ...prev, [id]: { value, saving: false, error: String(err) } }))
    }
  }

  const appendDraftImages = (appId: string, added: AttachmentImage[]): void => {
    if (added.length === 0) return
    setAttachmentDrafts((prev) => ({
      ...prev,
      [appId]: [...(prev[appId] || []), ...added]
    }))
  }

  const removeDraftImage = (appId: string, imgId: string): void => {
    setAttachmentDrafts((prev) => ({
      ...prev,
      [appId]: (prev[appId] || []).filter((x) => x.id !== imgId)
    }))
  }

  const pickImagesForCurrent = async (): Promise<void> => {
    if (!curApp || !window.orcaFlow?.attachments) return
    const picked = await window.orcaFlow.attachments.pickImages()
    appendDraftImages(curApp.id, picked)
  }

  const openImagePath = (fp: string): void => {
    if (window.orcaFlow?.shell) void window.orcaFlow.shell.openPath(fp)
  }

  const [submitting, setSubmitting] = useState(false)
  const submitApprove = async (action: 'approve' | 'reject'): Promise<void> => {
    if (!curApp || pendingEdit || submitting) return
    setSubmitting(true)
    try {
      if (!await props.onApprove(curApp.id, action, draftVal, draftImgs)) return
    } finally { setSubmitting(false) }
    setCommentDrafts((prev) => ({ ...prev, [curApp.id]: '' }))
    setAttachmentDrafts((prev) => ({ ...prev, [curApp.id]: [] }))
  }

  const renderDecisionBar = (opts: {
    placeholder: string
    approveLabel: string
    rejectLabel?: string
  }): React.JSX.Element => {
    if (!curApp) return <></>
    return (
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          void extractDroppedImages(e).then((added) => appendDraftImages(curApp.id, added))
        }}
        className="px-6 py-3 border-t border-[var(--border)] bg-[var(--card)] space-y-2.5"
      >
        {draftImgs.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11px] text-[var(--muted-foreground)]">
              已附 <b className="text-[var(--primary)]">{draftImgs.length}</b> 张图片（提交时自动附带给 AI Agent，支持继续 Ctrl+V 粘贴多张）
            </div>
            <AttachmentStrip
              images={draftImgs}
              onOpen={openImagePath}
              onRemove={(id) => removeDraftImage(curApp.id, id)}
            />
          </div>
        )}
        <div className="flex items-center justify-between gap-2.5">
          <input
            type="text"
            value={draftVal}
            onChange={(e) => setCommentDrafts((prev) => ({ ...prev, [curApp.id]: e.target.value }))}
            onPaste={(e) => {
              void extractPastedImages(e).then((added) => appendDraftImages(curApp.id, added))
            }}
            placeholder={`${opts.placeholder}（支持 Ctrl+V 粘贴多张截图或拖入图片）`}
            className="flex-1 bg-[var(--background)] border border-[var(--border)] rounded-md px-3 py-2 text-xs text-[var(--foreground)] focus:outline-none focus:border-[var(--primary)]"
          />
          <button
            type="button"
            onClick={() => void pickImagesForCurrent()}
            className="px-2.5 py-2 rounded-md border border-[var(--border)] hover:border-[var(--primary)] text-xs cursor-pointer select-none shrink-0"
            title="一次可多选本地图片，也可在输入框内直接按 Ctrl+V 连续粘贴多张截图"
          >
            🖼 附图片{draftImgs.length > 0 ? ` (${draftImgs.length})` : ''}
          </button>
          {opts.rejectLabel && (
            <button
              disabled={pendingEdit || submitting}
              onClick={() => submitApprove('reject')}
              className="px-3.5 py-2 rounded-md border tint-warning text-xs font-medium cursor-pointer select-none shrink-0"
            >
              {opts.rejectLabel}
            </button>
          )}
          <button
            disabled={pendingEdit || submitting}
            onClick={() => submitApprove('approve')}
            className="px-4 py-2 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] text-xs font-semibold cursor-pointer select-none shrink-0"
          >
            {submitting ? '处理中…' : opts.approveLabel}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex-1 flex min-h-0">
      {/* Left Queue */}
      <div className="w-72 shrink-0 border-r border-[var(--border)] bg-[var(--background)] flex flex-col min-h-0">
        <div className="p-4 border-b border-[var(--border)] space-y-2.5 select-none">
          <div className="font-semibold text-sm">待我处理 ({state.approvals.length})</div>
          <div className="flex flex-wrap gap-1.5">
            {filterDefs.map((f) => {
              const cnt =
                f.k === 'all'
                  ? state.approvals.length
                  : f.k === 'kb_conflict'
                    ? state.approvals.filter((a) => Boolean(a.kbConflict)).length
                    : state.approvals.filter((a) => a.gateKind === f.k).length
              return (
                <button
                  key={f.k}
                  onClick={() => setFilter(f.k)}
                  className={`text-xs px-2 py-1 rounded-md border cursor-pointer ${
                    filter === f.k
                      ? 'tint-primary font-medium'
                      : 'border-[var(--border)] text-[var(--muted-foreground)]'
                  }`}
                >
                  {f.l} {cnt}
                </button>
              )
            })}
          </div>
        </div>
        <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
          {filtered.length > 0 ? (
            filtered.map((a) => {
              const w = state.workItems.find((x) => x.id === a.itemId)
              return (
                <div
                  key={a.id}
                  onClick={() => {
                    props.onSelectApproval(a.id)
                    setActiveRepoIdx(0)
                    setComposer(null)
                  }}
                  className={`p-3.5 rounded-xl border border-[var(--card-border)] bg-[var(--card)] cursor-pointer space-y-2 ${
                    curApp?.id === a.id ? 'card-selected' : 'row-hover'
                  }`}
                >
                  <div className="flex justify-between text-xs">
                    <span className="mono font-semibold">{a.itemId}</span>
                    <span className="text-[var(--muted-foreground)]">{a.time}</span>
                  </div>
                  <div className="text-xs font-medium leading-snug line-clamp-2">{w?.title || a.itemId}</div>
                  <div
                    className={`text-xs px-2 py-0.5 rounded border inline-block ${
                      a.stopType === 'guardrail'
                        ? 'tint-error'
                        : a.stopType === 'circuit_breaker' || a.stopType === 'kb_conflict'
                          ? 'tint-warning'
                          : 'tint-primary'
                    }`}
                  >
                    {a.stopTag}
                  </div>
                </div>
              )
            })
          ) : (
            <div className="p-6 text-center text-xs text-[var(--muted-foreground)]">该分类下无待办</div>
          )}
        </div>
      </div>

      {/* Right Context Review */}
      {!curApp || !it ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-2 text-xs text-[var(--muted-foreground)]">
          {state.approvals.length === 0 ? (
            <>
              <div>🎉 所有人工卡点已清空！</div>
              <button onClick={props.onGoAutopilot} className="px-3 py-1.5 rounded-md border tint-primary cursor-pointer">
                前往 AI 自治中控台 →
              </button>
            </>
          ) : (
            <>
              <div>当前筛选分类下暂无待办（共有 {state.approvals.length} 项待处理）</div>
              <button
                onClick={() => setFilter('all')}
                className="px-3 py-1.5 rounded-md border border-[var(--border)] cursor-pointer"
              >
                查看全部待办
              </button>
            </>
          )}
        </div>
      ) : (
        <div className="flex-1 flex flex-col min-h-0">
          {/* Header */}
          <div className="px-6 py-3.5 border-b border-[var(--border)] bg-[var(--card)] flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="mono text-xs text-[var(--muted-foreground)]">
                {it.id} · {curApp.gateLabel}
              </div>
              <h2 className="text-sm font-semibold mt-0.5">{it.title}</h2>
            </div>
            <div className="flex flex-wrap items-center gap-2 select-none">
              {curApp.gateKind === 'code_review' &&
                it.subtasks.map((s, i) => (
                  <button
                    key={s.repo}
                    onClick={() => {
                      setActiveRepoIdx(i)
                      setComposer(null)
                    }}
                    className={`px-2.5 py-1 rounded-md text-xs border cursor-pointer ${
                      i === activeRepoIdx
                        ? 'tint-primary font-semibold'
                        : 'border-[var(--border)] text-[var(--muted-foreground)]'
                    }`}
                  >
                    {s.repo}
                  </button>
                ))}
              {curApp.gateKind === 'escalated' && (
                <button
                  onClick={() => props.onOpenTrace(it.id, 'terminal')}
                  className="px-3 py-1.5 rounded-md border tint-primary text-xs font-medium cursor-pointer"
                >
                  打开 Orca 终端接管
                </button>
              )}
              <button
                onClick={() => props.onOpenTrace(it.id)}
                className="px-3 py-1.5 rounded-md border border-[var(--border)] hover:border-[var(--primary)] text-xs cursor-pointer"
              >
                流水线 →
              </button>
            </div>
          </div>

          {/* Reason Strip */}
          <div className="px-6 py-3 border-b border-[var(--border)] bg-[var(--background)] space-y-2.5 text-xs">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex flex-wrap items-start gap-2 flex-1 min-w-0">
                <span
                  className={`shrink-0 px-2 py-0.5 rounded border font-semibold ${
                    curApp.stopType === 'guardrail'
                      ? 'tint-error'
                      : curApp.stopType === 'circuit_breaker' || curApp.stopType === 'kb_conflict'
                        ? 'tint-warning'
                        : 'tint-primary'
                  }`}
                >
                  {curApp.stopTag}
                </span>
                <span className="text-[var(--foreground)] leading-relaxed">{curApp.stopReason}</span>
              </div>
              {curApp.scores && <button
                onClick={() => setShowScores((v) => !v)}
                className="shrink-0 text-[var(--primary)] hover:underline cursor-pointer select-none"
              >
                {showScores ? '收起四维预审 ▴' : '展开四维预审 ▾'}
              </button>}
            </div>
            {showScores && curApp.scores && <ScoreBars scores={curApp.scores} minConfidence={state.guardrails.minConfidence} />}
          </div>

          {/* Main Body by Gate Kind */}
          {curApp.gateKind === 'code_review' ? (
            (() => {
              const sub = it.subtasks[activeRepoIdx] || it.subtasks[0]
              const hasFiles = Boolean(sub?.files && sub.files.length > 0)
              const review = state.workflowRuns[it.id]?.review
              const comments = state.inlineComments.filter(c => c.itemId === it.id)
              const itemCmtCount = comments.length
              return (
                <>
                  <div className="px-6 py-2 border-b border-[var(--border)] bg-[var(--sidebar)] flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="flex flex-wrap items-center gap-3 mono">
                      <span>
                        分支: <b className="text-[var(--primary)]">{sub?.branch || '-'}</b>
                      </span>
                      <span className="text-[var(--muted-foreground)]">Worktree: {sub?.worktree || '-'}</span>
                      <span className="text-[var(--muted-foreground)]">编码: {sub?.agent || '-'}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => props.onRefreshWorktreeDiff(it.id, activeRepoIdx)}
                        className="px-2 py-0.5 rounded border border-[var(--border)] hover:border-[var(--primary)] cursor-pointer select-none"
                      >
                        读取真实 Git Diff
                      </button>
                      <span
                        className={`px-2 py-0.5 rounded border ${
                          (sub?.tests || '').includes('通过') ? 'tint-success' : 'tint-warning'
                        }`}
                      >
                        单测: {sub?.tests || '待运行'}
                      </span>
                    </div>
                  </div>
                  <div className="flex-1 overflow-y-auto p-6 space-y-4">
                    {review && <section className="rounded-lg border border-[var(--border)] p-3 text-xs space-y-2">
                      <b>独立审查 · {review.engine || '未配置'} · {{approve:'建议通过',reject:'建议打回',manual:'人工复核'}[review.decision]}</b>
                      <p className="whitespace-pre-wrap">{review.summary}</p>
                      {review.riskFlags.length > 0 && <p className="text-[var(--warning)]">{review.riskFlags.join(' · ')}</p>}
                      {!review.scores && <p>请在系统设置中核对独立审查引擎，进入流水线重试当前节点。</p>}
                    </section>}
                    {sub?.testResult && <details className="text-xs">
                      <summary className="cursor-pointer">测试输出 · {sub.testResult.command || '未配置'} · {sub.tests}</summary>
                      <pre className="mono whitespace-pre-wrap break-all my-2">{sub.testResult.tail}</pre>
                      <span className="select-text">完整日志 {sub.testResult.log}</span>
                    </details>}
                    {hasFiles ? (
                      sub.files!.map((f) => (
                        <div
                          key={f.name}
                          className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] overflow-hidden"
                        >
                          <div className="px-4 py-2.5 border-b border-[var(--border)] bg-[var(--sidebar)] flex justify-between text-xs mono">
                            <span className="font-medium">{f.name}</span>
                            <span>
                              <span className="text-[var(--success)]">+{f.adds}</span>{' '}
                              <span className="text-[var(--error)]">-{f.dels}</span>
                            </span>
                          </div>
                          <div className="mono text-xs overflow-x-auto">
                            <div className="px-3.5 py-1.5 diff-hunk">{f.hunk}</div>
                            {f.lines.map((l, idx) => {
                              const cls = l.type === 'add' ? 'diff-add' : l.type === 'del' ? 'diff-del' : ''
                              const sym = l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' '
                              const ln = l.n2 ?? l.n1 ?? idx
                              const side = l.n2 === null ? 'old' : 'new'
                              const cmts = comments.filter(c => c.repo === sub.repo && c.file === f.name && c.side === side && c.line === ln)
                              const findings = review?.inlineFindings.filter(c => c.repo === sub.repo && c.file === f.name && c.line === ln)
                              const isComp = composer && composer.itemId === it.id && composer.repo === sub.repo && composer.file === f.name && composer.side === side && composer.line === ln
                              return (
                                <React.Fragment key={`${f.name}-${idx}`}>
                                  {findings?.map((c, i) => <div key={i} className="px-4 py-2 tint-warning whitespace-pre-wrap">审查 · {c.severity} · L{ln}　{c.comment}</div>)}
                                  <div className={`group flex items-stretch ${cls}`}>
                                    <button
                                      onClick={() => setComposer({ itemId: it.id, repo: sub.repo, file: f.name, side, line: ln, text: '' })}
                                      title="在此行添加审核批注"
                                      className="w-7 shrink-0 text-center py-1 text-[var(--primary)] opacity-35 group-hover:opacity-100 font-bold cursor-pointer select-none"
                                    >
                                      +
                                    </button>
                                    <span className="w-9 shrink-0 text-right pr-2 py-1 text-[var(--muted-foreground)] border-r border-[var(--border)] select-none">
                                      {l.n1 ?? ''}
                                    </span>
                                    <span className="w-9 shrink-0 text-right pr-2 py-1 text-[var(--muted-foreground)] border-r border-[var(--border)] select-none">
                                      {l.n2 ?? ''}
                                    </span>
                                    <span
                                      className={`w-5 shrink-0 text-center py-1 font-bold select-none ${
                                        l.type === 'add'
                                          ? 'text-[var(--success)]'
                                          : l.type === 'del'
                                            ? 'text-[var(--error)]'
                                            : 'text-[var(--muted-foreground)]'
                                      }`}
                                    >
                                      {sym}
                                    </span>
                                    <span className="flex-1 py-1 pr-4 whitespace-pre">{l.text}</span>
                                  </div>
                                  {cmts.map((c) => (
                                    <div
                                      key={c.id}
                                      className="px-5 py-2 border-y border-[var(--border)] tint-warning font-sans flex items-center justify-between gap-2"
                                    >
                                      <span>
                                        💬 行级批注 (L{ln})：
                                        <span className="text-[var(--foreground)]">{c.text}</span>
                                      </span>
                                      <button
                                        onClick={() => props.onDeleteInlineComment(c.id)}
                                        className="text-xs text-[var(--muted-foreground)] hover:text-[var(--error)] cursor-pointer select-none"
                                      >
                                        删除
                                      </button>
                                    </div>
                                  ))}
                                  {isComp && (
                                    <div className="p-3 border-y border-[var(--primary)] bg-[var(--card)] font-sans flex items-center gap-2">
                                      <input
                                        autoFocus
                                        type="text"
                                        value={composer.text}
                                        onChange={(e) => setComposer({ ...composer, text: e.target.value })}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter' && composer.text.trim()) {
                                            props.onAddInlineComment(it.id, composer.repo, composer.file, composer.side, composer.line, composer.text.trim())
                                            setComposer(null)
                                          }
                                          if (e.key === 'Escape') setComposer(null)
                                        }}
                                        placeholder={`输入第 ${ln} 行代码修改意见（回车保存）...`}
                                        className="flex-1 bg-[var(--background)] border border-[var(--border)] rounded-md px-3 py-1.5 text-xs text-[var(--foreground)]"
                                      />
                                      <button
                                        onClick={() => {
                                          if (composer.text.trim()) {
                                            props.onAddInlineComment(it.id, composer.repo, composer.file, composer.side, composer.line, composer.text.trim())
                                            setComposer(null)
                                          }
                                        }}
                                        className="px-3 py-1.5 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] text-xs font-medium cursor-pointer"
                                      >
                                        保存批注
                                      </button>
                                      <button
                                        onClick={() => setComposer(null)}
                                        className="px-2.5 py-1.5 rounded-md border border-[var(--border)] text-xs cursor-pointer"
                                      >
                                        取消
                                      </button>
                                    </div>
                                  )}
                                </React.Fragment>
                              )
                            })}
                          </div>
                        </div>
                      ))
                    ) : (
                      <div className="p-5 rounded-xl bg-[var(--card)] border border-[var(--card-border)] space-y-3 text-xs">
                        <div className="font-semibold text-sm">Worktree 变更摘要（{sub?.repo}）</div>
                        <div className="text-[var(--muted-foreground)]">
                          点击上方「读取真实 Git Diff」可从本地 Worktree (<span className="mono">{sub?.worktree}</span>)
                          拉取实时差异，或直接进入 Orca 终端检查。
                        </div>
                        <button
                          onClick={() => props.onOpenTrace(it.id, 'terminal')}
                          className="px-3 py-1.5 rounded-md border tint-primary font-medium cursor-pointer"
                        >
                          打开 Orca 终端 →
                        </button>
                      </div>
                    )}
                  </div>
                  {renderDecisionBar({
                    placeholder: '输入审核意见或打回修改说明...',
                    rejectLabel: `打回修改${itemCmtCount > 0 ? ` (含 ${itemCmtCount} 条批注)` : ''}`,
                    approveLabel: state.aiEngine.autoPush ? '通过并提交推送' : '通过并本地提交'
                  })}
                </>
              )
            })()
          ) : curApp.gateKind === 'escalated' ? (
            <>
              <div className="flex-1 overflow-y-auto p-6 space-y-4 text-xs">
                <div className="p-4 rounded-xl bg-[var(--card)] border border-[var(--card-border)] space-y-2.5">
                  <div className="font-semibold">验证与修复记录 · 当前连续失败 {it.retryCount} 次</div>
                  {it.defects.map((d, idx) => (
                    <div
                      key={`${d.id}-${idx}`}
                      className="p-3 rounded-lg bg-[var(--background)] border border-[var(--border)] flex items-center justify-between gap-3"
                    >
                      <div>
                        <span className="mono font-semibold mr-2">{d.id}</span>
                        <span>{d.title}</span>
                      </div>
                      <span className="shrink-0 px-2 py-0.5 rounded border tint-error">
                        {d.status} · {d.time}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="p-4 rounded-xl bg-[var(--card)] border border-[var(--card-border)] space-y-1.5">
                  <div className="font-semibold">Worktree 现场状态</div>
                  {state.workflowRuns[it.id]?.repair?.phase === 'escalated' &&
                    <button className="border rounded-md px-3 py-2 tint-primary cursor-pointer" onClick={() => props.onOpenTrace(it.id, 'terminal')}>
                      打开 Orca 终端接管
                    </button>}
                  <div className="mono text-[var(--muted-foreground)]">
                    仓库：{it.subtasks[0]?.repo} · 分支：{it.subtasks[0]?.branch} · 路径：{it.subtasks[0]?.worktree}
                  </div>
                </div>
              </div>
              {renderDecisionBar({
                placeholder: '输入人工排查结论或修改指引（如：改为按运单号分区顺序消费）...',
                approveLabel: state.workflowRuns[it.id]?.repair?.phase === 'escalated' ? '已手动修复，继续流水线' : '注入指引并重置自愈'
              })}
            </>
          ) : (
            (() => {
              const isReq = curApp.gateKind === 'requirement_confirm'
              const isKbFix = curApp.gateKind === 'kb_conflict_fix'
              const docField: 'reqDoc' | 'solDoc' = isReq || isKbFix ? 'reqDoc' : 'solDoc'
              const kbc = curApp.kbConflict
              const primaryBtnText = kbc
                ? kbc.resolution === 'update_kb'
                  ? isKbFix
                    ? '确认并更新本地知识库'
                    : '更新本地知识库并继续'
                  : kbc.resolution === 'keep_kb'
                    ? isKbFix ? '按原知识库修复' : '确认维持原知识库并打回需求'
                    : '✓ 确认特例并继续流转'
                : isReq
                  ? '✓ 确认需求 → 审核方案'
                  : (it.subtasksPlan?.length || 0) > 1 ? '✓ 确认多仓方案' : '✓ 确认方案 → 交还 AI 编码'

              return (
                <>
                  <div className="flex-1 overflow-y-auto p-6 space-y-4 text-xs">
                    {kbc && (
                      <div className="p-4 rounded-xl border border-[var(--warning)] bg-[var(--card)] space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="px-2 py-0.5 rounded border tint-warning font-semibold">
                              ⚠️ 检测到与本地知识库文档冲突
                            </span>
                            <span className="mono font-semibold">{kbc.targetFile}</span>
                          </div>
                          <button
                            onClick={() => props.onOpenKbFile(kbc.targetFile, it.feedback?.spaceId || it.spaceId)}
                            className="text-[var(--primary)] hover:underline cursor-pointer select-none"
                          >
                            查看本地磁盘原文档 →
                          </button>
                        </div>
                        <div className="text-[var(--muted-foreground)]">{kbc.summary}</div>
                        <div className="rounded-lg border border-[var(--border)] overflow-hidden mono text-xs">
                          <div className="px-3 py-1.5 bg-[var(--sidebar)] border-b border-[var(--border)] text-[var(--muted-foreground)]">
                            本地知识库变更预览 · 仅在选择更新并确认后写入
                          </div>
                          {kbc.oldLines.map((l, idx) => (
                            <div key={`o-${idx}`} className="px-3 py-1 diff-del text-[var(--error)]">
                              - {l}
                            </div>
                          ))}
                          {kbc.newLines.map((l, idx) => (
                            <div key={`n-${idx}`} className="px-3 py-1 diff-add text-[var(--success)]">
                              + {l}
                            </div>
                          ))}
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-2 select-none">
                          {(
                            [
                              {
                                k: 'update_kb',
                                t: '✓ 以新需求为准，自动更新知识库',
                                d: `更新本地 ${kbc.targetFile}，保留回滚版本`
                              },
                              {
                                k: 'keep_kb',
                                t: '↩ 以原知识库为准，修正需求',
                                d: '知识库不变，打回按旧基线修订'
                              },
                              {
                                k: 'exception_only',
                                t: '⚡ 仅本次特例，不改全局知识库',
                                d: '仅记录在当前任务文档中'
                              }
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.k}
                              type="button"
                              onClick={() => props.onSetKbResolution(curApp.id, opt.k)}
                              className={`p-2.5 rounded-lg border text-left cursor-pointer transition ${
                                kbc.resolution === opt.k
                                  ? 'card-selected'
                                  : 'border-[var(--border)] bg-[var(--background)] hover:border-[var(--primary)]'
                              }`}
                            >
                              <div className="font-semibold">{opt.t}</div>
                              <div className="text-[var(--muted-foreground)] mt-0.5">{opt.d}</div>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="p-4 rounded-xl bg-[var(--card)] border border-[var(--card-border)] space-y-2.5">
                      <div className="font-semibold text-[var(--muted-foreground)]">原始输入与背景 (00-intake.md)</div>
                      <pre className="whitespace-pre-wrap leading-relaxed font-sans text-[var(--foreground)]">
                        {it.intakeDoc}
                      </pre>
                      <IntakeTools text={it.intakeDoc} title={it.title} />
                      {it.attachments && it.attachments.length > 0 && (
                        <div className="pt-2 border-t border-[var(--border)] space-y-1.5">
                          <div className="text-[11px] text-[var(--muted-foreground)]">
                            关联附件图片 ({it.attachments.length} 张)：
                          </div>
                          <AttachmentStrip images={it.attachments} onOpen={openImagePath} />
                        </div>
                      )}
                    </div>
                    {docField === 'solDoc' && Boolean(it.subtasksPlan?.length) && (
                      <div className="p-4 rounded-xl bg-[var(--card)] border border-[var(--card-border)] space-y-3">
                        <div className="font-semibold">待确认的仓库拆分 · {it.subtasksPlan?.length} 个仓库</div>
                      {(it.subtasksPlan?.length || 0) > 1 && (
                        <p>当前版本只支持单仓自动编码。确认后会保存全部仓库的分支映射，在编码节点暂停。</p>
                      )}
                        {it.subtasksPlan?.map(plan => (
                          <div key={plan.repo} className="border-t border-[var(--border)] pt-2 space-y-1">
                            <span className="mono font-semibold mr-2">{plan.repo}</span>
                            <span className={'rounded px-1.5 py-0.5 ' + (plan.estimatedRisk === 'high' ? 'tint-error' : plan.estimatedRisk === 'medium' ? 'tint-warning' : 'tint-success')}>
                              {{ high: '高风险', medium: '中风险', low: '低风险' }[plan.estimatedRisk]}
                            </span>
                            <p className="break-words leading-relaxed">{plan.summary}</p>
                            <p className="mono text-[var(--muted-foreground)] break-all">{plan.targetFiles.join(' · ') || '目标文件待确定'}</p>
                          </div>
                        ))}
                        <p className="text-[var(--muted-foreground)]">确认后按此清单生成分支映射。要调整仓库或文件，请填写修改意见并打回重写。</p>
                      </div>
                    )}
                    <div className="p-4 rounded-xl bg-[var(--card)] border border-[var(--card-border)] space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold flex items-center gap-2">
                          <span>AI 生成文档（可直接编辑微调）</span>
                          {edit && (
                            <span role="status" className={'px-1.5 py-0.5 rounded border font-normal ' + (edit.error ? 'tint-error' : edit.saving ? 'tint-muted' : 'tint-success')}>
                              {edit.error ? '保存失败' : edit.saving ? '保存中…' : '已写入磁盘'}
                            </span>
                          )}
                        </span>
                        <span className="mono text-[var(--muted-foreground)]">
                          {isReq || isKbFix ? '01-requirement.md' : '02-solution.md'}
                        </span>
                      </div>
                      <textarea
                        rows={7}
                        value={pendingEdit ? edit!.value : it[docField] || ''}
                        onChange={e => void saveDoc(docField, e.target.value)}
                        className="w-full bg-[var(--background)] border border-[var(--border)] rounded-lg p-3.5 mono text-xs leading-relaxed text-[var(--foreground)] focus:outline-none focus:border-[var(--primary)]"
                      />
                      {edit?.error && <p role="alert" className="text-[var(--error)] break-all">
                        {edit.error} <button className="underline cursor-pointer" onClick={() => void saveDoc(docField, edit.value)}>重试保存</button>
                      </p>}
                    </div>
                  </div>
                  {renderDecisionBar({
                    placeholder: '输入补充要求或打回修改原因...',
                    rejectLabel: '打回重写',
                    approveLabel: primaryBtnText
                  })}
                </>
              )
            })()
          )}
        </div>
      )}
    </div>
  )
}
