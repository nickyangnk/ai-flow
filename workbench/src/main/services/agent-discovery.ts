import { execFile } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import type { CliAgentProfile } from '../../shared/types'

const execFileAsync = promisify(execFile)

export interface DiscoveredBinary {
  installed: boolean
  runnable: boolean
  resolvedPath?: string
  runtimeExecutable?: string
  discoverySource?: string
  desktopVersion?: string
  hint?: string
}

interface RegistryAppEntry {
  displayName: string
  installLocation: string
  displayVersion: string
}

export interface DiscoveryEnvironment {
  searchDirs: string[]
  registryApps: RegistryAppEntry[]
}

function expandWinEnv(raw: string): string {
  return raw.replace(/%([^%]+)%/g, (_m, key: string) => process.env[key] || '')
}

function uniqueExistingDirs(dirs: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const d of dirs) {
    const cleaned = expandWinEnv(d).trim().replace(/^"(.*)"$/, '$1')
    if (!cleaned) continue
    const norm = cleaned.toLowerCase()
    if (seen.has(norm)) continue
    seen.add(norm)
    if (existsSync(cleaned)) {
      out.push(cleaned)
    }
  }
  return out
}

async function queryWindowsRegistryContext(): Promise<{
  regPathDirs: string[]
  registryApps: RegistryAppEntry[]
}> {
  if (process.platform !== 'win32') {
    return { regPathDirs: [], registryApps: [] }
  }
  const psScript = [
    '$up = [Environment]::GetEnvironmentVariable("Path", "User")',
    '$mp = [Environment]::GetEnvironmentVariable("Path", "Machine")',
    '$apps = @()',
    '$keys = @("HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*", "HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*", "HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*")',
    'foreach ($k in $keys) {',
    '  Get-ItemProperty $k -ErrorAction SilentlyContinue | ForEach-Object {',
    '    if ($_.DisplayName -and $_.DisplayName -match "DeepSeek|Antigravity|WorkBuddy|CodeBuddy|Claude|Cursor|Codex|Gemini|OpenCode") {',
    '      $apps += [PSCustomObject]@{ displayName = [string]$_.DisplayName; installLocation = [string]$_.InstallLocation; displayVersion = [string]$_.DisplayVersion }',
    '    }',
    '  }',
    '}',
    '[PSCustomObject]@{ userPath = [string]$up; machinePath = [string]$mp; apps = $apps } | ConvertTo-Json -Depth 3 -Compress'
  ].join('; ')

  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { timeout: 6000, windowsHide: true }
    )
    const raw = stdout.trim()
    if (!raw) return { regPathDirs: [], registryApps: [] }
    const parsed = JSON.parse(raw) as {
      userPath?: string
      machinePath?: string
      apps?: RegistryAppEntry | RegistryAppEntry[]
    }
    const regPathDirs = [
      ...(parsed.userPath || '').split(';'),
      ...(parsed.machinePath || '').split(';')
    ].filter(Boolean)
    const apps = Array.isArray(parsed.apps)
      ? parsed.apps
      : parsed.apps
        ? [parsed.apps]
        : []
    return { regPathDirs, registryApps: apps }
  } catch {
    return { regPathDirs: [], registryApps: [] }
  }
}

async function queryNpmGlobalPrefix(): Promise<string> {
  try {
    const isWin = process.platform === 'win32'
    const { stdout } = await execFileAsync(isWin ? 'npm.cmd' : 'npm', ['prefix', '-g'], {
      timeout: 4000,
      shell: isWin,
      windowsHide: true
    })
    return stdout.trim()
  } catch {
    return ''
  }
}

export async function buildDiscoveryEnvironment(): Promise<DiscoveryEnvironment> {
  const isWin = process.platform === 'win32'
  const sep = isWin ? ';' : ':'
  const envPathDirs = (process.env.PATH || '').split(sep).filter(Boolean)

  const [{ regPathDirs, registryApps }, npmPrefix] = await Promise.all([
    queryWindowsRegistryContext(),
    queryNpmGlobalPrefix()
  ])

  const home = process.env.USERPROFILE || process.env.HOME || ''
  const appData = process.env.APPDATA || ''
  const localAppData = process.env.LOCALAPPDATA || ''

  const extraDirs = isWin
    ? [
        npmPrefix,
        npmPrefix ? join(npmPrefix, 'bin') : '',
        appData ? join(appData, 'npm') : '',
        localAppData ? join(localAppData, 'pnpm') : '',
        home ? join(home, '.local', 'bin') : '',
        home ? join(home, '.cargo', 'bin') : '',
        home ? join(home, 'scoop', 'shims') : '',
        localAppData ? join(localAppData, 'Microsoft', 'WinGet', 'Links') : ''
      ]
    : [
        npmPrefix ? join(npmPrefix, 'bin') : '',
        home ? join(home, '.local', 'bin') : '',
        home ? join(home, '.cargo', 'bin') : '',
        '/usr/local/bin',
        '/opt/homebrew/bin'
      ]

  return {
    searchDirs: uniqueExistingDirs([...envPathDirs, ...regPathDirs, ...extraDirs]),
    registryApps
  }
}

