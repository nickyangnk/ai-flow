import React, { useEffect, useState } from 'react'
import type { ReleasePlan, ReleasePreview, WorkbenchState } from '@shared/types'
import { TYPE_META } from './ui-meta'

interface ReleaseViewProps {
  state: WorkbenchState
  selectedReleaseId: string
  onSelectRelease: (id: string) => void
  onOpenDeployPlugins: () => void
  onNotify: (message: string, tone: 'success' | 'warn') => void
}

const button = 'px-3 py-1.5 border rounded-md cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed select-none '
const secondary = button + 'border-[var(--border)] hover:border-[var(--primary)]'
const primary = button + 'bg-[var(--primary)] border-[var(--primary)] text-[var(--primary-foreground)] font-medium'
const input = 'mono px-3 py-2 rounded-md bg-[var(--background)] border border-[var(--border)] focus:border-[var(--primary)] outline-none'
const card = 'rounded-xl bg-[var(--card)] border border-[var(--card-border)]'
const muted = 'text-[var(--muted-foreground)]'
const labels = { pending_approval: '待确认', releasing: '发布中', released: '已上线', failed: '发布未完成' }

function Confirm({ title, children, onCancel }: { title: string; children: React.ReactNode; onCancel: () => void }) {
  useEffect(() => {
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel() }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [onCancel])
  return <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-5" onClick={onCancel}>
    <div role="dialog" aria-modal="true" aria-label={title} className={card + ' w-full max-w-lg p-5 space-y-4 shadow-2xl max-h-[85vh] overflow-auto'}
      onClick={e => e.stopPropagation()}>
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </div>
  </div>
}

export function ReleaseView(props: ReleaseViewProps): React.JSX.Element {
  const { state, selectedReleaseId, onSelectRelease, onNotify } = props
  const plans = state.releasePlans.filter(p => !p.spaceId || p.spaceId === state.spaceId)
  const pool = state.workItems.filter(i => i.env === 'ready_prod' && (!i.spaceId || i.spaceId === state.spaceId))
  const linked = (id: string) => plans.find(p => p.itemIds.includes(id))
  const available = pool.filter(i => !linked(i.id)).map(i => i.id)
  const cur = plans.find(p => p.id === selectedReleaseId) || plans[0]
  const [selected, select] = useState<string[]>([])
  const [draft, setDraft] = useState<{ ids: string[]; single: boolean }>()
  const [tag, setTag] = useState('')
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState('')
  const ids = selected.filter(id => available.includes(id))
  const all = available.length > 0 && ids.length === available.length
  const start = (single?: string) => {
    setDraft({ ids: single ? [single] : ids, single: Boolean(single) })
    setTag('')
    setError('')
  }
  const create = async () => {
    if (!draft || creating) return
    setCreating(true)
    setError('')
    try {
      const id = await window.orcaFlow.release.create(draft.ids, tag, draft.single)
      select(selected.filter(i => !draft.ids.includes(i)))
      onSelectRelease(id)
      setDraft(undefined)
      onNotify('已生成上线计划并写入本地知识库', 'success')
    } catch (e) { setError(String(e)) }
    finally { setCreating(false) }
  }
  const disabled = state.isDemoData || creating || plans.some(p => p.status === 'releasing')
  return <div className="flex-1 min-w-0 overflow-y-auto p-6 space-y-5 text-xs">
    {state.isDemoData && <div className="rounded-lg p-3 border tint-warning">示例数据仅供查看。请在正式工作区验证并发布任务。</div>}
    <section className={card + ' overflow-hidden'}>
      <div className="px-5 py-3 flex flex-wrap items-center gap-3 justify-between bg-[var(--sidebar)]">
        <h2 className="font-semibold text-sm">预上线池 · {pool.length} 项</h2>
        <button className={primary} disabled={disabled || !ids.length} onClick={() => start()}>生成批次上线计划 ({ids.length})</button>
      </div>
      {pool.length ? <div className="overflow-x-auto"><table className="w-full text-left">
        <thead className={muted}><tr className="border-y border-[var(--border)]">
          <th className="p-3 w-10"><input type="checkbox" aria-label="全选未关联任务" checked={all} disabled={disabled || !available.length}
            onChange={e => select(e.target.checked ? available : [])} /></th>
          {['工作项', '涉及仓库', '变更摘要', '上线计划'].map(label => <th key={label} className="p-3">{label}</th>)}
        </tr></thead>
        <tbody className="divide-y divide-[var(--border)]">{pool.map(item => {
          const plan = linked(item.id)
          return <tr key={item.id} className="row-hover">
            <td className="p-3"><input type="checkbox" aria-label={'选择 ' + item.id} disabled={disabled || !!plan}
              checked={ids.includes(item.id)} onChange={e => select(e.target.checked ? [...ids, item.id] : ids.filter(i => i !== item.id))} /></td>
            <td className="p-3 max-w-xs"><span className={'px-2 py-0.5 rounded border mr-2 ' + TYPE_META[item.type].cls}>{TYPE_META[item.type].label}</span>
              <b className="mono">{item.id}</b><div className="mt-1.5">{item.title}</div></td>
            <td className="p-3 mono">{item.subtasks.map(s => s.repo).join(', ')}</td>
            <td className={'p-3 max-w-sm break-words ' + muted}>{item.changeSummary || '缺少变更摘要'}</td>
            <td className="p-3 whitespace-nowrap">{plan ?
              <button className={button + 'tint-primary mono'} onClick={() => onSelectRelease(plan.id)}>{plan.id}</button> :
              <button disabled={disabled} className={button + 'tint-warning'} onClick={() => start(item.id)}>单任务直发</button>}</td>
          </tr>
        })}</tbody>
      </table></div> : <p className={'p-8 text-center ' + muted}>通过 Staging 验证并生成变更摘要后，任务会在这里等待发布。</p>}
    </section>
    <div className="flex flex-wrap gap-2 items-center">
      <h2 className="text-sm font-semibold mr-2">上线计划与历史</h2>
      {plans.map(p => <button key={p.id} onClick={() => onSelectRelease(p.id)}
        className={cur?.id === p.id ? button + 'tint-primary' : secondary}>{p.tag} · {labels[p.status]}</button>)}
    </div>
    {cur && <Plan key={cur.id} plan={cur} {...props} />}
    {draft && <Confirm title={draft.single ? '创建单任务上线计划' : '创建批次上线计划'} onCancel={() => !creating && setDraft(undefined)}>
      <div className="mono break-words">{draft.ids.join(' · ')}</div>
      <label className="block">目标 Git Tag
        <input className={input + ' mt-2 w-full'} autoFocus disabled={creating} value={tag} placeholder="例如 v1.2.0" onChange={e => setTag(e.target.value)} />
      </label>
      <p className={muted}>分析引擎将读取这些任务的变更摘要和分支清单。生成计划后仍需人工确认才会打 Tag 和部署。</p>
      {error && <p role="alert" className="text-[var(--error)] break-words">{error}</p>}
      <div className="flex justify-end gap-2"><button className={secondary} disabled={creating} onClick={() => setDraft(undefined)}>取消</button>
        <button className={primary} disabled={creating || !tag.trim()} onClick={() => void create()}>{creating ? '正在生成…' : '生成上线计划'}</button></div>
    </Confirm>}
  </div>
}

