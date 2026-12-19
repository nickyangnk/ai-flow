import type { ExternalSource, PluginConfigItem, SourceAction, TeamSpace, WorkItem, WorkItemType } from '../../shared/types'
import { baseUrl, enc, json, obj, options, secret, str, yun, type Data } from './integration-http'
import { tencentDocLinks } from '../../shared/intake'

type Remote = { remote: ExternalSource; title: string; intake: string; type: WorkItemType }

export function source(p: PluginConfigItem) {
  const opt = options(p.config)
  const project = opt('projectId')
  if (p.id === 'gitlab-selfhosted') {
    const api = baseUrl(p.config.endpoint).replace(/\/api\/v4$/, '') + '/api/v4'
    return { root: api + '/projects/' + enc(project), project, headers: { 'PRIVATE-TOKEN': secret(p.config) } as Record<string,string> }
  }
  if (p.id !== 'yunxiao-projex') throw new Error('未知工作项来源')
  const info = yun(p.config, 'projex')
  return { root: info.root + '/workitems', project, headers: info.headers }
}

function plain(raw: string) {
  return raw.replace(/<br\s*\/?>|<\/p>/gi, '\n').replace(/<[^>]+>/g, ' ')
    .replaceAll('&nbsp;', ' ').replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>').trim()
}

export async function* listSource(p: PluginConfigItem, test = false) {
  const { root, headers, project } = source(p)
  const gitlab = p.id === 'gitlab-selfhosted'
  const opt = options(p.config)
  const perPage = test ? 1 : 100
  for (let page = 1; page * perPage <= 10000; page++) {
    const params = new URLSearchParams({ state: 'opened', per_page: String(perPage), page: String(page) })
    if (opt('labels', '')) params.set('labels', opt('labels'))
    const data = gitlab ? await json(root + '/issues?' + params, headers)
      : await json(root + ':search', headers, { spaceId: project, spaceType: 'Project', page, perPage,
        category: opt('category', 'Req,Task,Bug'), viewIdentifier: opt('viewIdentifier', '') || undefined,
        orderBy: 'gmtCreate', sort: 'desc' })
    if (!Array.isArray(data)) throw new Error('工作项接口未返回列表')
    if (test) return
    for (const row of data) {
      const id = str(gitlab ? row.iid : row.id)
      if (!id || !str(gitlab ? row.title : row.subject)) throw new Error('工作项缺少编号或标题')
      const category = gitlab ? 'Issue' : str(row.categoryId)
      const remote: ExternalSource = { plugin: gitlab ? 'gitlab-selfhosted' : 'yunxiao-projex', project, origin: root, id, category }
      yield { row: obj(row), remote }
    }
    if (data.length < perPage) break
  }
}

export async function readSource(p: PluginConfigItem, remote: ExternalSource, row: Data): Promise<Remote> {
  const gitlab = remote.plugin === 'gitlab-selfhosted'
  const data = gitlab ? row : obj(await json(remote.origin + '/' + enc(remote.id), source(p).headers))
  const title = str(gitlab ? data.title : data.subject).trim()
  if (!title || (!gitlab && str(data.id) !== remote.id)) throw new Error('工作项详情不完整')
  const raw = str(data.description)
  const fields = JSON.stringify(data.customFieldValues || []).replaceAll('\\/', '/')
  const links = tencentDocLinks([title, raw, fields].join('\n'))
  const text = gitlab || data.formatType === 'MARKDOWN' ? raw : plain(raw)
  const intake = ['# ' + title, text, ...links.filter(link => !text.includes(link))].filter(Boolean).join('\n\n')
  const kind = [remote.category, str(obj(data.workitemType).name), ...(Array.isArray(data.labels) ? data.labels : [])].join(' ')
  const type = /prod[_ -]?(bug|defect)|线上缺陷|生产缺陷/i.test(kind) ? 'prod_defect' : /bug|defect|缺陷/i.test(kind) ? 'ticket' : 'task'
  return { remote, title, intake, type }
}

export async function externalAction(p: PluginConfigItem, space: TeamSpace, item: WorkItem, action: SourceAction) {
  const { root, project, headers } = source(p)
  const ref = item.remote
  if (!ref || ref.origin !== root || ref.project !== project || ref.plugin !== p.id || item.spaceId !== space.id ||
      !p.connected || p.spaceId !== space.id) throw new Error('请核对来源配置、项目和团队空间')
  const gitlab = p.id === 'gitlab-selfhosted'
  const issue = root + (gitlab ? '/issues/' : '/') + enc(ref.id)
  if ('value' in action) {
    const value = action.value.trim()
    if (!value) throw new Error('请输入评论或状态')
    if (action.type === 'comment') {
      await json(issue + (gitlab ? '/notes' : '/comments'), headers, gitlab ? { body: value } : { content: value })
      return '评论已提交'
    }
    if (action.type !== 'status' || (gitlab && !['close', 'reopen'].includes(value))) throw new Error('GitLab 状态仅支持 close 或 reopen')
    await json(issue, headers, gitlab ? { state_event: value } : { status: value }, 'PUT')
    return '状态已回写'
  }
  if (!gitlab) throw new Error('MR 仅支持 GitLab')
  const sub = item.subtasks.find(s => s.repo === action.repo)
  const repo = space.repos.find(r => r.name === action.repo && r.localPath === sub?.repoPath)
  if (!sub?.commitId || !repo?.defaultBranch || options(p.config)('repo') !== sub.repo) throw new Error('请在插件配置 repo=本地仓库名，并完成代码审核')
  const url = root + '/merge_requests'
  const query = new URLSearchParams({ state: 'opened', source_branch: sub.branch, target_branch: repo.defaultBranch })
  const existing = await json(url + '?' + query, headers)
  if (!Array.isArray(existing)) throw new Error('MR 查询响应格式异常')
  const show = (mr: Data) => '!' + str(mr.iid) + ' ' + str(mr.state) + ' ' + str(mr.web_url)
  if (existing.length) return existing.map(show).join('\n')
  if (action.type === 'listMR') return '未找到相同分支的开放 MR'
  if (action.type !== 'createMR') throw new Error('不支持此操作')
  return show(obj(await json(url, headers, { source_branch: sub.branch, target_branch: repo.defaultBranch,
    title: item.title, description: '关联 #' + ref.id + ' · ' + item.id })))
}
