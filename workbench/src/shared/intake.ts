export function tencentDocLinks(text: string): string[] {
  const links = new Set<string>()
  for (const match of text.matchAll(/https?:\/\/docs\.qq\.com\/[^\s<>"'，。；！？、（）【】「」\])]+/gi)) {
    const url = match[0].replace(/[.,;!?:：]+$/, '')
    if (new URL(url).pathname !== '/') links.add(url)
  }
  return [...links]
}

export function kbHistoryKey(spaceId: string, file: string): string {
  return JSON.stringify([spaceId, file])
}
