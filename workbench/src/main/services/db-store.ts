import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createInitialState } from '../../shared/seed'
import type { WorkbenchState } from '../../shared/types'
import { ensureKbRoot } from './kb-service'

export class LocalStateStore {
  private readonly filePath: string
  private readonly defaultKbBaseDir: string
  private cache: WorkbenchState | null = null

  constructor(userDataDir: string) {
    this.filePath = join(userDataDir, 'orcaflow-state.json')
    this.defaultKbBaseDir = join(userDataDir, 'kb')
  }

  load(): WorkbenchState {
    if (this.cache) return this.cache
    if (existsSync(this.filePath)) {
      try {
        const raw = readFileSync(this.filePath, 'utf8')
        const parsed = JSON.parse(raw) as WorkbenchState
        if (parsed && parsed.spaces && parsed.workItems) {
          this.cache = parsed
          this.ensureSpacesKb(parsed)
          return parsed
        }
      } catch {
        // Fallback to fresh seed if corrupted
      }
    }
    const fresh = createInitialState(this.defaultKbBaseDir)
    this.ensureSpacesKb(fresh)
    this.save(fresh)
    return fresh
  }

  save(next: WorkbenchState): WorkbenchState {
    this.cache = next
    mkdirSync(dirname(this.filePath), { recursive: true })
    const tmp = `${this.filePath}.tmp`
    writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8')
    renameSync(tmp, this.filePath)
    return next
  }

  reset(): WorkbenchState {
    const fresh = createInitialState(this.defaultKbBaseDir)
    this.ensureSpacesKb(fresh)
    return this.save(fresh)
  }

  private ensureSpacesKb(state: WorkbenchState): void {
    for (const sp of Object.values(state.spaces)) {
      try {
        ensureKbRoot(sp.kbPath, sp.id)
      } catch {
        // Ignore non-writable custom path during startup
      }
    }
  }
}
