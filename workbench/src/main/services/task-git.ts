import { isAbsolute, resolve } from 'node:path'
import type { SubTask, TeamSpace, WorkItem } from '../../shared/types'
import { assertCheckout, createGitWorktree, runGit, snapshot } from './git-worktree'

export const fileSlug = (name: string) => name.replace(/[^\p{L}\p{N}_-]/gu, '-').slice(0, 48)
const git = async (cwd: string, ...args: string[]) => (await runGit(cwd, args)).stdout.trim()

export function binding(space: TeamSpace, sub: SubTask) {
  const repo = space.repos.find(r => r.name === sub.repo)
  if (!repo?.localPath || (sub.repoPath && sub.repoPath !== repo.localPath)) {
    throw new Error('请检查仓库绑定：' + sub.repo)
  }
  return repo
}

function branchFor(id: string, repo: string) {
  if (!/^[\p{L}\p{N}_-]+$/u.test(id)) throw new Error('工作项编号无效')
  return 'feat/' + id.toLowerCase() + '-' + fileSlug(repo)
}

export async function checkout(space: TeamSpace, item: WorkItem, sub: SubTask, manual = false): Promise<SubTask> {
  const repoPath = binding(space, sub).localPath
  const branch = branchFor(item.id, sub.repo)
  const worktree = isAbsolute(sub.worktree) && sub.branch === branch
    ? sub.worktree : resolve(repoPath + '-worktrees', branch.replace('/', '-'))
  const res = await createGitWorktree({ repoPath, branchName: branch, worktreePath: worktree })
  if (!res.ok) throw new Error(res.message)
  await assertCheckout(repoPath, worktree, branch)
  const baseCommit = await git(worktree, 'rev-parse', 'HEAD')
  const expected = sub.commitId || sub.baseCommit
  if ((expected && expected !== baseCommit) || ((!expected || (sub.commitId && !manual)) && await git(worktree, 'status', '--porcelain'))) {
    throw new Error(sub.repo + ' 的分支或未提交内容已变更，请先核对 Worktree')
  }
  return { ...sub, repoPath, worktree, branch, baseCommit, status: '编码中', tests: '待运行',
    initialBase: sub.initialBase || baseCommit, priorCommit: sub.commitId || sub.priorCommit, unchanged: false,
    testResult: undefined, files: [], reviewedTree: undefined, commitId: undefined, pushed: undefined }
}

export async function verifiedSnapshot(space: TeamSpace, item: WorkItem, sub: SubTask) {
  const repo = binding(space, sub)
  if (!sub.baseCommit || sub.branch !== branchFor(item.id, sub.repo)) throw new Error(sub.repo + ' 缺少可信的编码记录')
  await assertCheckout(repo.localPath, sub.worktree, sub.branch)
  const data = await snapshot(sub.worktree)
  if (data.head !== (sub.commitId || sub.baseCommit) || data.tree !== sub.reviewedTree) {
    throw new Error(sub.repo + ' 的代码与测试时不一致，请打回重新编码和测试')
  }
  return data
}

export async function submitChanges(space: TeamSpace, item: WorkItem, push: boolean,
  save: (subtasks: SubTask[]) => void, check: () => void): Promise<WorkItem> {
  const tasks = [...item.subtasks]
  if (!tasks.length) throw new Error('没有可审核的仓库')
  // Preflight every repository before changing the first one.
  for (const sub of tasks) {
    const snap = await verifiedSnapshot(space, item, sub)
    if (!sub.commitId && !snap.diff) throw new Error(sub.repo + ' 没有可提交的变更')
    if (sub.commitId && !sub.unchanged && await git(sub.worktree, 'rev-parse', 'HEAD^') !== sub.baseCommit) {
      throw new Error(sub.repo + ' 的提交基线已改变')
    }
    if (sub.testResult?.status === 'failed') throw new Error(sub.repo + ' 测试失败，请打回修改')
  }
  for (const [i, sub] of tasks.entries()) {
    check()
    const cwd = sub.worktree
    if (!sub.commitId) {
      await verifiedSnapshot(space, item, sub)
      await git(cwd, 'add', '-A', '--', '.')
      if (await git(cwd, 'write-tree') !== sub.reviewedTree || await git(cwd, 'rev-parse', 'HEAD') !== sub.baseCommit) {
        throw new Error(sub.repo + ' 审核后发生变化，未提交')
      }
      check()
      await git(cwd, 'commit', '-m', item.id + ' ' + item.title)
      const commitId = await git(cwd, 'rev-parse', 'HEAD')
      tasks[i] = { ...sub, commitId, taskCommits: [...(sub.taskCommits || []), commitId], status: '已提交' }
      save([...tasks])
    }
    if (await git(cwd, 'rev-parse', 'HEAD^{tree}') !== sub.reviewedTree || await git(cwd, 'status', '--porcelain')) {
      throw new Error(sub.repo + ' 提交后内容有变化，请手动核对')
    }
  }
  if (push) {
    for (const [i, sub] of tasks.entries()) {
      if (sub.pushed) continue
      await verifiedSnapshot(space, item, sub)
      check()
      await git(sub.worktree, 'push', 'origin', sub.commitId + ':refs/heads/' + sub.branch)
      tasks[i] = { ...sub, pushed: true, everPushed: true, status: '已推送' }
      save([...tasks])
    }
  }
  return { ...item, subtasks: tasks }
}

export async function withdrawLocal(space: TeamSpace, item: WorkItem, save: (subtasks: SubTask[]) => void) {
  const tasks = [...item.subtasks]
  const verify = async (sub: SubTask) => {
    if (sub.everPushed || sub.pushed || !sub.commitId || !sub.baseCommit) throw new Error('只能撤回本次工作流生成且未推送的提交')
    await verifiedSnapshot(space, item, sub)
    const base = sub.initialBase || sub.baseCommit
    const commits = await git(sub.worktree, 'rev-list', '--reverse', base + '..HEAD')
    if (await git(sub.worktree, 'status', '--porcelain') ||
        commits !== (sub.taskCommits || [sub.commitId]).join('\n') ||
        await git(sub.worktree, 'branch', '-r', '--contains', sub.taskCommits?.[0] || sub.commitId)) {
      throw new Error(sub.repo + ' 已有后续变更或关联远端，无法撤回')
    }
  }
  for (const sub of tasks) if (sub.commitId) await verify(sub)
  for (const [i, sub] of tasks.entries()) {
    if (!sub.commitId) continue
    await verify(sub)
    await git(sub.worktree, 'reset', '--keep', sub.initialBase || sub.baseCommit!)
    tasks[i] = { ...sub, status: '已撤回', commitId: undefined, reviewedTree: undefined, files: [] }
    save([...tasks])
  }
  return tasks
}