function findCommandInDirs(cmdNames: string[], searchDirs: string[]): string | undefined {
  const isWin = process.platform === 'win32'
  const exts = isWin ? ['.cmd', '.exe', '.bat', '.ps1', ''] : ['']

  for (const dir of searchDirs) {
    for (const name of cmdNames) {
      for (const ext of exts) {
        const candidate = name.includes('.') ? join(dir, name) : join(dir, `${name}${ext}`)
        if (existsSync(candidate)) {
          return candidate
        }
      }
    }
  }
  return undefined
}

/**
 * Resolves explicit user-supplied executable path cleanly (including desktop `.exe` -> bundled CLI).
 */
export function resolveCliCommandPath(rawCommand: string): {
  resolvedPath: string
  runtimeExecutable?: string
} {
  const trimmed = rawCommand.trim().replace(/^"(.*)"$/, '$1')
  if (!trimmed) return { resolvedPath: trimmed }

  const lower = trimmed.toLowerCase()
  if (lower.endsWith('deepseek harness.exe')) {
    const candidate = join(dirname(trimmed), 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd')
    if (existsSync(candidate)) return { resolvedPath: candidate }
  }
  if (lower.endsWith('workbuddy.exe')) {
    const candidate = join(
      dirname(trimmed),
      'resources',
      'app.asar.unpacked',
      'cli',
      'bin',
      'codebuddy'
    )
    if (existsSync(candidate)) return { resolvedPath: candidate, runtimeExecutable: 'node' }
  }

  const dshInDir = join(trimmed, 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd')
  if (existsSync(dshInDir)) return { resolvedPath: dshInDir }

  const wbInDir = join(trimmed, 'resources', 'app.asar.unpacked', 'cli', 'bin', 'codebuddy')
  if (existsSync(wbInDir)) return { resolvedPath: wbInDir, runtimeExecutable: 'node' }

  if (lower.endsWith('\\bin\\codebuddy') || lower.endsWith('/bin/codebuddy')) {
    return { resolvedPath: trimmed, runtimeExecutable: 'node' }
  }

  return { resolvedPath: trimmed }
}

function detectBrokenNpmShimHint(cmdName: string, searchDirs: string[]): string | undefined {
  for (const dir of searchDirs) {
    try {
      const entries = readdirSync(dir)
      const broken = entries.find((e) => e.startsWith(`.${cmdName}.cmd-`) || e.startsWith(`.${cmdName}-`))
      if (broken) {
        return `检测到 ${dir} 存在中断残留文件 (${broken})，建议运行 npm i -g 重新修复安装`
      }
    } catch {
      // ignore unreadable dirs
    }
  }
  return undefined
}

export function discoverAgentBinary(
  profile: CliAgentProfile,
  env: DiscoveryEnvironment
): DiscoveredBinary {
  const localAppData = process.env.LOCALAPPDATA || ''
  const programFiles = process.env.ProgramFiles || ''
  const home = process.env.USERPROFILE || process.env.HOME || ''

  // 1. Explicit absolute or relative path configured by user
  const cmdTrim = profile.command.trim()
  if (
    cmdTrim &&
    cmdTrim !== 'auto' &&
    (isAbsolute(cmdTrim) || cmdTrim.includes('\\') || cmdTrim.includes('/'))
  ) {
    const mapped = resolveCliCommandPath(cmdTrim)
    if (existsSync(mapped.resolvedPath)) {
      return {
        installed: true,
        runnable: true,
        resolvedPath: mapped.resolvedPath,
        runtimeExecutable: mapped.runtimeExecutable,
        discoverySource: '手动指定路径'
      }
    }
  }

  // 2. Specialized zero-hardcoding discovery for desktop-bundled agents
  if (profile.id === 'deepseek-harness') {
    const inPath = findCommandInDirs(['dsh'], env.searchDirs)
    if (inPath) {
      return { installed: true, runnable: true, resolvedPath: inPath, discoverySource: '系统 PATH' }
    }
    const candidateRoots: Array<{ dir: string; source: string }> = []
    for (const app of env.registryApps) {
      if (/deepseek/i.test(app.displayName) && app.installLocation) {
        candidateRoots.push({ dir: app.installLocation, source: 'Windows 注册表' })
      }
    }
    if (localAppData) {
      candidateRoots.push({
        dir: join(localAppData, 'Programs', 'DeepSeek Harness'),
        source: '本机 Programs'
      })
      candidateRoots.push({ dir: join(localAppData, 'Programs', 'deepseek'), source: '本机 Programs' })
    }
    if (programFiles) {
      candidateRoots.push({ dir: join(programFiles, 'DeepSeek Harness'), source: 'Program Files' })
    }
    for (const c of candidateRoots) {
      const cli = join(c.dir, 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd')
      if (existsSync(cli)) {
        return { installed: true, runnable: true, resolvedPath: cli, discoverySource: c.source }
      }
    }
    return {
      installed: false,
      runnable: false,
      hint: '未自动找到 DeepSeek Harness，请点击「配置 → 选择 .exe/.cmd」指向 DeepSeek Harness.exe'
    }
  }

  if (profile.id === 'workbuddy-codebuddy') {
    const inPath = findCommandInDirs(['codebuddy', 'cbc'], env.searchDirs)
    if (inPath) {
      const mapped = resolveCliCommandPath(inPath)
      return {
        installed: true,
        runnable: true,
        resolvedPath: mapped.resolvedPath,
        runtimeExecutable: mapped.runtimeExecutable,
        discoverySource: '系统 PATH'
      }
    }
    const candidateRoots: Array<{ dir: string; source: string }> = []
    for (const app of env.registryApps) {
      if (/workbuddy|codebuddy/i.test(app.displayName) && app.installLocation) {
        candidateRoots.push({ dir: app.installLocation, source: 'Windows 注册表' })
      }
    }
    if (localAppData) {
      candidateRoots.push({ dir: join(localAppData, 'Programs', 'WorkBuddy'), source: '本机 Programs' })
      candidateRoots.push({ dir: join(localAppData, 'Programs', 'CodeBuddy'), source: '本机 Programs' })
    }
    for (const c of candidateRoots) {
      const cli = join(c.dir, 'resources', 'app.asar.unpacked', 'cli', 'bin', 'codebuddy')
      if (existsSync(cli)) {
        return {
          installed: true,
          runnable: true,
          resolvedPath: cli,
          runtimeExecutable: 'node',
          discoverySource: `${c.source} (WorkBuddy 内置 CLI)`
        }
      }
    }
    return { installed: false, runnable: false }
  }

  if (profile.id === 'antigravity-agy') {
    const inPath = findCommandInDirs(['agy'], env.searchDirs)
    if (inPath) {
      return { installed: true, runnable: true, resolvedPath: inPath, discoverySource: '系统 PATH' }
    }
    // Check if Antigravity Desktop GUI is installed so user gets honest, clear feedback
    const regAgy = env.registryApps.find((a) => /antigravity/i.test(a.displayName))
    const desktopDirs = [
      regAgy?.installLocation || '',
      localAppData ? join(localAppData, 'Programs', 'antigravity') : '',
      localAppData ? join(localAppData, 'Programs', 'Antigravity') : ''
    ].filter(Boolean)

    for (const d of desktopDirs) {
      const agyCli = join(d, 'bin', 'agy.cmd')
      if (existsSync(agyCli)) {
        return { installed: true, runnable: true, resolvedPath: agyCli, discoverySource: 'Antigravity 目录' }
      }
      const exe = join(d, 'Antigravity.exe')
      if (existsSync(exe)) {
        let ver = regAgy?.displayVersion || ''
        if (!ver) {
          const verFile = join(d, 'version')
          if (existsSync(verFile)) {
            try {
              ver = readFileSync(verFile, 'utf8').trim()
            } catch {
              // ignore
            }
          }
        }
        return {
          installed: true,
          runnable: false,
          resolvedPath: exe,
          desktopVersion: regAgy?.displayName || (ver ? `Antigravity ${ver}` : 'Antigravity Desktop'),
          discoverySource: '本机 Programs (桌面端)',
          hint: '已检测到 Antigravity 桌面端，但尚未安装独立的 agy CLI 命令行工具；安装 agy CLI 后可在此自动接入无头调度'
        }
      }
    }
    return {
      installed: false,
      runnable: false,
      hint: '未检测到 agy CLI 或 Antigravity 桌面端'
    }
  }

  // 3. Generic PATH + npm global + scoop + .local/bin search for claude / codex / gemini / opencode / custom
  const names = cmdTrim && cmdTrim !== 'auto' ? [cmdTrim] : [profile.id]
  const found = findCommandInDirs(names, env.searchDirs)
  if (found) {
    const mapped = resolveCliCommandPath(found)
    return {
      installed: true,
      runnable: true,
      resolvedPath: mapped.resolvedPath,
      runtimeExecutable: mapped.runtimeExecutable,
      discoverySource: found.toLowerCase().includes('node_global') ? 'npm 全局目录' : '系统 PATH'
    }
  }

  // Helpful diagnostics (e.g. broken npm shim for Claude Code)
  if (profile.id === 'claude-code') {
    const brokenHint = detectBrokenNpmShimHint('claude', env.searchDirs)
    if (brokenHint) {
      return { installed: false, runnable: false, hint: brokenHint }
    }
    if (home && existsSync(join(home, '.claude'))) {
      return {
        installed: false,
        runnable: false,
        hint: '检测到 ~/.claude 配置目录，但未找到 claude 可执行命令（请运行 npm i -g @anthropic-ai/claude-code 或手动指定路径）'
      }
    }
  }

  return { installed: false, runnable: false }
}
