import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { executeDeployAdapter } from '../deploy-service'
import { createInitialState, DEFAULT_AGENT_PROFILES } from '../../../shared/seed'
import { discoverAgentBinary } from '../agent-discovery'
import { buildCliArgs, resolveCliCommandPath } from '../agent-runner'
import { LocalStateStore } from '../db-store'
import { buildInteractiveLaunchArgs, parseOscAgentState } from '../pty-service'
import { inferRemoteType, parseUnifiedDiff } from '../git-worktree'
import {
  applyKbConflictUpdate,
  listKbFiles,
  parseWorkflowYaml,
  readKbFile,
  serializeWorkflowYaml
} from '../kb-service'
import { callLlmCompletion, normalizeBaseUrl } from '../llm-client'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('M6 production webhook', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('requires an explicit completion receipt and rejects asynchronous acceptance', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ ok: true }, { status: 202 }))
      .mockResolvedValueOnce(Response.json({ queued: true }))
      .mockResolvedValueOnce(Response.json({ ok: true }))
    vi.stubGlobal('fetch', fetch)
    const deploy = () => executeDeployAdapter({ adapterId: 'webhook', env: 'prod',
      endpoint: 'http://127.0.0.1:1', payload: { tag: 'v1.0.0' } })
    expect((await deploy()).ok).toBe(false)
    expect((await deploy()).ok).toBe(false)
    expect((await deploy()).ok).toBe(true)
    expect(fetch.mock.calls[2][1].redirect).toBe('error')
  })
})

describe('git-worktree parseUnifiedDiff & remote inference', () => {
  it('parses file names, hunk header, and add/del/context line numbers', () => {
    const sample = [
      'diff --git a/src/refund.ts b/src/refund.ts',
      'index 1234567..89abcdef 100644',
      '--- a/src/refund.ts',
      '+++ b/src/refund.ts',
      '@@ -10,4 +10,5 @@ export function refund() {',
      ' const limit = 7',
      '-const strict = true',
      '+const strict = false',
      '+const allowPartial = true',
      ' return strict'
    ].join('\n')

    const files = parseUnifiedDiff(sample)
    expect(files).toHaveLength(1)
    expect(files[0].name).toBe('src/refund.ts')
    expect(files[0].adds).toBe(2)
    expect(files[0].dels).toBe(1)
    expect(files[0].lines).toHaveLength(5)
    expect(files[0].lines[1]).toEqual({ n1: 11, n2: null, type: 'del', text: 'const strict = true' })
    expect(files[0].lines[2]).toEqual({ n1: null, n2: 11, type: 'add', text: 'const strict = false' })
  })

  it('infers AliYun Codeup, self-hosted GitLab, and GitHub remotes accurately', () => {
    expect(inferRemoteType('git@codeup.aliyun.com:org/order-service.git')).toBe('codeup')
    expect(inferRemoteType('https://gitlab.internal.company.com/rd/web.git')).toBe('gitlab')
    expect(inferRemoteType('https://github.com/nickyangnk/ai-flow.git')).toBe('github')
    expect(inferRemoteType('')).toBe('other')
  })
})

describe('kb-service workflow YAML roundtrip & conflict backup', () => {
  it('serializes and parses workflow YAML bidirectionally', () => {
    const initial = createInitialState('.kb-test')
    const wf = initial.workflows['default-rd']
    const yamlText = serializeWorkflowYaml(wf, initial.guardrails)
    expect(yamlText).toContain('apiVersion: orca-flow/v1')
    expect(yamlText).toContain('kind: Workflow')

    const parsed = parseWorkflowYaml(yamlText)
    expect(parsed.ok).toBe(true)
    expect(parsed.name).toBe(wf.name)
    expect(parsed.nodes?.length).toBe(wf.nodes.length)
    expect(parsed.nodes?.filter(n => n.type === 'action').map(n => n.env)).toEqual(['dev', 'test', 'staging'])
    expect(parsed.guardrails?.minConfidence).toBe(initial.guardrails.minConfidence)
  })

  it('rejects malformed YAML with clear error', () => {
    const res = parseWorkflowYaml('nodes: [only_one]')
    expect(res.ok).toBe(false)
    expect(res.error).toContain('2')
  })

  it('initializes .kb/ files, overwrites on conflict update, and preserves backup content', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orcaflow-kb-test-'))
    tempDirs.push(dir)

    const files = listKbFiles(dir, 'core-trade')
    expect(files.length).toBeGreaterThan(0)
    const target = files[0]
    const original = readKbFile(dir, target)
    expect(original.length).toBeGreaterThan(0)

    const updated = '# Updated by test\nNew business rule.'
    const res = applyKbConflictUpdate(dir, target, updated)
    expect(res.prevContent).toBe(original)
    expect(readKbFile(dir, target)).toBe(updated)
  })
})

