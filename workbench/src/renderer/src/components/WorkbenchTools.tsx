import React, { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, CheckCircle2, CircleAlert, FolderOpen, LoaderCircle, MessageSquarePlus, RefreshCw, X } from 'lucide-react'
import type { FeedbackInput, FeedbackSettings, FeedbackSync, ReleaseCheck, WorkbenchState } from '@shared/types'

const button = 'inline-flex items-center justify-center gap-1.5 rounded-md border border-[var(--border)] px-3 py-2 cursor-pointer hover:border-[var(--primary)] disabled:opacity-50 disabled:cursor-not-allowed'
const primary = button + ' bg-[var(--primary)] text-[var(--primary-foreground)] font-semibold'
const field = 'w-full mt-1.5 rounded-md border border-[var(--border)] bg-[var(--background)] px-3 py-2 outline-none focus:border-[var(--primary)]'
const muted = 'text-[var(--muted-foreground)] leading-relaxed'
const options = ['问题反馈', '功能建议', '体验改进'] as const
const tabs = ['提交意见', '我的反馈', '收集设置'] as const

function errorText(error: unknown): string {
  return error instanceof Error ? error.message.replace(/^Error invoking remote method .*?: Error: /, '') : '操作失败，请重试。'
}

function syncText(result: FeedbackSync): string {
  const summary = result.imported ? '新建 ' + result.imported + ' 个工作项，已启动 ' + result.started + ' 个流程。' : '没有新增工作项。'
  return summary + (result.warning || '')
}

function UpdatePanel({ version }: { version: string }) {
  const [result, setResult] = useState<ReleaseCheck>()
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    setResult(undefined)
    setError('')
    window.orcaFlow.workbench.checkUpdate()
      .then(data => { if (active) setResult(data) })
      .catch(err => { if (active) setResult({ status: 'unavailable', message: errorText(err) }) })
    return () => { active = false }
  }, [attempt])

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 rounded-lg bg-[var(--background)] p-4">
        {!result ? <LoaderCircle className="animate-spin" size={22} /> :
          result.status === 'unavailable' ? <CircleAlert className="text-[var(--warning)]" size={22} /> :
          <CheckCircle2 className="text-[var(--success)]" size={22} />}
        <div className="space-y-1">
          <p className="text-sm font-semibold">{!result ? '正在检查更新…' :
            result.status === 'available' ? '发现新版本 v' + result.version :
            result.status === 'current' ? '已是最新版本' : '暂时无法确认最新版本'}</p>
          <p className={muted}>当前版本 v{version} · GitHub Releases</p>
        </div>
      </div>
      {result?.message && <p className={muted}>{result.message}</p>}
      {result?.notes && <div>
        <p className="font-semibold mb-2">v{result.version} 更新说明</p>
        <div className="max-h-48 overflow-auto whitespace-pre-wrap break-words leading-relaxed">{result.notes}</div>
      </div>}
      <p className={muted}>从项目发布页下载对应版本的安装包，安装前核对 Windows 数字签名与发布者。更新检查只核对版本和文件信息，不会自动安装。</p>
      {error && <p role="alert" className="text-[var(--error)]">{error}</p>}
      <div className="flex justify-end gap-2">
        <button className={button} disabled={!result} onClick={() => setAttempt(n => n + 1)}>重新检查</button>
        <button className={primary} onClick={() => void window.orcaFlow.workbench.openReleases().catch(err => setError(errorText(err)))}>
          {result?.status === 'available' ? '前往下载' : '打开发布页'} <ArrowUpRight size={14} />
        </button>
      </div>
    </div>
  )
}

type Props = {
  state: WorkbenchState
  openTrace: (id: string) => void
  showToast: (message: string, tone: 'success' | 'warn') => void
}

