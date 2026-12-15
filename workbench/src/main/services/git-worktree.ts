import { execFile } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { DiffFile, DiffLine, RepoRemoteType } from '../../shared/types'

const execFileAsync = promisify(execFile)

async function runGit(cwd: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync('git', args, {
    cwd,
    maxBuffer: 10 * 1024 * 1024,
    windowsHide: true
  })
}

export function inferRemoteType(remoteUrl: string): RepoRemoteType {
  const low = remoteUrl.toLowerCase()
  if (low.includes('codeup.aliyun.com') || low.includes('aliyun')) return 'codeup'
  if (low.includes('gitlab')) return 'gitlab'
  if (low.includes('github.com')) return 'github'
  return 'other'
}

export async function verifyGitRepo(repoPath: string): Promise<{
  ok: boolean
  branch?: string
  remoteUrl?: string
  remoteType?: RepoRemoteType
  error?: string
}> {
  if (!repoPath || !existsSync(repoPath)) {
    return { ok: false, error: '路径不存在' }
  }
  try {
    const { stdout } = await runGit(repoPath, ['rev-parse', '--abbrev-ref', 'HEAD'])
    let remoteUrl = ''
    try {
      const rem = await runGit(repoPath, ['remote', 'get-url', 'origin'])
      remoteUrl = rem.stdout.trim()
    } catch {
      // repo without origin remote is still valid
    }
    return {
      ok: true,
      branch: stdout.trim(),
      remoteUrl,
      remoteType: inferRemoteType(remoteUrl)
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : '不是有效的 Git 仓库' }
  }
}

export async function createGitWorktree(params: {
  repoPath: string
  branchName: string
  worktreePath: string
}): Promise<{ ok: boolean; worktreePath: string; branchName: string; message: string }> {
  const { repoPath, branchName } = params
  const absWt = resolve(params.worktreePath)
  if (!existsSync(repoPath)) {
    return { ok: false, worktreePath: absWt, branchName, message: `仓库路径不存在: ${repoPath}` }
  }
  mkdirSync(dirname(absWt), { recursive: true })

  if (existsSync(absWt)) {
    return { ok: true, worktreePath: absWt, branchName, message: `复用已有 Worktree: ${absWt}` }
  }

  try {
    await runGit(repoPath, ['worktree', 'add', '-b', branchName, absWt])
    return { ok: true, worktreePath: absWt, branchName, message: `已创建隔离 Worktree 与分支 ${branchName}` }
  } catch {
    try {
      await runGit(repoPath, ['worktree', 'add', absWt, branchName])
      return { ok: true, worktreePath: absWt, branchName, message: `已挂载已有分支 ${branchName} 至 Worktree` }
    } catch (err2) {
      return {
        ok: false,
        worktreePath: absWt,
        branchName,
        message: err2 instanceof Error ? err2.message : String(err2)
      }
    }
  }
}

export async function removeGitWorktree(repoPath: string, worktreePath: string): Promise<{ ok: boolean; message: string }> {
  try {
    await runGit(repoPath, ['worktree', 'remove', '--force', worktreePath])
    return { ok: true, message: 'Worktree 已安全清理' }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
}

export function parseUnifiedDiff(diffText: string): DiffFile[] {
  const files: DiffFile[] = []
  const blocks = diffText.split(/^diff --git /m).filter(Boolean)

  for (const block of blocks) {
    const rawLines = block.split(/\r?\n/)
    const headerMatch = rawLines[0]?.match(/a\/(.+?)\s+b\/(.+)$/)
    const fileName = headerMatch?.[2] || 'unknown'
    let adds = 0
    let dels = 0
    let firstHunk = ''
    let oldLine = 0
    let newLine = 0
    const lines: DiffLine[] = []

    for (let i = 1; i < rawLines.length; i++) {
      const line = rawLines[i]
      if (line.startsWith('@@ ')) {
        if (!firstHunk) firstHunk = line
        const m = line.match(/@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
        if (m) {
          oldLine = parseInt(m[1], 10)
          newLine = parseInt(m[2], 10)
        }
        continue
      }
      if (!firstHunk) continue
      if (line.startsWith('+') && !line.startsWith('+++')) {
        adds++
        lines.push({ n1: null, n2: newLine++, type: 'add', text: line.slice(1) })
      } else if (line.startsWith('-') && !line.startsWith('---')) {
        dels++
        lines.push({ n1: oldLine++, n2: null, type: 'del', text: line.slice(1) })
      } else if (line.startsWith(' ')) {
        lines.push({ n1: oldLine++, n2: newLine++, type: 'ctx', text: line.slice(1) })
      }
    }

    if (lines.length > 0) {
      files.push({ name: fileName, adds, dels, hunk: firstHunk, lines })
    }
  }
  return files
}

export async function getWorktreeDiff(worktreePath: string): Promise<{
  ok: boolean
  files: DiffFile[]
  statusSummary: string
  error?: string
}> {
  if (!existsSync(worktreePath)) {
    return { ok: false, files: [], statusSummary: '', error: `Worktree 路径不存在: ${worktreePath}` }
  }
  try {
    const [statusRes, diffRes] = await Promise.all([
      runGit(worktreePath, ['status', '--short']),
      runGit(worktreePath, ['diff', 'HEAD'])
    ])
    const files = parseUnifiedDiff(diffRes.stdout)
    return { ok: true, files, statusSummary: statusRes.stdout.trim() }
  } catch (err) {
    return { ok: false, files: [], statusSummary: '', error: err instanceof Error ? err.message : String(err) }
  }
}

export async function createGitReleaseTag(params: {
  repoPath: string
  tagName: string
  message: string
}): Promise<{ ok: boolean; message: string }> {
  const { repoPath, tagName, message } = params
  if (!existsSync(repoPath)) {
    return { ok: false, message: `仓库路径不存在: ${repoPath}` }
  }
  try {
    const existing = await runGit(repoPath, ['tag', '-l', tagName])
    if (existing.stdout.trim() === tagName) {
      return { ok: false, message: `Tag ${tagName} 已存在（幂等安全锁拦截）` }
    }
    await runGit(repoPath, ['tag', '-a', tagName, '-m', message])
    return { ok: true, message: `已在 ${repoPath} 创建生产 Tag ${tagName}` }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
}