function Plan({ state, plan, onOpenDeployPlugins, onNotify }: ReleaseViewProps & { plan: ReleasePlan }) {
  const [doc, setDoc] = useState(plan.document || '')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [push, setPush] = useState(plan.push || false)
  const [confirm, setConfirm] = useState<'cleanup' | 'discard' | ReleasePreview>()
  const [typed, setTyped] = useState('')
  const locked = !!busy || plan.status === 'releasing'
  const changed = doc !== plan.document
  const draft = plan.status === 'pending_approval'
  const api = window.orcaFlow?.release
  const action = async (label: string, run: () => Promise<void>) => {
    if (locked) return
    setBusy(label)
    setError('')
    try { await run() } catch (e) { setError(String(e)) }
    finally { setBusy('') }
  }
  const execute = () => {
    if (!confirm) return
    setConfirm(undefined)
    void action('正在执行…', async () => {
      if (confirm === 'discard') await api.discard(plan.id)
      else if (confirm === 'cleanup') await api.cleanup(plan.id)
      else await api.execute(plan.id, confirm.token, typed)
      onNotify(confirm === 'discard' ? '已取消计划' : confirm === 'cleanup' ? '工作树清理完成' : '生产发布完成', 'success')
    })
  }
  const real = !state.isDemoData && plan.document && api
  return <section className={card + ' p-5 space-y-4'}>
    <div className="flex flex-wrap gap-3 items-center">
      <h3 className="font-semibold text-sm">{plan.name}</h3>
      <span className="mono border px-2 py-1 rounded tint-primary">{plan.tag}</span>
      <span className={muted}>{plan.createdAt} · {plan.adapter}</span>
      <button className="text-[var(--primary)] cursor-pointer" onClick={onOpenDeployPlugins}>配置发布插件</button>
    </div>
    <div className="flex flex-wrap gap-2">{plan.steps.map((step, i) =>
      <span key={step.name} className={'flex-1 min-w-max p-2 rounded-md border ' + (step.done ? 'tint-success' : 'border-[var(--border)] ' + muted)}>
        {step.done ? '✓ ' : (i + 1) + '. '}{step.name}
      </span>)}</div>
    <div className="flex flex-wrap items-center gap-2">
      <b>上线计划表</b><span className={'mono mr-auto ' + muted}>releases/{plan.id}/release-plan.md</span>
      {real && <>
        {draft && <button disabled={locked || !changed || !doc.trim()} className={secondary} onClick={() => void action('正在保存…', async () => {
          await api.edit(plan.id, plan.document!, doc)
          onNotify('已保存上线计划', 'success')
        })}>保存修改{changed && ' *'}</button>}
        <button className={secondary} disabled={locked || changed} onClick={() => void action('正在导出…', async () => {
          if (await window.orcaFlow.markdown.exportFile(doc, true)) onNotify('已导出 Markdown', 'success')
        })}>导出 Markdown</button>
      </>}
    </div>
    {real ? <>
      <textarea className={input + ' w-full h-60 resize-y leading-6 select-text'} aria-label="上线计划表 Markdown"
        value={doc} readOnly={locked || !draft} onChange={e => setDoc(e.target.value)} />
      <div className="space-y-1">
        <b>实际执行顺序　{plan.order?.join(' → ')}</b>
        <div className={muted}>文档编辑仅修改说明。发布使用计划绑定的 Tag 和仓库顺序。各任务提交需先合入仓库默认分支。</div>
        {plan.targets?.map(t => <div className="mono select-text break-all" key={t.repo}>{t.repo} · {t.branch} · {t.commit}</div>)}
      </div>
      <div className="flex flex-wrap gap-3 items-center">
        {plan.status !== 'released' ? <>
          <label className="mr-auto flex gap-2 items-center"><input type="checkbox" checked={push}
            disabled={locked || plan.push !== undefined} onChange={e => setPush(e.target.checked)} />仅将本次 Tag 推送到各仓库 origin</label>
          {draft && <button className={secondary} disabled={locked} onClick={() => setConfirm('discard')}>取消计划</button>}
          <button className={primary} disabled={locked || changed} onClick={() => void action('正在逐仓校验…', async () => {
            setTyped('')
            setConfirm(await api.prepare(plan.id, push))
          })}>{plan.status === 'failed' ? '重新校验并重试' : '校验生产安全锁'}</button>
        </> : <>
          <span className="text-[var(--success)] mr-auto">✓ 生产发布完成</span>
          {!plan.steps.at(-1)?.done && <button className={secondary} disabled={locked}
            onClick={() => setConfirm('cleanup')}>清理任务工作树</button>}
        </>}
        {busy && <span role="status" className={muted}>{busy}</span>}
      </div>
    </> : <div className="p-3 border rounded-lg tint-warning">
      {plan.itemIds.join(' · ')}　{plan.rollbackPlan}　示例或旧版计划仅供查阅。
    </div>}
    {(error || plan.error) && <div role="alert" className="p-3 rounded-lg border tint-warning whitespace-pre-wrap break-all select-text">
      {error || plan.error}
    </div>}
    {plan.status === 'failed' && <p>请先核对已有 Tag 和远端执行结果。重试会再次触发发布命令。</p>}
    {plan.logs?.length ? <div>
      <b>发布日志</b>
      <pre ref={el => { if (el && plan.status === 'releasing') el.scrollTop = el.scrollHeight }}
        className="mt-2 bg-[var(--background)] p-3 rounded-lg mono select-text whitespace-pre-wrap break-all max-h-64 overflow-auto">{plan.logs.join('\n')}</pre>
    </div> : null}
    {confirm && <Confirm title={confirm === 'discard' ? '取消上线计划' : confirm === 'cleanup' ? '确认清理任务工作树' : '生产发布安全锁 · 二次确认'}
      onCancel={() => setConfirm(undefined)}>
      <div className="mono break-all">{plan.id} · {plan.tag} · {plan.itemIds.join(', ')}</div>
      {confirm === 'discard' ? <p>取消后任务可重新建表，保留本地已保存的计划文档。</p> :
        confirm === 'cleanup' ? <p>只移除本次发布关联且干净的独立工作树，保留分支、Tag 和知识库。包含未提交或被忽略文件的工作树将保留。</p> : <>
          <div className="p-3 space-y-2 border rounded-md tint-success">
            <div>✓ 工作树干净，任务已合入，未发现阻塞缺陷或 Tag 冲突</div>
            {confirm.targets.map(t => <div className="mono break-all select-text" key={t.repo}>{t.repo} · {t.branch} · {t.commit}</div>)}
          </div>
          <p>将按上列顺序打 Tag，{confirm.push ? '推送本次 Tag 到 origin' : '不推送 Tag'}，然后执行 {plan.adapter} 生产发布。</p>
          <label className="block">请精确输入 <b className="mono">{plan.tag}</b>
            <input className={input + ' w-full mt-2'} autoFocus autoComplete="off" value={typed} onChange={e => setTyped(e.target.value)} />
          </label>
        </>}
      <div className="flex justify-end gap-2">
        <button className={secondary} onClick={() => setConfirm(undefined)}>返回</button>
        <button className={button + 'bg-[var(--error)] text-white'} disabled={locked || (typeof confirm !== 'string' && typed !== plan.tag)}
          onClick={execute}>{confirm === 'discard' ? '确认取消计划' : confirm === 'cleanup' ? '确认清理' : '解锁并执行生产发布'}</button>
      </div>
    </Confirm>}
  </section>
}
