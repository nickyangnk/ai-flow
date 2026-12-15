import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createInitialState } from '../../../shared/seed'
import { parseUnifiedDiff } from '../git-worktree'
import {
  applyKbConflictUpdate,
  listKbFiles,
  parseWorkflowYaml,
  readKbFile,
  serializeWorkflowYaml
} from '../kb-service'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('git-worktree parseUnifiedDiff', () => {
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
