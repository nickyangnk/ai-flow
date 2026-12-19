import { execFile } from 'node:child_process'
import { open, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { RepoConfig } from '../../shared/types'

const git = promisify(execFile)
const ignored = new Set(['node_modules', 'dist', 'out', 'target', 'build', 'coverage', 'vendor', '__pycache__'])
const manifests = new Set(['package.json', 'pom.xml', 'go.mod', 'readme.md'])

export interface RepoIndex {
  repo: string
  tree: string[]
  files: Record<string, string>
  commits: string[]
  truncated: boolean
  warning?: string
}

// Index a bounded prefix only. Do not send whole manifests, local paths or remote URLs.
function excerpt(text: string): string {
  return text.replace(/https?:\/\/[^\s/@]+@/gi, 'https://***@')
    .split(/\r?\n/).filter(line => !/password|passwd|token|secret|api[_-]?key|authorization|private.key/i.test(line))
    .map(line => line.trim().slice(0, 180)).filter(Boolean).join('\n').slice(0, 700)
}

async function readConfig(path: string): Promise<string> {
  const file = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(32768)
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
    const source = buffer.toString('utf8', 0, bytesRead)
    if (path.toLowerCase().endsWith('package.json')) {
      try {
        const pkg = JSON.parse(source)
        return excerpt(JSON.stringify({
          name: pkg.name, version: pkg.version, scripts: Object.keys(pkg.scripts || {}),
          dependencies: Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).slice(0, 30)
        }, null, 2))
      } catch { return 'package.json 过大或格式错误，已略过内容' }
    }
    return excerpt(source)
  } finally {
    await file.close()
  }
}

export async function indexRepo(repo: RepoConfig): Promise<RepoIndex> {
  const index: RepoIndex = { repo: repo.name, tree: [], files: {}, commits: [], truncated: false }
  if (!repo.localPath) return { ...index, warning: '未绑定本地路径' }
  const opts = { cwd: repo.localPath, windowsHide: true, timeout: 5000, maxBuffer: 128 * 1024 }
  try {
    const { stdout } = await git('git', ['rev-parse', '--is-inside-work-tree'], opts)
    if (stdout.trim() !== 'true') throw new Error()
  } catch {
    return { ...index, warning: '仓库不可访问或不是 Git 工作区' }
  }
  try {
    const { stdout } = await git('git', ['log', '-10', '--no-decorate', '--format=%h %s'], opts)
    index.commits = stdout.trim().split(/\r?\n/).filter(Boolean).map(line => excerpt(line).slice(0, 140))
  } catch {
    index.warning = '暂无可读提交历史'
  }
  const queue = ['']
  let budget = 4200
  for (let i = 0; i < queue.length && i < 60; i++) {
    const dir = queue[i]
    try {
      const entries = await readdir(join(repo.localPath, dir), { withFileTypes: true })
      entries.sort((a, b) => Number(manifests.has(b.name.toLowerCase())) - Number(manifests.has(a.name.toLowerCase())) ||
        Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
      for (const entry of entries) {
        const name = entry.name.toLowerCase()
        if (name.startsWith('.') || ignored.has(name) || entry.isSymbolicLink() ||
            (!entry.isFile() && !entry.isDirectory()) || /\.(pem|key|pfx)$/.test(name)) continue
        const path = dir + entry.name + (entry.isDirectory() ? '/' : '')
        if (entry.isDirectory()) {
          if (path.split('/').length <= 5 && queue.length < 60) queue.push(path)
          else index.truncated = true
        }
        if (entry.isFile() && manifests.has(name)) {
          if (Object.keys(index.files).length < 6) index.files[path] = await readConfig(join(repo.localPath, path))
          else index.truncated = true
        }
        if (budget >= path.length && index.tree.length < 140) {
          index.tree.push(path)
          budget -= path.length
        } else index.truncated = true
      }
    } catch {
      index.warning = '部分文件无法读取'
    }
  }
  return index
}

export async function indexRepositories(repos: RepoConfig[]): Promise<RepoIndex[]> {
  const indices: RepoIndex[] = []
  for (let i = 0; i < repos.length; i += 3) {
    indices.push(...await Promise.all(repos.slice(i, i + 3).map(indexRepo)))
  }
  return indices
}
