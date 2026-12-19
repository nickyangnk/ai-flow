import React, { useState } from 'react'
import type { AttachmentImage, WorkflowRunRecord } from '@shared/types'
import { AttachmentStrip, extractDroppedImages, extractPastedImages } from './AttachmentStrip'

export function EnvironmentVerification({ run }: { run: WorkflowRunRecord }): React.JSX.Element | null {
  const check = run.verification
  const [reporting, setReporting] = useState(false)
  const [detail, setDetail] = useState('')
  const [images, setImages] = useState<AttachmentImage[]>([])
  const [busy, setBusy] = useState(false)
  const [reading, setReading] = useState(0)
  const [error, setError] = useState('')
  if (!check || run.status !== 'waiting_signal') return null
  const add = async (pending: Promise<AttachmentImage[]>) => {
    setReading(n => n + 1)
    try {
      const added = await pending
      setImages(prev => [...prev, ...added])
    } catch (e) { setError(String(e)) }
    finally { setReading(n => n - 1) }
  }
  const send = async (action: 'verified' | 'bug') => {
    if (busy) return
    setBusy(true)
    try {
      const result = await window.orcaFlow.engine.verify({ itemId: run.workItemId, runId: run.runId,
        execId: check.execId, action, description: detail.trim(), attachments: images })
      if (!result.ok) setError(result.error || '验证操作失败')
    } catch (e) { setError(String(e)) }
    finally { setBusy(false) }
  }
  const button = 'px-3 py-1.5 rounded-md border cursor-pointer disabled:opacity-50'
  return <section className="px-6 py-3 bg-[var(--card)] border-b border-[var(--border)] text-xs space-y-2 max-h-[48vh] overflow-auto">
    <div className="flex gap-3 items-center flex-wrap">
      <strong className="text-sm text-[var(--primary)]">{check.env.toUpperCase()} · 等待验证</strong>
      <details className="flex-1 min-w-40">
        <summary className="cursor-pointer text-[var(--muted-foreground)]">部署日志</summary>
        <pre className="mono whitespace-pre-wrap break-all max-h-32 overflow-auto select-text">{check.tail}</pre>
        <span className="select-text break-all">{check.log}</span>
      </details>
      {!reporting && <>
        <button className={button + ' tint-warning'} onClick={() => setReporting(true)} disabled={busy}>提报环境 Bug</button>
        <button className={button + ' tint-success'} onClick={() => void send('verified')} disabled={busy}>✓ 当前环境验证通过</button>
      </>}
    </div>
    {reporting && <div onDragOver={e => e.preventDefault()}
      onDrop={e => { e.preventDefault(); void add(extractDroppedImages(e)) }} className="space-y-2">
      <textarea autoFocus value={detail} onChange={e => setDetail(e.target.value)}
        onPaste={e => void add(extractPastedImages(e))}
        className="w-full h-20 rounded-md p-2 bg-[var(--background)] border border-[var(--border)] focus:border-[var(--primary)] outline-none"
        placeholder="描述复现步骤、预期结果和实际表现。可粘贴或拖入多张截图。" />
      <AttachmentStrip images={images} onRemove={id => setImages(prev => prev.filter(i => i.id !== id))}
        onOpen={path => void window.orcaFlow.shell.openPath(path)} />
      <div className="flex gap-2 items-center flex-wrap">
        <button className={button} onClick={() => void add(window.orcaFlow.attachments.pickImages())}>添加截图</button>
        <span className="flex-1 text-[var(--muted-foreground)]">提交后，所选分析引擎会收到描述、截图、日志摘要和需求基线。</span>
        <button className={button} disabled={busy} onClick={() => setReporting(false)}>返回</button>
        <button className={button + ' tint-primary'} disabled={busy || reading > 0 || !detail.trim()} onClick={() => void send('bug')}>
          {reading ? '正在读取截图…' : '提交并分析'}
        </button>
      </div>
    </div>}
    {error && <div role="alert" className="text-[var(--error)]">{error}</div>}
  </section>
}