describe('Plan A split-JSON LocalStateStore', () => {
  it('boots clean by default, writes 3 partition files, and preserves AI settings across resetClean/loadDemo', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orcaflow-store-test-'))
    tempDirs.push(dir)

    const store = new LocalStateStore(dir)
    const clean = store.load()
    expect(clean.isDemoData).toBe(false)
    expect(clean.workItems).toHaveLength(0)
    expect(clean.approvals).toHaveLength(0)
    expect(existsSync(join(dir, 'data', 'settings.json'))).toBe(true)
    expect(existsSync(join(dir, 'data', 'spaces.json'))).toBe(true)
    expect(existsSync(join(dir, 'data', 'runtime.json'))).toBe(true)

    // Modify AI engine mode to API and save
    clean.aiEngine.defaultMode = 'api'
    clean.llmProviders[0].apiKey = 'sk-test-secret'
    store.save(clean)

    // Reload with a new instance -> verify persisted
    const reloaded = new LocalStateStore(dir).load()
    expect(reloaded.aiEngine.defaultMode).toBe('api')
    expect(reloaded.llmProviders[0].apiKey).toBe('sk-test-secret')

    // Load demo then reset back to clean -> AI engine & API key preserved!
    const demo = store.loadDemo(true)
    expect(demo.isDemoData).toBe(true)
    expect(demo.workItems.length).toBeGreaterThan(0)
    expect(demo.llmProviders[0].apiKey).toBe('sk-test-secret')

    const cleanAgain = store.resetClean(true)
    expect(cleanAgain.isDemoData).toBe(false)
    expect(cleanAgain.workItems).toHaveLength(0)
    expect(cleanAgain.aiEngine.defaultMode).toBe('api')
    expect(cleanAgain.llmProviders[0].apiKey).toBe('sk-test-secret')

    const summary = store.getStorageSummary()
    expect(summary.files).toHaveLength(3)
    expect(summary.files.every((f) => f.exists && f.bytes > 0)).toBe(true)
  })
})

describe('llm-client helpers', () => {
  it('normalizes trailing slashes and validates missing API key cleanly', async () => {
    expect(normalizeBaseUrl('https://api.deepseek.com/v1///')).toBe('https://api.deepseek.com/v1')
    const res = await callLlmCompletion(
      {
        id: 'test',
        name: 'Test',
        protocol: 'openai_compat',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: '',
        model: 'deepseek-chat',
        enabled: false
      },
      [{ role: 'user', content: 'hi' }]
    )
    expect(res.ok).toBe(false)
    expect(res.error).toContain('API Key')
  })
})

describe('DeepSeek Harness (dsh) CLI runner helpers', () => {
  it('builds headless args with --add-dir inserted before trailing stdin dash', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orcaflow-dsh-test-'))
    tempDirs.push(dir)

    const dsh = DEFAULT_AGENT_PROFILES.find((p) => p.id === 'deepseek-harness')!
    expect(dsh).toBeDefined()
    expect(dsh.stdinPrompt).toBe(true)

    const args = buildCliArgs(dsh, 'implement feature', [dir])
    expect(args).toEqual([
      '--profile',
      'headless',
      '--approval-policy',
      'never',
      '--add-dir',
      dir,
      '-'
    ])
  })

  it('keeps unknown command names untouched when resolving CLI path', () => {
    expect(resolveCliCommandPath('claude').resolvedPath).toBe('claude')
  })

  it('auto-discovers DeepSeek Harness from registry installLocation without hardcoded paths', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orcaflow-dsh-reg-'))
    tempDirs.push(dir)
    const dshCmd = join(dir, 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd')
    mkdirSync(join(dir, 'resources', 'runtime', 'cli', 'bin'), { recursive: true })
    writeFileSync(dshCmd, '@echo off', 'utf8')

    const dsh = DEFAULT_AGENT_PROFILES.find((p) => p.id === 'deepseek-harness')!
    expect(dsh.command).toBe('auto')
    const found = discoverAgentBinary(dsh, {
      searchDirs: [],
      registryApps: [{ displayName: 'DeepSeek Harness', installLocation: dir, displayVersion: '0.2.2' }]
    })
    expect(found.installed).toBe(true)
    expect(found.runnable).toBe(true)
    expect(found.resolvedPath).toBe(dshCmd)
    expect(found.discoverySource).toBe('Windows 注册表')
  })

  it('auto-discovers WorkBuddy bundled CodeBuddy CLI and attaches node runtime', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orcaflow-wb-reg-'))
    tempDirs.push(dir)
    const cbBin = join(dir, 'resources', 'app.asar.unpacked', 'cli', 'bin', 'codebuddy')
    mkdirSync(join(dir, 'resources', 'app.asar.unpacked', 'cli', 'bin'), { recursive: true })
    writeFileSync(cbBin, '#!/usr/bin/env node', 'utf8')

    const wb = DEFAULT_AGENT_PROFILES.find((p) => p.id === 'workbuddy-codebuddy')!
    const found = discoverAgentBinary(wb, {
      searchDirs: [],
      registryApps: [{ displayName: 'WorkBuddy', installLocation: dir, displayVersion: '2.94.2' }]
    })
    expect(found.installed).toBe(true)
    expect(found.runnable).toBe(true)
    expect(found.runtimeExecutable).toBe('node')
    expect(found.resolvedPath).toBe(cbBin)
  })
})

describe('Orca-style PTY interactive launch & OSC status parsing', () => {
  it('parses OSC 7501 working/idle states', () => {
    expect(parseOscAgentState('\x1b]7501;state=working:app=dsh-tui\x07')).toBe('working')
    expect(parseOscAgentState('\x1b]7501;state=idle:app=codebuddy\x07')).toBe('idle')
    expect(parseOscAgentState('plain output')).toBeNull()
  })

  it('respects argv separator, flag-prompt-interactive, and stdin-after-start modes', () => {
    const claude = DEFAULT_AGENT_PROFILES.find((p) => p.id === 'claude-code')!
    expect(buildInteractiveLaunchArgs(claude, 'fix bug')).toEqual({
      args: ['--', 'fix bug']
    })

    const agy = DEFAULT_AGENT_PROFILES.find((p) => p.id === 'antigravity-agy')!
    expect(buildInteractiveLaunchArgs(agy, 'review diff')).toEqual({
      args: ['-i', 'review diff']
    })

    const opencode = DEFAULT_AGENT_PROFILES.find((p) => p.id === 'opencode')!
    expect(buildInteractiveLaunchArgs(opencode, 'run tests')).toEqual({
      args: [],
      deferStdinPrompt: 'run tests'
    })
  })
})
