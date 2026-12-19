import { resolve } from 'node:path'
import type { ReleasePlan, ReleaseTarget, SubTask, TeamSpace, WorkItem } from '../../shared/types'
import { runGit } from './git-worktree'
import { binding, verifiedSnapshot } from './task-git'

const git = async (cwd: string, ...args: string[]) => (await runGit(cwd, args)).stdout.trim()
export const tagRef = (tag: string) => 'refs/tags/' + tag

export function validateTag(tag: string) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,126}$/.test(tag) || /\.\.|\.$|\.lock$/i.test(tag)) {
    throw new Error('Tag 请以字母或数字开头，只能使用字母、数字、点、横线和下划线')
  }
}

export async function checkTask(space: TeamSpace, item: WorkItem, sub: SubTask, cleanup = false) {
  const repo = binding(space, sub)
  if (!sub.commitId || !sub.repoPath || !sub.worktree ||
      resolve(sub.worktree) !== resolve(repo.localPath + '-worktrees', sub.branch.replace('/', '-'))) {
    throw new Error(sub.repo + ' 不是本任务创建的独立工作树')
  }
  const status = await git(sub.worktree, 'status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none',
    ...(cleanup ? ['--ignored=matching'] : []))
  if (status) throw new Error(item.id + ' · ' + sub.repo + ' 工作树存在未提交' + (cleanup ? '或被忽略的' : '') + '文件')
  await verifiedSnapshot(space, item, sub)
}

async function localTag(path: string, tag: string) {
  return git(path, 'tag', '--list', tag, '--format=%(objectname)')
}

export async function checkTarget(space: TeamSpace, items: WorkItem[], plan: ReleasePlan, name: string, push: boolean) {
  const repo = space.repos.find(r => r.name === name)
  if (!repo?.localPath) throw new Error('未绑定仓库 ' + name)
  const cwd = repo.localPath
  const branch = repo.defaultBranch
  if (!branch || await git(cwd, 'symbolic-ref', 'HEAD') !== 'refs/heads/' + branch) {
    throw new Error(name + ' 请在绑定仓库检出目标发布分支 ' + (branch || '（请配置默认分支）'))
  }
  if (await git(cwd, 'status', '--porcelain', '--ignore-submodules=none')) throw new Error(name + ' 发布目录存在未提交文件')
  const commit = await git(cwd, 'rev-parse', 'HEAD')
  for (const item of items) {
    for (const sub of item.subtasks.filter(s => s.repo === name)) {
      await checkTask(space, item, sub)
      try { await git(cwd, 'merge-base', '--is-ancestor', sub.commitId!, commit) }
      catch { throw new Error(name + ' 尚未确认 ' + sub.branch + ' 合入 ' + branch) }
    }
  }
  const previous = plan.targets?.find(t => t.repo === name)
  if (previous && (previous.branch !== branch || previous.commit !== commit)) throw new Error(name + ' 已锁定的发布版本发生变化')
  const existing = await localTag(cwd, plan.tag)
  if (existing !== (previous?.tagObject || '') || (existing &&
      await git(cwd, 'rev-parse', tagRef(plan.tag) + '^{}') !== commit)) throw new Error(name + ' 本地 Tag 冲突或已被更改')
  let remote = ''
  if (push) {
    const fetchUrl = await git(cwd, 'remote', 'get-url', 'origin')
    remote = await git(cwd, 'remote', 'get-url', '--push', '--all', 'origin')
    if (remote !== fetchUrl) throw new Error(name + ' 的 origin 推送地址与校验地址不一致')
    const found = await git(cwd, 'ls-remote', '--refs', '--tags', 'origin', tagRef(plan.tag))
    if (found && found.split(/\s/)[0] !== existing) throw new Error(name + ' 远端 Tag 已存在且与本计划不一致')
  }
  const target: ReleaseTarget = { repo: name, branch, commit, tagObject: previous?.tagObject }
  return { target, cwd, remote }
}

export async function createTag(path: string, plan: ReleasePlan, target: ReleaseTarget) {
  if (target.tagObject) return target.tagObject
  await git(path, 'tag', '-a', plan.tag, '-m', 'OrcaFlow Release ' + plan.id, target.commit)
  const oid = await localTag(path, plan.tag)
  if (!oid || await git(path, 'rev-parse', tagRef(plan.tag) + '^{}') !== target.commit) throw new Error('创建 Tag 后校验失败')
  return oid
}

export async function pushTag(path: string, tag: string, oid: string) {
  await git(path, 'push', '--no-follow-tags', 'origin', oid + ':' + tagRef(tag))
}

export async function cleanTask(space: TeamSpace, item: WorkItem, sub: SubTask, plan: ReleasePlan) {
  const repo = binding(space, sub)
  const expected = plan.targets?.find(t => t.repo === sub.repo)
  if (!expected?.tagObject || await localTag(repo.localPath, plan.tag) !== expected.tagObject) {
    throw new Error(sub.repo + ' 的生产 Tag 已变化，保留工作树')
  }
  await checkTask(space, item, sub, true)
  await git(repo.localPath, 'worktree', 'remove', '--', sub.worktree)
}
