import type { DesktopGuiLeaseStatus } from '../../shared/types'

/**
 * Concurrency semaphore limiting simultaneously running AI/CLI workers.
 */
export class WorkerPool {
  private active = 0
  private queue: Array<() => void> = []

  async run<T>(maxConcurrent: number, task: () => Promise<T>): Promise<T> {
    const limit = Math.max(1, maxConcurrent)
    if (this.active >= limit) {
      await new Promise<void>((resolve) => this.queue.push(resolve))
    }
    this.active++
    try {
      return await task()
    } finally {
      this.active--
      const next = this.queue.shift()
      if (next) next()
    }
  }

  getStats(): { active: number; queued: number } {
    return { active: this.active, queued: this.queue.length }
  }
}

/**
 * Global Desktop GUI Mutex Lease (capacity = 1).
 * Prevents multiple concurrent Computer-Use / desktop-GUI agents from fighting over
 * the same physical mouse, keyboard focus, clipboard, or screenshots.
 */
export class DesktopGuiLeaseManager {
  private holderRunId: string | null = null
  private holderItemId: string | null = null
  private acquiredAt: string | null = null
  private waiters: Array<{
    runId: string
    itemId: string
    resolve: () => void
  }> = []
  private readonly listeners = new Set<(status: DesktopGuiLeaseStatus) => void>()

  onChange(cb: (status: DesktopGuiLeaseStatus) => void): () => void {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }

  private emit(): void {
    const snap = this.getStatus()
    for (const cb of this.listeners) cb(snap)
  }

  getStatus(): DesktopGuiLeaseStatus {
    return {
      holderRunId: this.holderRunId,
      holderItemId: this.holderItemId,
      acquiredAt: this.acquiredAt,
      queueLength: this.waiters.length
    }
  }

  async acquire(runId: string, itemId: string): Promise<void> {
    if (this.holderRunId === null) {
      this.holderRunId = runId
      this.holderItemId = itemId
      this.acquiredAt = new Date().toTimeString().slice(0, 8)
      this.emit()
      return
    }
    await new Promise<void>((resolve) => {
      this.waiters.push({ runId, itemId, resolve })
      this.emit()
    })
  }

  release(runId?: string): void {
    if (runId && this.holderRunId !== runId) {
      this.waiters = this.waiters.filter((w) => w.runId !== runId)
      this.emit()
      return
    }
    const next = this.waiters.shift()
    if (next) {
      this.holderRunId = next.runId
      this.holderItemId = next.itemId
      this.acquiredAt = new Date().toTimeString().slice(0, 8)
      this.emit()
      next.resolve()
    } else {
      this.holderRunId = null
      this.holderItemId = null
      this.acquiredAt = null
      this.emit()
    }
  }
}
