import React, { useState } from 'react'
import { ClipboardPaste, Download, FileUp, Link2 } from 'lucide-react'
import { tencentDocLinks } from '@shared/intake'

export function IntakeTools({ text, title = '', onAppend }: {
  text: string
  title?: string
  onAppend?: (text: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const links = tencentDocLinks(title + '\n' + text)
  const button = 'flex items-center gap-1 rounded border border-[var(--border)] px-2 py-1 hover:border-[var(--primary)] cursor-pointer disabled:opacity-45'
  async function handle(action: 'paste' | 'import' | 'export') {
    setBusy(true)
    setMessage('')
    try {
      const api = window.orcaFlow?.markdown
      if (!api) throw new Error('请在更新后的桌面客户端中使用。')
      if (action === 'export') {
        if (await api.exportFile(text)) setMessage('已导出 Markdown')
      } else {
        const value = action === 'paste' ? await api.paste() : await api.importFile()
        if (value === null) return
        if (!value.trim()) throw new Error('没有可添加的正文')
        onAppend?.(value)
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }
  return <div className="space-y-1.5 text-[11px]">
    <div className="flex flex-wrap gap-1.5 items-center">
      {onAppend && <>
        <button type="button" className={button} disabled={busy} onClick={() => void handle('paste')}><ClipboardPaste size={13} />粘贴正文</button>
        <button type="button" className={button} disabled={busy} onClick={() => void handle('import')}><FileUp size={13} />导入 Markdown</button>
      </>}
      <button type="button" className={button} disabled={busy || !text.trim()} onClick={() => void handle('export')}><Download size={13} />导出 Markdown</button>
      {message && <span role="status" className="break-all text-[var(--muted-foreground)]">{message}</span>}
    </div>
    {links.length > 0 && <details className="rounded-md border tint-primary px-2 py-1.5">
      <summary className="cursor-pointer"><Link2 size={13} className="inline mr-1" />腾讯文档 · {links.length} 条引用
        {text.includes('\n## 腾讯文档正文\n') ? '，已附正文' : onAppend ? '，启用插件后在工作流登记时读取，也可手动补充' : '，请核对是否已提供正文'}</summary>
      {links.map(url => <div key={url} className="mt-1 break-all select-text">{url}</div>)}
    </details>}
  </div>
}
