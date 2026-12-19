import React, { useEffect, useState } from 'react'
import type { PluginConfigItem, SourceAction, WorkItem } from '@shared/types'

const button = 'rounded-md border px-3 py-1.5 cursor-pointer disabled:opacity-50 text-xs border-[var(--border)] hover:border-[var(--primary)]'
const input = 'bg-[var(--background)] border border-[var(--border)] rounded-md px-2 py-1.5 text-xs'
const examples: Record<string, string> = {
  'yunxiao-projex': 'orgId=组织ID;projectId=项目ID;viewIdentifier=视图ID;category=Req,Task,Bug',
  'gitlab-selfhosted': 'projectId=数字ID或组/项目;repo=本地仓库名;labels=待开发',
  'yunxiao-flow': 'orgId=组织ID;dev=101;test=102;staging=103;prod=104;repo.仓库名=仓库URL',
  'jenkins-selfhosted': 'user=用户名;crumb=true　令牌栏填写 API Token，地址填写 /job/…',
  'kb-local-git': '地址填 origin/main。autoPush=true 会在巡检时提交并推送独立知识库仓库。',
  'kb-tencent-doc': '使用腾讯文档 MCP 的 Authorization 凭据。可填 fileId=文档ID 手动拉取业务基线。',
  'kb-yunxiao': '团队转接服务参数 spaceId=目标空间;autoPush=false'
}

export function TestConnection({ id, config }: { id: string; config: PluginConfigItem['config'] }) {
  const [result, setResult] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => setResult(''), [config])
  if (!examples[id]) return null
  const test = async () => {
    setBusy(true)
    try { setResult(await window.orcaFlow.integrations.check(id, config)) }
    catch (e) { setResult(String(e)) }
    finally { setBusy(false) }
  }
  return <div className="space-y-2 text-xs break-words">
    <p className="text-[var(--muted-foreground)] select-text">{examples[id]}</p>
    <button className={button} disabled={busy} onClick={() => void test()}>{busy ? '连接中…' : '测试连接'}</button>
    <p role="status" className="max-h-20 overflow-auto select-text">{result}</p>
  </div>
}

export function IntegrationAction({ plugin }: { plugin?: PluginConfigItem }) {
  const [result, setResult] = useState('')
  const [busy, setBusy] = useState(false)
  const trigger = async () => {
    if (plugin && !window.confirm(plugin.id === 'kb-tencent-doc'
      ? '确认从指定文档更新本地 _meta 业务基线？'
      : '确认将当前空间的知识库内容同步到已配置的远端？')) return
    setBusy(true)
    try {
      const api = window.orcaFlow.integrations
      setResult(await (plugin ? api.sync(plugin.id) : api.scan()))
    } catch (e) { setResult(String(e)) }
    finally { setBusy(false) }
  }
  return <div className="flex flex-wrap gap-2 items-center text-xs">
    <button className={button} disabled={busy} onClick={() => void trigger()}>
      {busy ? '进行中…' : !plugin ? '立即巡检工作项' : plugin.id === 'kb-tencent-doc' ? '拉取基线' : '同步知识库'}
    </button>
    {result && <span role="status" className="max-w-64 max-h-20 overflow-auto break-all select-text">{result}</span>}
  </div>
}

export function RemoteWork({ item }: { item: WorkItem }) {
  const [value, setValue] = useState('')
  const [repo, setRepo] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState('')
  const source = item.remote
  if (!source) return null
  const gitlab = source.plugin === 'gitlab-selfhosted'
  const selected = repo || item.subtasks[0]?.repo
  const send = async (action: SourceAction) => {
    const label = action.type === 'comment' ? '提交评论' : action.type === 'status' ? '回写状态' : '创建 MR'
    if (action.type !== 'listMR' && !window.confirm('确认向 ' + source.project + ' #' + source.id + ' ' + label +
        '？\n' + ('value' in action ? action.value : action.repo + ' · ' + item.title))) return
    setBusy(true)
    try {
      setResult(await window.orcaFlow.integrations.action(item.id, action))
      setValue('')
    } catch (e) { setResult(String(e)) }
    finally { setBusy(false) }
  }
  return <details className="text-xs border-b border-[var(--border)] px-6 py-2 bg-[var(--card)]">
    <summary className="cursor-pointer">{gitlab ? 'GitLab' : '云效 Projex'} · {source.project} #{source.id} · {source.category}
      {source.pendingDocs ? ' · 腾讯文档待读取，请配置权限后重新巡检' : ' · 来源操作'}</summary>
    <div className="flex gap-2 mt-2 flex-wrap items-center">
      <input className={input + ' flex-1 min-w-48'} placeholder={gitlab ? '评论，或输入 close / reopen' : '评论，或输入云效目标状态 ID'}
        value={value} onChange={e => setValue(e.target.value)} />
      <button className={button} disabled={busy || !value.trim()} onClick={() => void send({ type: 'comment', value })}>提交评论</button>
      <button className={button} disabled={busy || !value.trim()} onClick={() => void send({ type: 'status', value })}>回写状态</button>
      {gitlab && selected && <>
        <select className={input} value={selected} onChange={e => setRepo(e.target.value)}>
          {item.subtasks.map(s => <option key={s.repo}>{s.repo}</option>)}
        </select>
        <button className={button} disabled={busy} onClick={() => void send({ type: 'listMR', repo: selected })}>查询 MR</button>
        <button className={button} disabled={busy} onClick={() => void send({ type: 'createMR', repo: selected })}>创建 MR</button>
      </>}
    </div>
    {result && <div role="status" className="select-text break-all mt-2">{result}</div>}
  </details>
}
