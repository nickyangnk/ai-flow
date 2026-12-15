import React from 'react'
import type { AttachmentImage } from '@shared/types'

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer()
  const bytes = new Uint8Array(buf)
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

/**
 * Extracts 1 or more pasted images from a React ClipboardEvent and persists them to disk.
 * Returns newly added AttachmentImage items (empty array if clipboard only had plain text).
 */
export async function extractPastedImages(
  e: React.ClipboardEvent
): Promise<AttachmentImage[]> {
  if (typeof window === 'undefined' || !window.orcaFlow?.attachments) return []

  const items = Array.from(e.clipboardData?.items || [])
  const imageFiles: File[] = []
  for (const item of items) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      const f = item.getAsFile()
      if (f) imageFiles.push(f)
    }
  }

  if (imageFiles.length > 0) {
    e.preventDefault()
    const added: AttachmentImage[] = []
    for (const file of imageFiles) {
      const ext = file.name.split('.').pop() || file.type.split('/')[1] || 'png'
      const b64 = await fileToBase64(file)
      const res = await window.orcaFlow.attachments.saveImageBytes(ext, b64, file.name)
      if (res.ok && res.item) added.push(res.item)
    }
    return added
  }

  // Fallback for Windows screenshots when browser clipboardData doesn't expose a file blob
  const hasText = Boolean(e.clipboardData?.getData('text/plain'))
  if (!hasText) {
    const res = await window.orcaFlow.attachments.saveClipboardImage()
    if (res.ok && res.item) {
      e.preventDefault()
      return [res.item]
    }
  }
  return []
}

/**
 * Extracts 1 or more dropped image files from a React DragEvent and persists them to disk.
 */
export async function extractDroppedImages(
  e: React.DragEvent
): Promise<AttachmentImage[]> {
  if (typeof window === 'undefined' || !window.orcaFlow?.attachments) return []
  const files = Array.from(e.dataTransfer?.files || []).filter((f) => f.type.startsWith('image/'))
  if (files.length === 0) return []
  const added: AttachmentImage[] = []
  for (const file of files) {
    const ext = file.name.split('.').pop() || file.type.split('/')[1] || 'png'
    const b64 = await fileToBase64(file)
    const res = await window.orcaFlow.attachments.saveImageBytes(ext, b64, file.name)
    if (res.ok && res.item) added.push(res.item)
  }
  return added
}

interface AttachmentStripProps {
  images: AttachmentImage[]
  onRemove?: (id: string) => void
  onOpen?: (filePath: string) => void
}

export function AttachmentStrip({ images, onRemove, onOpen }: AttachmentStripProps): React.JSX.Element | null {
  if (!images || images.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      {images.map((img) => (
        <div
          key={img.id}
          className="group relative flex items-center gap-2 p-1 pr-2 rounded-lg border border-[var(--border)] bg-[var(--background)] max-w-[200px]"
        >
          {img.dataUrl ? (
            <img
              src={img.dataUrl}
              alt={img.name}
              onClick={() => onOpen?.(img.path)}
              title={`点击查看大图：${img.path}`}
              className="w-10 h-10 object-cover rounded cursor-pointer border border-[var(--border)] shrink-0"
            />
          ) : (
            <div
              onClick={() => onOpen?.(img.path)}
              className="w-10 h-10 rounded bg-[var(--card)] border border-[var(--border)] flex items-center justify-center text-[10px] cursor-pointer shrink-0"
            >
              IMG
            </div>
          )}
          <div className="min-w-0">
            <div className="text-[11px] truncate font-medium" title={img.name}>
              {img.name}
            </div>
            <div className="text-[10px] text-[var(--muted-foreground)]">点击看大图</div>
          </div>
          {onRemove && (
            <button
              type="button"
              onClick={() => onRemove(img.id)}
              title="移除此图片"
              className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-[var(--error)] text-white text-[10px] leading-none flex items-center justify-center cursor-pointer shadow"
            >
              ×
            </button>
          )}
        </div>
      ))}
    </div>
  )
}