function FeedbackPanel({ state, openTrace, version }: Omit<Props, 'showToast'> & { version: string }) {
  const [tab, setTab] = useState<typeof tabs[number]>('提交意见')
  const [category, setCategory] = useState<FeedbackInput['category']>('问题反馈')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [history, setHistory] = useState<Awaited<ReturnType<typeof window.orcaFlow.feedback.history>>>([])
  const saved = state.feedbackSettings
  const [draft, setDraft] = useState<FeedbackSettings>(saved || { sharedDir: '' })
  const api = window.orcaFlow.feedback

  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    setMessage('')
    try { await action() } catch (err) { setError(errorText(err)) } finally { setBusy(false) }
  }

  async function submit() {
    const result = await api.submit({ category, title, description })
    setTitle('')
    setDescription('')
    setTab('我的反馈')
    setMessage(result.warning || (saved?.sharedDir ? '已写入共享目录。' : '已保存在本机。'))
    setHistory(await api.history())
    if (saved?.receiver) {
      const summary = syncText(await api.sync())
      setMessage(text => text + summary)
    }
  }

  const receiver = draft.receiver
  const repos = Object.values(state.spaces).flatMap(space => space.repos.filter(r => r.localPath).map(repo => ({
    spaceId: space.id, repoPath: repo.localPath, label: space.name + ' / ' + repo.name
  })))
  const selected = repos.findIndex(r => r.spaceId === receiver?.spaceId && r.repoPath === receiver.repoPath)
  return (
    <div className="space-y-4">
      <div className="flex gap-1 rounded-lg p-1 bg-[var(--background)]">
        {tabs.map(t => <button key={t} disabled={busy}
          className={'flex-1 py-1.5 rounded-md cursor-pointer ' + (tab === t ? 'tint-primary font-semibold' : muted)}
          onClick={() => void run(async () => {
            setTab(t)
            if (t === '我的反馈') setHistory(await api.history())
          })}>{t}</button>)}
      </div>
      {message && <p role="status" className="tint-primary border rounded-md px-3 py-2 leading-relaxed">{message}</p>}
      {error && <p role="alert" className="tint-error border rounded-md px-3 py-2 break-words">{error}</p>}
      {tab === '提交意见' && <form className="space-y-4" onSubmit={e => { e.preventDefault(); void run(submit) }}>
        <div className="flex gap-2">
          {options.map(opt => <button key={opt} type="button" aria-pressed={category === opt}
            className={button + (category === opt ? ' tint-primary' : '')} onClick={() => setCategory(opt)}>{opt}</button>)}
        </div>
        <label className="block">标题
          <input required maxLength={100} value={title} onChange={e => setTitle(e.target.value)}
            className={field} placeholder="用一句话概括你的意见" />
        </label>
        <label className="block">详细说明 <span className={'float-right ' + muted}>{description.length} / 4000</span>
          <textarea required maxLength={4000} rows={6} value={description} onChange={e => setDescription(e.target.value)}
            className={field + ' resize-none leading-relaxed'}
            placeholder={category === '问题反馈' ? '在哪个页面？操作步骤、实际结果和预期结果分别是什么？' : '你希望改善哪个使用场景？预期如何操作？'} />
        </label>
        <div className={muted + ' break-all'}>
          {saved?.sharedDir ? '将写入共享目录 ' + saved.sharedDir : '仅保存在本机。可在「收集设置」选择团队共享目录。'}
          <br />附带版本 v{version}、时间和随机编号。请勿填写密钥或敏感信息。
        </div>
        <div className="flex justify-end">
          <button type="submit" disabled={busy || !title.trim() || !description.trim()} className={primary}>
            {busy ? '提交中…' : saved?.sharedDir ? '提交到共享目录' : '提交反馈'}
          </button>
        </div>
      </form>}
      {tab === '我的反馈' && <div className="space-y-2">
        {!history.length && !busy && <p className={'text-center py-8 ' + muted}>本机还没有提交过反馈。</p>}
        {history.map(report => {
          const item = state.workItems.find(w => w.feedback?.id === report.id)
          return <div key={report.id} className="border border-[var(--border)] rounded-lg p-3 space-y-2">
            <div className={'flex justify-between ' + muted}>
              <span>{report.category} · v{report.version} · {new Date(report.createdAt).toLocaleString()}</span>
              <span>{report.delivered ? '已写入共享目录' : '仅本机'}</span>
            </div>
            <details><summary className="cursor-pointer font-medium break-all">{report.title}</summary>
              <p className="mt-2 whitespace-pre-wrap break-words">{report.description}</p>
            </details>
            <div className="flex justify-between items-center text-[var(--primary)]">
              {item && <button className="cursor-pointer hover:underline" onClick={() => openTrace(item.id)}>查看工作项 {item.id} →</button>}
              {!report.delivered && saved?.sharedDir && <button disabled={busy} className="cursor-pointer hover:underline" onClick={() => void run(async () => {
                await api.resend(report.id)
                setHistory(await api.history())
                setMessage('已写入共享目录。')
              })}>补发到共享目录</button>}
            </div>
          </div>
        })}
      </div>}
      {tab === '收集设置' && <div className="space-y-4">
        <div className="space-y-2">
          <p className="font-semibold">团队共享目录</p>
          <p className={muted}>成员选择同一个受信任的共享文件夹，目录内的反馈对有读取权限的人可见。历史反馈需手动补发。</p>
          <div className="flex gap-2 items-center">
            <span title={draft.sharedDir} className="flex-1 truncate">{draft.sharedDir || '仅本机'}</span>
            <button disabled={busy} className={button} onClick={() => void run(async () => {
              const dir = await window.orcaFlow.dialog.pickDirectory()
              if (dir) setDraft({ ...draft, sharedDir: dir })
            })}><FolderOpen size={14} />选择目录</button>
            {draft.sharedDir && <button className={button} onClick={() => setDraft({ ...draft, sharedDir: '' })}>清除</button>}
          </div>
        </div>
        <div className="space-y-2 border-t border-[var(--border)] pt-4">
          <p className="font-semibold">维护端 · 自动建立工作项</p>
          <p className={muted}>团队只需指定一台维护电脑。在「系统设置」绑定 ai-flow 仓库根目录后选择它，工作台会定期读取本机和共享反馈。</p>
          <select aria-label="维护端仓库" className={field} disabled={state.isDemoData}
            value={selected} onChange={e => {
              const repo = repos[Number(e.target.value)]
              setDraft({ ...draft, receiver: repo ? { spaceId: repo.spaceId, repoPath: repo.repoPath, autoStart: false } : undefined })
            }}>
            <option value={-1}>仅提交，不在本机建单</option>
            {repos.map((r, i) => <option key={i} value={i}>{r.label}</option>)}
          </select>
          {state.isDemoData && <p className={muted}>请切换至正式工作区后绑定。</p>}
          {receiver && <>
            <label className="flex gap-2 items-center py-1 cursor-pointer">
              <input type="checkbox" checked={receiver.autoStart} className="accent-[var(--primary)]"
                onChange={e => setDraft({ ...draft, receiver: { ...receiver, autoStart: e.target.checked } })} />
              L3 下自动启动新建反馈的迭代流程
            </label>
            <p className={muted}>仅用于可信团队。需要开启巡检、自动认领并配置三类 LLM API。启用后会处理尚未建单的历史反馈，代码审核仍需人工确认。</p>
          </>}
        </div>
        <div className="flex justify-end gap-2">
          {saved?.receiver && <button className={button} disabled={busy} onClick={() => void run(async () => {
            setMessage(syncText(await api.sync()))
          })}>立即同步</button>}
          <button className={primary} disabled={busy} onClick={() => void run(async () => {
            await api.configure(draft)
            setMessage('设置已保存。')
            if (receiver) setMessage('设置已保存。' + syncText(await api.sync()))
          })}>保存设置</button>
        </div>
      </div>}
    </div>
  )
}

