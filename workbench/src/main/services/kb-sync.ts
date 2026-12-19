import { statSync } from 'node:fs'
import type { PluginConfigItem, TeamSpace } from '../../shared/types'
import { baseUrl, json, obj, options, secret } from './integration-http'
import { listKbFiles, readKbFile, writeKbFile } from './kb-service'
import { runGit } from './git-worktree'
import { tencent } from './tencent-docs'

const allowed = (name: string) => /^(items|releases|_meta|workflows)\/.*\.(md|json|ya?ml)$/i.test(name)

export async function syncKnowledge(space: TeamSpace, p: PluginConfigItem, test = false) {
  const cfg = p.config
  const opt = options(cfg)
  const dir = space.kbPath
  if (p.id === 'kb-tencent-doc') {
    if (test) return tencent(cfg)
    const id = opt('fileId')
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('请设置腾讯文档 fileId')
    const content = await tencent(cfg, 'https://docs.qq.com/doc/' + id)
    const file = '_meta/tencent-' + id + '.md'
    if (readKbFile(dir, file) !== content) writeKbFile(dir, file, content)
    return '已拉取业务基线 ' + file
  }
  if (p.id === 'kb-yunxiao') {
    const url = baseUrl(cfg.endpoint)
    if (new URL(url).hostname === 'openapi-rdc.aliyuncs.com') throw new Error('请配置团队知识库同步转接地址')
    const headers = { Authorization: 'Bearer ' + secret(cfg) }
    const spaceId = opt('spaceId')
    const files = test ? [] : listKbFiles(dir, space.id).filter(f => allowed(f) && f.endsWith('.md'))
      .map(path => ({ path, content: readKbFile(dir, path) }))
    const response = await json(url, headers, test ? undefined : { spaceId, files })
    if (obj(response).ok !== true) throw new Error('团队知识库转接服务未确认成功')
    return test ? '团队转接服务可用' : '已同步 Markdown 文档 ' + files.length + ' 份'
  }
  if (p.id !== 'kb-local-git') throw new Error('未知知识库插件')
  const git = async (...args: string[]) => (await runGit(dir, args)).stdout.trim()
  const matched = /^origin\/([\w.-][\w./-]*)$/.exec(cfg.endpoint)
  if (!matched) throw new Error('请填写 origin/分支名')
  const branch = matched[1]
  const root = statSync(await git('rev-parse', '--show-toplevel'), { bigint: true })
  const kb = statSync(dir, { bigint: true })
  if (root.dev !== kb.dev || root.ino !== kb.ino) throw new Error('知识库须是独立 Git 仓库根目录')
  if (await git('symbolic-ref', 'HEAD') !== 'refs/heads/' + branch) throw new Error('知识库当前分支不匹配')
  if (await git('diff', '--cached', '--name-only')) throw new Error('知识库有已暂存的内容，请先人工处理')
  if (await git('remote', 'get-url', 'origin') !== await git('remote', 'get-url', '--push', '--all', 'origin')) {
    throw new Error('知识库 origin 的读取和推送地址不一致')
  }
  const remote = await git('ls-remote', '--heads', 'origin', 'refs/heads/' + branch)
  if (test) return '知识库 Git 仓库和 origin 可访问'
  const files = (await git('ls-files', '-z', '--modified', '--others', '--exclude-standard')).split('\0').filter(allowed)
  if (files.length) {
    await git('--literal-pathspecs', 'add', '-A', '--', ...files)
    if (await git('diff', '--cached', '--name-only')) {
      await git('--literal-pathspecs', 'commit', '--only', '-m', 'docs: sync OrcaFlow knowledge base', '--', ...files)
    }
  }
  const head = await git('rev-parse', 'HEAD')
  if (remote.split(/\s/)[0] === head) return '知识库已是最新版本'
  await git('push', '--no-follow-tags', 'origin', head + ':refs/heads/' + branch)
  return '已推送知识库 ' + head.slice(0, 10)
}