export function WorkbenchTools({ state, openTrace, showToast }: Props) {
  const [view, setView] = useState<'意见反馈' | '版本更新'>()
  const [version, setVersion] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (window.orcaFlow?.workbench) void window.orcaFlow.workbench.version().then(setVersion)
  }, [])
  useEffect(() => {
    if (view) dialog.current?.showModal()
    else dialog.current?.close()
  }, [view])
  useEffect(() => {
    return window.orcaFlow?.feedback?.onSynced(result => {
      showToast('意见反馈 · ' + syncText(result), result.warning ? 'warn' : 'success')
    })
  }, [showToast])
  const row = 'w-full flex items-center gap-2 rounded-md py-2 px-2 cursor-pointer hover:bg-[var(--card)]'
  return <>
    <div className="border-t border-[var(--border)] pt-1 text-xs">
      <button className={row} onClick={() => setView('意见反馈')}><MessageSquarePlus size={15} />意见反馈</button>
      <button className={row} onClick={() => setView('版本更新')}><RefreshCw size={15} />版本更新
        <span className={'ml-auto mono ' + muted}>{version && 'v' + version}</span>
      </button>
    </div>
    <dialog ref={dialog} onCancel={() => setView(undefined)} aria-label={view}
      className="m-auto max-h-[90vh] w-[490px] overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] text-xs p-5 shadow-2xl backdrop:bg-black/55 select-text">
      <div className="flex items-center justify-between mb-4">
        <h2 className="font-semibold text-base">{view}</h2>
        <button aria-label="关闭" className="p-1 cursor-pointer hover:text-[var(--primary)]" onClick={() => setView(undefined)}><X size={17} /></button>
      </div>
      {!window.orcaFlow?.workbench ? '请在最新版 OrcaFlow 桌面客户端使用此功能。' :
        view === '意见反馈' ? <FeedbackPanel state={state} version={version} openTrace={id => { setView(undefined); openTrace(id) }} /> :
          view === '版本更新' ? <UpdatePanel version={version} /> : null}
    </dialog>
  </>
}
